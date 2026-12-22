//! The slash commands, and when the bot joins and leaves voice. One player per
//! server: a bot is in one voice room at a time.

use crate::log::log;
use crate::nodelink::{Loaded, Source, Track};
use crate::orbital::{Answer, Api, Error, Interaction, Message, Ready, VoiceStateUpdate};
use crate::player::{MAX_QUEUE, Player, PlayerEvent, QueueItem};
use crate::voice::Voice;
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc;
use tokio::task::AbortHandle;
use tokio::time::{sleep, timeout};

pub fn commands() -> Value {
    let command = |name: &str, description: &str| json!({ "name": name, "description": description, "default_permission": 0 });
    let mut play = command("play", "Play a song or add it to the queue: a search, or a YouTube, SoundCloud, Spotify… link");
    play["options"] = json!([{
        "name": "query", "type": "string", "description": "What to play: words to search for, or a link",
        "required": true, "min_length": 1, "max_length": 500,
    }]);
    json!([
        play,
        command("skip", "Skip the current song"),
        command("pause", "Pause the music"),
        command("resume", "Resume the music"),
        command("stop", "Stop the music, clear the queue and leave the voice room"),
        command("queue", "Show the song playing and what comes next"),
    ])
}

pub struct MusicOptions {
    /// Leave voice after this long with nothing to play.
    pub idle_leave: Duration,
    /// Leave voice after this long without people in the room.
    pub alone_leave: Duration,
    /// The time limit of a search or link lookup.
    pub load_timeout: Duration,
}

impl Default for MusicOptions {
    fn default() -> Self {
        MusicOptions { idle_leave: Duration::from_secs(120), alone_leave: Duration::from_secs(30), load_timeout: Duration::from_secs(20) }
    }
}

/// The timers that make the bot leave.
#[derive(Default)]
struct Timers {
    idle: Option<AbortHandle>,
    alone: Option<AbortHandle>,
}

pub struct MusicBot<A, V, S> {
    api: Arc<A>,
    voice: Arc<V>,
    source: Arc<S>,
    player: Player,
    options: MusicOptions,
    bot_id: Mutex<String>,
    timers: Mutex<Timers>,
    /// The room to rejoin after a gateway reconnect, if music was playing.
    rejoin: Mutex<Option<String>>,
    is_bot: Mutex<HashMap<String, bool>>,
    /// One /play joins at a time: the second one sees where the first went.
    joining: tokio::sync::Mutex<()>,
    /// One look at who is left at a time: the last answer is the newest.
    counting: tokio::sync::Mutex<()>,
}

impl<A: Api, V: Voice, S: Source> MusicBot<A, V, S> {
    pub fn new(api: Arc<A>, voice: Arc<V>, source: Arc<S>, player: Player, options: MusicOptions) -> Arc<Self> {
        Arc::new(MusicBot {
            api,
            voice,
            source,
            player,
            options,
            bot_id: Mutex::default(),
            timers: Mutex::default(),
            rejoin: Mutex::default(),
            is_bot: Mutex::default(),
            joining: tokio::sync::Mutex::default(),
            counting: tokio::sync::Mutex::default(),
        })
    }

    // ---- what happens -------------------------------------------------------

    /// Announces songs and leaves when idle, as the player reports. Never ends.
    pub async fn follow_player(self: Arc<Self>, mut events: mpsc::UnboundedReceiver<PlayerEvent>) {
        while let Some(event) = events.recv().await {
            match event {
                PlayerEvent::Started(item) => {
                    let text = format!("Now playing: {}, asked by {}", track_text(&item.track), escape(&item.requested_by));
                    self.announce(item.room, text);
                }
                PlayerEvent::Failed(item) => {
                    let text = format!("Couldn't play **{}**; skipped it.", escape(&item.track.info.title));
                    self.announce(item.room, text);
                }
                PlayerEvent::Idle => self.leave_when_idle(),
            }
        }
    }

