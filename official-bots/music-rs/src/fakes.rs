//! Test doubles: NodeLink (silence of a known length), the audio output, the
//! Orbital API and the voice connection. No real NodeLink, server or LiveKit.

use crate::nodelink::{BYTES_PER_MS, Loaded, Pcm, Source, Track, TrackInfo};
use crate::orbital::{Answer, Api, CommandOption, Error, Interaction, Message, Room, User, VoiceState};
use crate::player::{AudioOut, FRAME_MS, Frame, Player, QueueItem};
use crate::voice::Voice;
use futures_util::future::BoxFuture;
use futures_util::{StreamExt, stream};
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::watch;

pub const VOICE_A: &str = "20261110145113MiTbtB";
pub const VOICE_B: &str = "20261110145200QxWvKe";
pub const TEXT: &str = "20261110145030TxtRmA";
pub const ALICE: &str = "qkUrdzLDoqslx8EEy2cM7Q==";
pub const BOB: &str = "Zp1x9QaLrT0vW8mE3nYc2g==";
pub const BOT: &str = "b0TmUs1cKx7Lq2Wn5Ev8Rw==";

pub fn track(title: &str, length: u64) -> Track {
    let uri = Some(format!("https://youtu.be/{title}"));
    let info = TrackInfo { title: title.into(), author: "Artist".into(), length, is_stream: false, uri };
    Track { encoded: format!("enc-{title}"), info }
}

pub fn item(title: &str, length: u64) -> QueueItem {
    QueueItem { track: Arc::new(track(title, length)), requested_by: "Alice".into(), room: TEXT.into() }
}

pub async fn until(done: impl Fn() -> bool, what: &str) {
    for _ in 0..2500 {
        if done() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(2)).await;
    }
    panic!("timed out waiting for {what}");
}

/// Each stream gives silence from the position to the track's length, in
/// chunks of 7 ms: the player must put 20 ms frames together.
#[derive(Default)]
pub struct FakeSource {
    state: Mutex<SourceState>,
}

#[derive(Default)]
struct SourceState {
    results: HashMap<String, Loaded>,
    asked: Vec<String>,
    calls: Vec<(String, u64)>,
    /// Where the next streams of a track end, and whether with an error.
    breaks: HashMap<String, (Vec<u64>, bool)>,
    refused: HashSet<String>,
}

impl FakeSource {
    pub fn finds(&self, identifier: &str, tracks: Vec<Track>, playlist: Option<&str>) {
        let loaded = Loaded::Tracks { tracks, playlist: playlist.map(String::from) };
        self.state.lock().unwrap().results.insert(identifier.into(), loaded);
    }
    pub fn breaks(&self, title: &str, at_ms: &[u64], error: bool) {
        self.state.lock().unwrap().breaks.insert(title.into(), (at_ms.to_vec(), error));
    }
    pub fn refuse(&self, title: &str) {
        self.state.lock().unwrap().refused.insert(title.into());
    }
    /// The streams opened: title and position.
    pub fn calls(&self) -> Vec<(String, u64)> {
        self.state.lock().unwrap().calls.clone()
    }
    /// The identifiers looked up.
    pub fn asked(&self) -> Vec<String> {
        self.state.lock().unwrap().asked.clone()
    }
}

impl Source for FakeSource {
    async fn load(&self, identifier: &str) -> Result<Loaded, String> {
        let mut s = self.state.lock().unwrap();
        s.asked.push(identifier.into());
        Ok(s.results.get(identifier).cloned().unwrap_or(Loaded::Empty))
    }

    async fn stream(&self, track: &Track, position_ms: u64) -> Result<Pcm, String> {
        let mut s = self.state.lock().unwrap();
        let title = &track.info.title;
        s.calls.push((title.clone(), position_ms));
        if s.refused.contains(title) {
            return Err("loadstream 500".into());
        }
        let (end, error) = match s.breaks.get_mut(title) {
            Some((at, error)) if !at.is_empty() => (at.remove(0), *error),
            _ => (track.info.length, false),
        };
        let chunks = stream::iter((position_ms..end).step_by(7)).map(move |at| Ok(vec![0; (end - at).min(7) as usize * BYTES_PER_MS]));
        let last = stream::iter(error.then(|| Err("terminated".to_string())));
        Ok(chunks.chain(last).boxed())
    }
}

/// Counts frames. hold() and limit() keep writes waiting, like a full queue.
pub struct FakeOut {
    seen: Mutex<Vec<(String, u64)>>,
    limit: watch::Sender<usize>,
    cleared: AtomicU32,
    ended: AtomicU32,
}

impl Default for FakeOut {
    fn default() -> Self {
        FakeOut { seen: Mutex::default(), limit: watch::Sender::new(usize::MAX), cleared: AtomicU32::new(0), ended: AtomicU32::new(0) }
    }
}

impl FakeOut {
    pub fn hold(&self) {
        self.limit(0);
    }
    pub fn limit(&self, frames: usize) {
        self.limit.send_replace(frames);
    }
    pub fn release(&self) {
        self.limit(usize::MAX);
    }
    /// The frames written: title and position.
    pub fn seen(&self) -> Vec<(String, u64)> {
        self.seen.lock().unwrap().clone()
    }
    pub fn played_ms(&self) -> u64 {
        self.seen.lock().unwrap().len() as u64 * FRAME_MS
    }
    pub fn cleared(&self) -> u32 {
        self.cleared.load(Ordering::SeqCst)
    }
    pub fn ended(&self) -> u32 {
        self.ended.load(Ordering::SeqCst)
    }
}