    pub async fn on_ready(&self, ready: Ready) {
        *self.bot_id.lock().unwrap() = ready.bot_user.id;
        let Some(room) = self.rejoin.lock().unwrap().take() else { return };
        if !self.player.is_active() {
            return;
        }
        match self.voice.join(&room).await {
            Ok(()) => log!("rejoined voice after a gateway reconnect"),
            Err(e) => {
                log!("could not rejoin voice after a reconnect: {e}");
                self.player.stop();
            }
        }
    }

    /// The gateway closed: the server takes the bot out of voice.
    pub async fn on_gateway_closed(&self) {
        let room = self.voice.disconnect().await;
        if room.is_some() && self.player.is_active() {
            *self.rejoin.lock().unwrap() = room;
        }
    }

    pub async fn on_voice_state(self: &Arc<Self>, u: VoiceStateUpdate) {
        let Some(mine) = self.voice.room() else { return };
        let left = u.prev_room_id.as_ref() == Some(&mine);
        let here = u.room_id.as_ref() == Some(&mine);
        if u.user_id == *self.bot_id.lock().unwrap() {
            // Falls through to the end when the server moved or removed the bot
            // (a kick, lost connect).
            if here || !left {
                return;
            }
        } else {
            if here || left {
                self.check_alone().await;
            }
            return;
        }
        self.voice.disconnect().await;
        self.player.stop();
        self.clear_timers();
    }

    // ---- commands -------------------------------------------------------------

    pub async fn on_interaction(self: &Arc<Self>, i: Interaction) {
        if i.kind != "command" {
            return;
        }
        // A command of an older or newer version of this bot stays unanswered.
        let Some(command) = i.command.as_deref() else { return };
        let result = match command {
            "play" => match self.play(&i).await {
                Ok((content, ephemeral)) => self.api.follow_up(&i, Message { content, ephemeral }).await,
                Err(e) => {
                    log!("play failed: {e}");
                    let content = "Something went wrong. Try again in a moment.".into();
                    self.api.follow_up(&i, Message { content, ephemeral: true }).await
                }
            },
            "skip" => {
                let skip = || self.player.skip().map(|item| format!("Skipped **{}**.", escape(&item.track.info.title)));
                self.control(&i, skip).await
            }
            "pause" => self.control(&i, || self.player.pause().then(|| "Paused.".into())).await,
            "resume" => self.control(&i, || self.player.resume().then(|| "Resumed.".into())).await,
            "stop" => {
                let stop = || {
                    self.player.stop();
                    self.leave_soon();
                    Some("Stopped and cleared the queue.".into())
                };
                self.control(&i, stop).await
            }
            "queue" => self.api.answer(&i, Answer::Reply(Message { content: self.queue_text(), ephemeral: true })).await,
            _ => Ok(()),
        };
        if let Err(e) = result {
            log!("answering /{command} failed: {e}");
        }
    }

    /// The answer to /play, and whether only the caller sees it.
    async fn play(&self, i: &Interaction) -> Result<(String, bool), Error> {
        self.api.answer(i, Answer::Defer).await?;
        let refuse = |text: &str| Ok((text.to_string(), true));
        let query = i.text("query");
        if query.is_empty() {
            return refuse("Tell me what to play: `/play never gonna give you up` or a link.");
        }
        let Some(room) = self.voice_room_of(&i.user.id).await? else {
            return refuse("Join a voice room first, then ask again.");
        };
        const ELSEWHERE: &str = "I'm playing in another voice room. Join it, or `/stop` there first.";
        if self.plays_elsewhere(&room) {
            return refuse(ELSEWHERE);
        }

        let identifier = if is_link(query) { query.to_string() } else { format!("ytsearch:{query}") };
        let loaded = timeout(self.options.load_timeout, self.source.load(&identifier)).await;
        let (mut tracks, playlist) = match loaded.unwrap_or_else(|_| Err("no answer in time".into())) {
            Ok(Loaded::Tracks { tracks, playlist }) => (tracks, playlist),
            Ok(Loaded::Empty) => return refuse("Nothing found."),
            Ok(Loaded::Refused(why)) => return refuse(&format!("I can't play that: {}", escape(&why))),
            Err(e) => {
                log!("lookup failed: {e}");
                return refuse("The music service didn't answer. Try again in a moment.");
            }
        };
        if playlist.is_none() {
            // The best match of a search.
            tracks.truncate(1);
        }

        let _joining = self.joining.lock().await;
        if self.plays_elsewhere(&room) {
            return refuse(ELSEWHERE);
        }
        if self.voice.room().as_ref() != Some(&room)
            && let Err(e) = self.voice.join(&room).await
        {
            log!("voice join failed: {e}");
            return refuse(join_error_text(&e));
        }
        self.clear_timers();
        let item = |track| QueueItem { track: Arc::new(track), requested_by: i.user.name.clone(), room: i.room_id.clone() };
        let items: Vec<QueueItem> = tracks.into_iter().map(item).collect();
        let (first, wanted) = (Arc::clone(&items[0].track), items.len());
        let was_active = self.player.is_active();
        let added = self.player.enqueue(items);
        if added == 0 {
            return refuse(&format!("The queue is full ({MAX_QUEUE} songs)."));
        }
        let text = match playlist {
            Some(name) if added < wanted => {
                format!("Added {added} songs from **{}**. The queue is full, so the last {} didn't fit.", escape(&name), wanted - added)
            }
            Some(name) => format!("Added {added} songs from **{}**.", escape(&name)),
            None => format!("{}: {}", if was_active { "Added to the queue" } else { "Playing" }, track_text(&first)),
        };
        Ok((text, false))
    }

    fn plays_elsewhere(&self, room: &str) -> bool {
        self.voice.room().is_some_and(|mine| mine != room) && self.player.is_active()
    }

    /// Skip, pause, resume, stop: only for people in the bot's voice room.
    /// `act` gives the answer, None when there was nothing to do.
    async fn control(&self, i: &Interaction, act: impl FnOnce() -> Option<String>) -> Result<(), Error> {
        let (content, ephemeral) = match self.voice.room() {
            Some(room) if self.player.is_active() => {
                let states = self.api.voice_states(&room).await.unwrap_or_default();
                if states.iter().any(|s| s.user_id == i.user.id) {
                    act().map_or(("Nothing to do.".into(), true), |text| (text, false))
                } else {
                    ("Join my voice room to control the music.".into(), true)
                }
            }
            _ => ("Nothing is playing.".into(), true),
        };
        self.api.answer(i, Answer::Reply(Message { content, ephemeral })).await
    }

    fn queue_text(&self) -> String {
        let Some((now, at)) = self.player.now_playing() else { return "Nothing is playing.".into() };
        let state = if self.player.is_paused() { "Paused" } else { "Now playing" };
        let mut text = format!("{state}: {} (at {}), asked by {}", track_text(&now.track), duration(at), escape(&now.requested_by));
        let next = self.player.upcoming();
        for (n, item) in next.iter().take(10).enumerate() {
            text += &format!("\n{}. {}", n + 1, track_text(&item.track));
        }
        if next.len() > 10 {
            text += &format!("\n…and {} more.", next.len() - 10);
        }
        text
    }

    // ---- helpers ----------------------------------------------------------------

    /// The voice room a user is in.
    async fn voice_room_of(&self, user: &str) -> Result<Option<String>, Error> {
        let mut rooms = self.api.rooms().await?;
        rooms.retain(|r| r.kind != "text");
        // The bot's own room first: the usual case.
        let mine = self.voice.room();
        rooms.sort_by_key(|r| Some(&r.id) != mine.as_ref());
        for room in rooms {
            let states = self.api.voice_states(&room.id).await.unwrap_or_default();
            if states.iter().any(|s| s.user_id == user) {
                return Ok(Some(room.id));
            }
        }
        Ok(None)
    }

    /// Leaves in a while when only bots are left in the voice room.
    async fn check_alone(self: &Arc<Self>) {
        let _counting = self.counting.lock().await;
        let Some(room) = self.voice.room() else { return };
        let bot_id = self.bot_id.lock().unwrap().clone();
        let mut people = false;
        for s in self.api.voice_states(&room).await.unwrap_or_default() {
            if s.user_id != bot_id && !self.is_bot(&s.user_id).await {
                people = true;
                break;
            }
        }
        let timer = (!people).then(|| {
            let bot = Arc::clone(self);
            tokio::spawn(async move {
                sleep(bot.options.alone_leave).await;
                log!("nobody left in the voice room; leaving");
                bot.player.stop();
                bot.leave_soon();
            })
            .abort_handle()
        });
        replace(&mut self.timers.lock().unwrap().alone, timer);
    }