impl AudioOut for FakeOut {
    fn write<'a>(&'a self, frame: Frame<'a>) -> BoxFuture<'a, Result<(), String>> {
        assert_eq!(frame.pcm.len(), 960 * 2);
        Box::pin(async move {
            let mut limit = self.limit.subscribe();
            limit.wait_for(|&limit| self.seen.lock().unwrap().len() < limit).await.map_err(|e| e.to_string())?;
            self.seen.lock().unwrap().push((frame.track.info.title.clone(), frame.position_ms));
            Ok(())
        })
    }
    fn clear(&self) {
        self.cleared.fetch_add(1, Ordering::SeqCst);
    }
    fn ended(&self) {
        self.ended.fetch_add(1, Ordering::SeqCst);
    }
}

#[derive(Default)]
pub struct FakeApi {
    /// Who is in which voice room.
    voice: Mutex<HashMap<String, String>>,
    pub answers: Mutex<Vec<Answer>>,
    pub follow_ups: Mutex<Vec<Message>>,
    pub messages: Mutex<Vec<(String, Message)>>,
    /// Every visible answer, in order.
    replies: Mutex<Vec<String>>,
    pub down: Mutex<bool>,
}

impl FakeApi {
    pub fn in_voice(&self, user: &str, room: Option<&str>) {
        let mut voice = self.voice.lock().unwrap();
        match room {
            Some(room) => voice.insert(user.into(), room.into()),
            None => voice.remove(user),
        };
    }
    pub fn last_reply(&self) -> String {
        self.replies.lock().unwrap().last().cloned().unwrap_or_default()
    }
}

impl Api for FakeApi {
    async fn answer(&self, _: &Interaction, answer: Answer) -> Result<(), Error> {
        if let Answer::Reply(m) = &answer {
            self.replies.lock().unwrap().push(m.content.clone());
        }
        self.answers.lock().unwrap().push(answer);
        Ok(())
    }
    async fn follow_up(&self, _: &Interaction, message: Message) -> Result<(), Error> {
        self.replies.lock().unwrap().push(message.content.clone());
        self.follow_ups.lock().unwrap().push(message);
        Ok(())
    }
    async fn send_message(&self, room: &str, message: Message) -> Result<(), Error> {
        self.messages.lock().unwrap().push((room.into(), message));
        Ok(())
    }
    async fn rooms(&self) -> Result<Vec<Room>, Error> {
        if *self.down.lock().unwrap() {
            return Err(Error::Other("network down".into()));
        }
        let room = |id: &str, kind: &str| Room { id: id.into(), kind: kind.into() };
        Ok(vec![room(TEXT, "text"), room(VOICE_A, "voice"), room(VOICE_B, "voice")])
    }
    async fn voice_states(&self, room: &str) -> Result<Vec<VoiceState>, Error> {
        let voice = self.voice.lock().unwrap();
        Ok(voice.iter().filter(|(_, r)| *r == room).map(|(user, _)| VoiceState { user_id: user.clone() }).collect())
    }
    async fn user(&self, id: &str) -> Result<User, Error> {
        Ok(User { id: id.into(), name: String::new(), is_bot: id == BOT })
    }
}

/// A voice connection that always works, unless `fail` says otherwise.
pub struct FakeVoice {
    pub player: Player,
    pub out: Arc<FakeOut>,
    room: Mutex<Option<String>>,
    pub joins: Mutex<Vec<String>>,
    pub leaves: AtomicU32,
    /// The next join fails with this.
    pub fail: Mutex<Option<Error>>,
}

impl FakeVoice {
    pub fn new(player: Player) -> FakeVoice {
        FakeVoice { player, out: Arc::default(), room: Mutex::default(), joins: Mutex::default(), leaves: AtomicU32::new(0), fail: Mutex::default() }
    }
}

impl Voice for FakeVoice {
    fn room(&self) -> Option<String> {
        self.room.lock().unwrap().clone()
    }
    async fn join(&self, room: &str) -> Result<(), Error> {
        if let Some(e) = self.fail.lock().unwrap().take() {
            return Err(e);
        }
        self.joins.lock().unwrap().push(room.into());
        *self.room.lock().unwrap() = Some(room.into());
        self.player.set_output(Some(self.out.clone()));
        Ok(())
    }
    async fn leave(&self) {
        self.leaves.fetch_add(1, Ordering::SeqCst);
        self.disconnect().await;
    }
    async fn disconnect(&self) -> Option<String> {
        self.player.set_output(None);
        self.room.lock().unwrap().take()
    }
}

pub fn command(name: &str, user: &str, query: Option<&str>) -> Interaction {
    let user = User { id: user.into(), name: if user == ALICE { "Alice" } else { "Bob" }.into(), is_bot: false };
    let options = query.map(|q| vec![CommandOption { name: "query".into(), value: q.into() }]);
    Interaction { id: "i1".into(), token: "tok-1".into(), kind: "command".into(), room_id: TEXT.into(), user, command: Some(name.into()), options }
}

/// A stand-in for ffmpeg: a shell script that ignores its arguments, unless it
/// looks at them. Returns its path; it is deleted when the second part goes.
pub fn fake_ffmpeg(script: &str) -> (String, Deleted) {
    static COUNT: AtomicU32 = AtomicU32::new(0);
    let name = format!("fake-ffmpeg-{}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::SeqCst));
    let path = std::env::temp_dir().join(name);
    // Written by another process: were it open for writing here while another
    // test starts a program, that program would inherit it, and running the
    // script would fail with "text file busy".
    let write = "printf '#!/bin/sh\\n%s\\n' \"$2\" > \"$1\" && chmod 755 \"$1\"";
    let written = std::process::Command::new("sh").args(["-c", write, "sh"]).arg(&path).arg(script).status().unwrap();
    assert!(written.success());
    (path.to_string_lossy().into_owned(), Deleted(path))
}

pub struct Deleted(std::path::PathBuf);

impl Drop for Deleted {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}