    async fn is_bot(&self, user: &str) -> bool {
        let known = self.is_bot.lock().unwrap().get(user).copied();
        if let Some(known) = known {
            return known;
        }
        // An error counts as a person, until the next look.
        let Ok(found) = self.api.user(user).await else { return false };
        self.is_bot.lock().unwrap().insert(user.into(), found.is_bot);
        found.is_bot
    }

    fn leave_when_idle(self: &Arc<Self>) {
        let bot = Arc::clone(self);
        let timer = self.voice.room().map(|_| {
            tokio::spawn(async move {
                sleep(bot.options.idle_leave).await;
                if !bot.player.is_active() {
                    bot.leave_soon();
                }
            })
            .abort_handle()
        });
        replace(&mut self.timers.lock().unwrap().idle, timer);
    }

    fn clear_timers(&self) {
        let mut timers = self.timers.lock().unwrap();
        replace(&mut timers.idle, None);
        replace(&mut timers.alone, None);
    }

    /// Leaves voice in a task of its own: clear_timers() ends the timers' tasks.
    fn leave_soon(&self) {
        let voice = Arc::clone(&self.voice);
        tokio::spawn(async move { voice.leave().await });
        self.clear_timers();
    }

    fn announce(&self, room: String, content: String) {
        let api = Arc::clone(&self.api);
        tokio::spawn(async move {
            if let Err(e) = api.send_message(&room, Message { content, ephemeral: false }).await {
                log!("announce failed: {e}");
            }
        });
    }
}

fn replace(timer: &mut Option<AbortHandle>, new: Option<AbortHandle>) {
    if let Some(old) = std::mem::replace(timer, new) {
        old.abort();
    }
}

fn join_error_text(e: &Error) -> &'static str {
    match e {
        Error::Api { status: 403, .. } => "I'm not allowed to join that voice room (I need Connect and Speak there).",
        Error::Api { status: 404, .. } => "I can't see that voice room.",
        Error::Api { code, .. } if code == "room_full" => "That voice room is full.",
        Error::Api { status: 503, .. } => "Voice isn't available on this server.",
        _ => "I couldn't join the voice room. Try again in a moment.",
    }
}

/// Anything with a scheme goes to NodeLink as it is; the rest is a search.
fn is_link(query: &str) -> bool {
    query.split_once("://").is_some_and(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_alphabetic()) && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
    })
}

fn track_text(track: &Track) -> String {
    let info = &track.info;
    let name = format!("**{}** by {}", escape(&info.title), escape(&info.author));
    let length = if info.is_stream { "live".into() } else { duration(info.length) };
    match info.uri.as_deref().filter(|u| u.starts_with("https://")) {
        Some(uri) => {
            // What would end the link early.
            let uri = uri.replace('(', "%28").replace(')', "%29").split_whitespace().collect::<Vec<_>>().join("%20");
            format!("[{name}]({uri}) ({length})")
        }
        None => format!("{name} ({length})"),
    }
}

/// m:ss, or h:mm:ss from an hour.
pub fn duration(ms: u64) -> String {
    let (h, m, s) = (ms / 3_600_000, ms / 60_000 % 60, ms / 1000 % 60);
    if h > 0 { format!("{h}:{m:02}:{s:02}") } else { format!("{m}:{s:02}") }
}

/// Escapes Orbital's inline markup in text we didn't write (titles, names).
fn escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        if r"\*_~|`[]<".contains(c) {
            out.push('\\');
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fakes::*;
    use crate::orbital::User;
    use crate::player::PlayerOptions;
    use std::sync::atomic::Ordering;

    struct Setup {
        api: Arc<FakeApi>,
        voice: Arc<FakeVoice>,
        source: Arc<FakeSource>,
        player: Player,
        music: Arc<MusicBot<FakeApi, FakeVoice, FakeSource>>,
    }

    fn ready() -> Ready {
        Ready { session_id: "s".into(), bot_user: User { id: BOT.into(), name: "Music".into(), is_bot: true }, granted_intents: None }
    }

    /// Leaves after `idle` / `alone` ms.
    async fn setup_with(idle: u64, alone: u64) -> Setup {
        let (api, source) = (Arc::new(FakeApi::default()), Arc::new(FakeSource::default()));
        let (tx, rx) = mpsc::unbounded_channel();
        let player = Player::new(Arc::clone(&source), tx, PlayerOptions::default());
        let voice = Arc::new(FakeVoice::new(player.clone()));
        let options = MusicOptions { idle_leave: Duration::from_millis(idle), alone_leave: Duration::from_millis(alone), ..Default::default() };
        let music = MusicBot::new(Arc::clone(&api), Arc::clone(&voice), Arc::clone(&source), player.clone(), options);
        tokio::spawn(Arc::clone(&music).follow_player(rx));
        music.on_ready(ready()).await;
        source.finds("ytsearch:lofi", vec![track("lofi", 60_000), track("other", 1000)], None);
        source.finds("ytsearch:short", vec![track("short", 200)], None);
        Setup { api, voice, source, player, music }
    }

    async fn setup() -> Setup {
        setup_with(1_000_000, 1_000_000).await
    }

    impl Setup {
        async fn run(&self, name: &str, user: &str, query: Option<&str>) -> String {
            self.music.on_interaction(command(name, user, query)).await;
            self.api.last_reply()
        }
        async fn play(&self, user: &str, query: &str) -> String {
            self.run("play", user, Some(query)).await
        }
        fn joins(&self) -> Vec<String> {
            self.voice.joins.lock().unwrap().clone()
        }
        fn leaves(&self) -> u32 {
            self.voice.leaves.load(Ordering::SeqCst)
        }
        fn title(&self) -> String {
            self.player.now_playing().map(|(item, _)| item.track.info.title.clone()).unwrap_or_default()
        }
        async fn moved(&self, user: &str, from: Option<&str>, to: Option<&str>) {
            self.api.in_voice(user, to);
            let update = VoiceStateUpdate { user_id: user.into(), room_id: to.map(String::from), prev_room_id: from.map(String::from) };
            self.music.on_voice_state(update).await;
        }
        /// Alice's "lofi" plays in room A, held at its first frame.
        async fn playing(self) -> Setup {
            self.voice.out.hold();
            self.api.in_voice(ALICE, Some(VOICE_A));
            self.play(ALICE, "lofi").await;
            until(|| self.title() == "lofi", "the song").await;
            self
        }
    }

    #[tokio::test]
    async fn play_asks_people_outside_voice_to_join_first() {
        let s = setup().await;
        assert!(s.play(ALICE, "lofi").await.contains("Join a voice room first"));
        assert!(matches!(s.api.answers.lock().unwrap()[0], Answer::Defer));
        assert!(s.api.follow_ups.lock().unwrap()[0].ephemeral);
        assert!(s.joins().is_empty());
    }

    #[tokio::test]
    async fn play_joins_the_callers_room_plays_the_first_result_and_announces_it() {
        let s = setup().await;
        s.voice.out.hold();
        s.api.in_voice(ALICE, Some(VOICE_B));
        assert_eq!(s.play(ALICE, "lofi").await, "Playing: [**lofi** by Artist](https://youtu.be/lofi) (1:00)");
        assert_eq!(s.joins(), [VOICE_B]);
        assert!(!s.api.follow_ups.lock().unwrap()[0].ephemeral);
        until(|| !s.api.messages.lock().unwrap().is_empty(), "announcement").await;
        let (room, message) = s.api.messages.lock().unwrap()[0].clone();
        assert_eq!(room, TEXT);
        assert_eq!(message.content, "Now playing: [**lofi** by Artist](https://youtu.be/lofi) (1:00), asked by Alice");
        assert!(s.player.upcoming().is_empty(), "only the first search result");
    }

    #[tokio::test]
    async fn play_queues_behind_the_song_playing_without_joining_again() {
        let s = setup().await.playing().await;
        assert!(s.play(ALICE, "short").await.starts_with("Added to the queue: [**short**"));
        assert_eq!(s.joins(), [VOICE_A]);
        assert_eq!(s.player.upcoming().len(), 1);
    }

    #[tokio::test]
    async fn play_refuses_a_caller_in_another_room_while_it_plays() {
        let s = setup().await.playing().await;
        s.api.in_voice(BOB, Some(VOICE_B));
        assert!(s.play(BOB, "short").await.contains("playing in another voice room"));
        assert_eq!(s.joins(), [VOICE_A]);
    }

    #[tokio::test]
    async fn two_people_asking_at_once_dont_pull_the_bot_apart() {
        let s = setup().await;
        s.voice.out.hold();
        s.api.in_voice(ALICE, Some(VOICE_A));
        s.api.in_voice(BOB, Some(VOICE_B));
        tokio::join!(s.play(ALICE, "lofi"), s.play(BOB, "lofi"));
        assert_eq!(s.joins().len(), 1);
    }

    #[tokio::test]
    async fn play_adds_a_whole_playlist_from_a_link() {
        let s = setup().await;
        s.voice.out.hold();
        s.api.in_voice(ALICE, Some(VOICE_A));
        let url = "https://www.youtube.com/playlist?list=PLx";
        s.source.finds(url, vec![track("a", 1000), track("b", 1000), track("c", 1000)], Some("Mix *1*"));
        assert_eq!(s.play(ALICE, url).await, r"Added 3 songs from **Mix \*1\***.");
        until(|| s.player.upcoming().len() == 2, "the first song").await;
        s.source.finds(url, (0..150).map(|n| track(&format!("t{n}"), 1000)).collect(), Some("Big"));
        assert_eq!(s.play(ALICE, url).await, "Added 98 songs from **Big**. The queue is full, so the last 52 didn't fit.");
        assert_eq!(s.play(ALICE, "lofi").await, "The queue is full (100 songs).");
    }

    #[tokio::test]
    async fn play_passes_links_as_they_are_and_searches_for_the_rest() {
        let s = setup().await;
        s.api.in_voice(ALICE, Some(VOICE_A));
        s.play(ALICE, "https://soundcloud.com/a/b").await;
        assert_eq!(s.play(ALICE, "daft punk").await, "Nothing found.");
        assert_eq!(s.source.asked(), ["https://soundcloud.com/a/b", "ytsearch:daft punk"]);
    }

    #[tokio::test]
    async fn play_explains_a_refused_voice_join() {
        let s = setup().await;
        s.api.in_voice(ALICE, Some(VOICE_A));
        let refused = |status, code: &str| Some(Error::Api { status, code: code.into(), message: String::new() });
        *s.voice.fail.lock().unwrap() = refused(403, "forbidden");
        assert!(s.play(ALICE, "lofi").await.contains("not allowed to join"));
        *s.voice.fail.lock().unwrap() = refused(409, "room_full");
        assert!(s.play(ALICE, "lofi").await.contains("full"));
        assert!(!s.player.is_active());
    }

    #[tokio::test]
    async fn play_answers_even_when_something_unexpected_fails() {
        let s = setup().await;
        *s.api.down.lock().unwrap() = true;
        assert!(s.play(ALICE, "lofi").await.contains("Something went wrong"));
    }

    #[tokio::test]
    async fn only_people_in_the_bots_room_may_skip() {
        let s = setup().await.playing().await;
        s.api.in_voice(BOB, Some(VOICE_B));
        assert!(s.run("skip", BOB, None).await.contains("Join my voice room"));
        assert_eq!(s.title(), "lofi");
    }

    #[tokio::test]
    async fn skip_pause_resume_and_stop() {
        let s = setup().await.playing().await;
        s.play(ALICE, "short").await;
        assert_eq!(s.run("skip", ALICE, None).await, "Skipped **lofi**.");
        assert!(matches!(s.api.answers.lock().unwrap().last(), Some(Answer::Reply(m)) if !m.ephemeral));
        until(|| s.title() == "short", "the next song").await;
        assert_eq!(s.run("pause", ALICE, None).await, "Paused.");
        assert_eq!(s.run("pause", ALICE, None).await, "Nothing to do.");
        assert_eq!(s.run("resume", ALICE, None).await, "Resumed.");
        assert_eq!(s.run("stop", ALICE, None).await, "Stopped and cleared the queue.");
        until(|| s.leaves() == 1, "leave").await;
        until(|| !s.player.is_active(), "stopped").await;
        assert_eq!(s.run("skip", ALICE, None).await, "Nothing is playing.");
    }

    #[tokio::test]
    async fn queue_lists_what_plays_and_what_comes_next_only_to_the_caller() {
        let s = setup().await.playing().await;
        s.play(ALICE, "short").await;
        let text = s.run("queue", BOB, None).await;
        let (now, next) = text.split_once('\n').unwrap();
        assert!(now.starts_with("Now playing: [**lofi**") && now.ends_with("(at 0:00), asked by Alice"), "{now}");
        assert!(next.starts_with("1. [**short**"), "{next}");
        assert!(matches!(s.api.answers.lock().unwrap().last(), Some(Answer::Reply(m)) if m.ephemeral));
    }

    #[tokio::test]
    async fn stops_when_the_server_takes_the_bot_out_of_the_room() {
        let s = setup().await.playing().await;
        s.moved(BOT, Some(VOICE_A), None).await;
        assert_eq!(s.voice.room(), None);
        until(|| !s.player.is_active(), "stopped").await;
        assert_eq!(s.leaves(), 0, "no DELETE: the server already removed it");
    }

    #[tokio::test]
    async fn leaves_when_only_bots_are_left_in_the_room() {
        let s = setup_with(1_000_000, 10).await.playing().await;
        s.api.in_voice(BOT, Some(VOICE_A));
        s.moved(ALICE, Some(VOICE_A), None).await;
        until(|| s.leaves() == 1, "leave").await;
        until(|| !s.player.is_active(), "stopped").await;
    }

    #[tokio::test]
    async fn stays_when_someone_comes_back_in_time() {
        let s = setup_with(1_000_000, 50).await.playing().await;
        s.moved(ALICE, Some(VOICE_A), None).await;
        s.moved(ALICE, None, Some(VOICE_A)).await;
        sleep(Duration::from_millis(80)).await;
        assert_eq!(s.leaves(), 0);
    }

    #[tokio::test]
    async fn leaves_after_the_queue_has_been_empty_a_while() {
        let s = setup_with(10, 1_000_000).await;
        s.api.in_voice(ALICE, Some(VOICE_A));
        s.play(ALICE, "short").await;
        until(|| s.leaves() == 1, "idle leave").await;
    }

    #[tokio::test]
    async fn rejoins_its_room_after_a_gateway_reconnect() {
        let s = setup().await.playing().await;
        s.music.on_gateway_closed().await;
        assert_eq!(s.voice.room(), None);
        s.music.on_ready(ready()).await;
        assert_eq!(s.joins(), [VOICE_A, VOICE_A]);
        assert_eq!(s.title(), "lofi");
    }

    #[test]
    fn links_durations_and_escapes() {
        assert!(is_link("https://youtu.be/x") && is_link("spotify://track/1"));
        assert!(!is_link("never gonna give you up") && !is_link("ytsearch:abc") && !is_link("what is ://"));
        assert_eq!([duration(0), duration(213_000), duration(3_661_000)], ["0:00", "3:33", "1:01:01"]);
        assert_eq!(escape("a*b_c|d`e[f]<g"), r"a\*b\_c\|d\`e\[f\]\<g");
        let mut t = track("x", 1000);
        t.info.uri = Some("https://e.com/a(b)".into());
        assert!(track_text(&t).contains("(https://e.com/a%28b%29)"));
        t.info.is_stream = true;
        assert!(track_text(&t).ends_with("(live)"));
    }

    #[test]
    fn the_command_set() {
        let names: Vec<_> = commands().as_array().unwrap().iter().map(|c| c["name"].as_str().unwrap().to_string()).collect();
        assert_eq!(names, ["play", "skip", "pause", "resume", "stop", "queue"]);
    }
}
