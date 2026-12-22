//! The queue and the playback loop. A task reads PCM from the source
//! (NodeLink) and writes 20 ms frames to the output, which paces it: LiveKit's
//! audio source waits while its queue is full. Commands change the shared state
//! and the task reacts, so skip and pause act at once.
//!
//! Pause stops reading: the held NodeLink stream survives at least 5 minutes
//! (docs/specs/AUDIO_BOTS.md §5). A longer pause drops the stream, and resume
//! reopens it at the position.

use crate::log::log;
use crate::nodelink::{BYTES_PER_MS, Source, Track};
use futures_util::StreamExt;
use futures_util::future::BoxFuture;
use std::collections::VecDeque;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio::time::{Instant, sleep, timeout};

pub const FRAME_MS: u64 = 20;
const FRAME_BYTES: usize = BYTES_PER_MS * FRAME_MS as usize;
pub const MAX_QUEUE: usize = 100;
/// A stream that sends nothing for this long is broken.
const STALLED: Duration = Duration::from_secs(30);
/// After this much good playback, earlier breaks no longer count.
const FORGET_BREAKS_MS: u64 = 30_000;

/// 20 ms of a song: interleaved stereo.
pub struct Frame<'a> {
    pub pcm: &'a [i16],
    pub track: &'a Arc<Track>,
    /// Where in the track it starts.
    pub position_ms: u64,
}

/// Where the sound goes.
pub trait AudioOut: Send + Sync {
    /// Done when the frame is queued; waits while the output's queue is full.
    fn write<'a>(&'a self, frame: Frame<'a>) -> BoxFuture<'a, Result<(), String>>;
    /// Drops what is queued (skip, stop).
    fn clear(&self);
    /// Nothing plays any more: the queue ran out.
    fn ended(&self);
}

#[derive(Clone)]
pub struct QueueItem {
    pub track: Arc<Track>,
    pub requested_by: String,
    /// The text room it was asked for in.
    pub room: String,
}

pub enum PlayerEvent {
    Started(QueueItem),
    /// It can't be played, or broke too often.
    Failed(QueueItem),
    /// The queue ran out, or stop().
    Idle,
}

#[derive(Clone)]
pub struct PlayerOptions {
    /// A pause longer than this drops the held stream.
    pub hold: Duration,
    /// Reopens of a stream that broke mid-track before giving up on it.
    pub max_reopens: u32,
}

impl Default for PlayerOptions {
    fn default() -> Self {
        PlayerOptions { hold: Duration::from_secs(4 * 60), max_reopens: 2 }
    }
}

/// Why the current stream has to end.
#[derive(Clone, Copy, PartialEq)]
enum Interrupt {
    /// Skip or stop: on to what the queue holds.
    Next,
    /// Paused too long.
    Hold,
}

#[derive(Default)]
struct State {
    out: Option<Arc<dyn AudioOut>>,
    queue: VecDeque<QueueItem>,
    current: Option<QueueItem>,
    position_ms: u64,
    paused: bool,
    /// Counts pauses, so an old pause's timer does nothing.
    pauses: u64,
    interrupt: Option<Interrupt>,
}

impl State {
    fn playable(&self) -> Option<Arc<dyn AudioOut>> {
        if self.paused { None } else { self.out.clone() }
    }
}

/// A handle on the player; clones share it.
#[derive(Clone)]
pub struct Player {
    state: watch::Sender<State>,
    hold: Duration,
}

impl Player {
    /// Starts the playback task (needs a Tokio runtime).
    pub fn new<S: Source>(source: Arc<S>, events: mpsc::UnboundedSender<PlayerEvent>, options: PlayerOptions) -> Player {
        let state = watch::Sender::new(State::default());
        let playback = Playback { source, state: state.clone(), events, max_reopens: options.max_reopens };
        tokio::spawn(playback.run());
        Player { state, hold: options.hold }
    }

    /// Sets where the sound goes, or None while there is nowhere: playback waits.
    pub fn set_output(&self, out: Option<Arc<dyn AudioOut>>) {
        self.state.send_modify(|s| s.out = out);
    }

    /// The song playing and the position in it, ms.
    pub fn now_playing(&self) -> Option<(QueueItem, u64)> {
        let s = self.state.borrow();
        s.current.clone().map(|item| (item, s.position_ms))
    }

    pub fn upcoming(&self) -> Vec<QueueItem> {
        self.state.borrow().queue.iter().cloned().collect()
    }

    pub fn is_paused(&self) -> bool {
        self.state.borrow().paused
    }

    /// Whether a song plays, is paused, or waits.
    pub fn is_active(&self) -> bool {
        let s = self.state.borrow();
        s.current.is_some() || !s.queue.is_empty()
    }

    /// Adds songs; returns how many fit.
    pub fn enqueue(&self, items: Vec<QueueItem>) -> usize {
        let mut added = 0;
        self.state.send_modify(|s| {
            added = items.len().min(MAX_QUEUE - s.queue.len());
            s.queue.extend(items.into_iter().take(added));
        });
        added
    }

    /// Ends the current song; returns it.
    pub fn skip(&self) -> Option<QueueItem> {
        let mut skipped = None;
        self.state.send_modify(|s| {
            skipped = s.current.clone();
            next(s);
        });
        self.clear_output();
        skipped
    }

    /// Ends the current song and empties the queue.
    pub fn stop(&self) {
        self.state.send_modify(|s| {
            s.queue.clear();
            next(s);
        });
        self.clear_output();
    }

    /// False when there is nothing to pause.
    pub fn pause(&self) -> bool {
        let mut number = None;
        self.state.send_if_modified(|s| {
            let can = s.current.is_some() && !s.paused;
            if can {
                s.paused = true;
                s.pauses += 1;
                number = Some(s.pauses);
            }
            can
        });
        let Some(number) = number else { return false };
        let (state, hold) = (self.state.clone(), self.hold);
        tokio::spawn(async move {
            sleep(hold).await;
            state.send_if_modified(|s| {
                let held = s.paused && s.pauses == number && s.interrupt.is_none();
                if held {
                    s.interrupt = Some(Interrupt::Hold);
                }
                held
            });
        });
        true
    }

    /// False when it isn't paused.
    pub fn resume(&self) -> bool {
        self.state.send_if_modified(|s| std::mem::take(&mut s.paused))
    }

    fn clear_output(&self) {
        let out = self.state.borrow().out.clone();
        if let Some(out) = out {
            out.clear();
        }
    }
}

fn next(s: &mut State) {
    if s.current.is_some() {
        s.interrupt = Some(Interrupt::Next);
        s.paused = false;
    }
}

struct Playback<S> {
    source: Arc<S>,
    state: watch::Sender<State>,
    events: mpsc::UnboundedSender<PlayerEvent>,
    max_reopens: u32,
}

impl<S: Source> Playback<S> {
    async fn run(self) {
        loop {
            self.when(|s| (!s.queue.is_empty()).then_some(())).await;
            while let Some(item) = self.take_next() {
                let _ = self.events.send(PlayerEvent::Started(item.clone()));
                if let Err(e) = self.play(&item.track).await {
                    log!("playback of a track failed: {e}");
                    let _ = self.events.send(PlayerEvent::Failed(item));
                }
            }
            let out = self.state.borrow().out.clone();
            if let Some(out) = out {
                out.ended();
            }
            let _ = self.events.send(PlayerEvent::Idle);
        }
    }

    /// Waits until `ready` gives something.
    async fn when<T>(&self, ready: impl Fn(&State) -> Option<T>) -> T {
        let mut changes = self.state.subscribe();
        loop {
            // The borrow ends before the wait.
            let got = ready(&changes.borrow_and_update());
            if let Some(got) = got {
                return got;
            }
            if changes.changed().await.is_err() {
                // Can't happen: self.state keeps the channel open.
                std::future::pending::<()>().await;
            }
        }
    }

    /// Makes the next song of the queue the current one.
    fn take_next(&self) -> Option<QueueItem> {
        let mut item = None;
        self.state.send_modify(|s| {
            item = s.queue.pop_front();
            s.current = item.clone();
            s.position_ms = 0;
            s.paused = false;
            s.interrupt = None;
        });
        item
    }

    fn position(&self) -> u64 {
        self.state.borrow().position_ms
    }

    /// Plays a song to its end, or until skip or stop. An error when it can't
    /// be played.
    async fn play(&self, track: &Arc<Track>) -> Result<(), String> {
        let mut reopens = 0;
        loop {
            let from = self.position();
            // Dropping the stream closes NodeLink's connection and gives up a
            // write that waits for a full queue.
            let result = tokio::select! {
                biased;
                why = self.when(|s| s.interrupt) => Err(why),
                result = self.stream(track) => Ok(result),
            };
            let result = match result {
                Err(Interrupt::Next) => return Ok(()),
                Err(Interrupt::Hold) => {
                    // Reopened at the position after resume.
                    self.state.send_modify(|s| {
                        if s.interrupt == Some(Interrupt::Hold) {
                            s.interrupt = None;
                        }
                    });
                    continue;
                }
                Ok(result) => result,
            };
            // NodeLink sometimes closes a long track without a clean end;
            // anything well short of the length is a break.
            let at = self.position();
            if near_end(track, at) {
                return Ok(());
            }
            let why = result.err().unwrap_or("the stream ended early".into());
            if at - from >= FORGET_BREAKS_MS {
                reopens = 0;
            }
            if reopens == self.max_reopens {
                return Err(why);
            }
            reopens += 1;
            log!("stream broke at {} s ({why}); reopening ({reopens}/{})", at / 1000, self.max_reopens);
        }
    }

    /// Plays from the current position until the stream ends.
    async fn stream(&self, track: &Arc<Track>) -> Result<(), String> {
        self.when(State::playable).await;
        let start = if track.info.is_stream { 0 } else { self.position() };
        let stalled = |_| format!("nothing for {} s", STALLED.as_secs());
        let asked = Instant::now();
        let mut pcm = timeout(STALLED, self.source.stream(track, start)).await.map_err(stalled)??;
        let mut pending: Vec<u8> = vec![];
        let mut frame: Vec<i16> = Vec::with_capacity(FRAME_BYTES / 2);
        while let Some(chunk) = timeout(STALLED, pcm.next()).await.map_err(stalled)? {
            let chunk = chunk?;
            if frame.is_empty() && pending.is_empty() {
                log!("stream opened in {} ms", asked.elapsed().as_millis());
            }
            pending.extend(chunk);
            let whole = pending.len() - pending.len() % FRAME_BYTES;
            for bytes in pending[..whole].as_chunks::<FRAME_BYTES>().0 {
                frame.clear();
                frame.extend(bytes.as_chunks().0.iter().map(|&b| i16::from_le_bytes(b)));
                self.write(track, &frame).await?;
                // Nobody waits for the position: no wake-up.
                self.state.send_if_modified(|s| {
                    s.position_ms += FRAME_MS;
                    false
                });
            }
            pending.drain(..whole);
        }
        Ok(())
    }

    /// Writes one frame, waiting while paused or without an output. When the
    /// output changes meanwhile (a LiveKit reconnect or leave), the frame goes
    /// to the next one, and the old one's error doesn't count.
    async fn write(&self, track: &Arc<Track>, pcm: &[i16]) -> Result<(), String> {
        loop {
            let out = self.when(State::playable).await;
            let same = |s: &State| s.out.as_ref().is_some_and(|o| Arc::ptr_eq(o, &out));
            let frame = Frame { pcm, track, position_ms: self.position() };
            tokio::select! {
                biased;
                result = out.write(frame) => {
                    if result.is_ok() || same(&self.state.borrow()) {
                        return result;
                    }
                }
                () = self.when(|s| (!same(s)).then_some(())) => {}
            }
        }
    }
}

/// Within 3 s (or a tenth, for short tracks) of the end. Never for live streams.
fn near_end(track: &Track, position_ms: u64) -> bool {
    let length = track.info.length;
    !track.info.is_stream && position_ms >= length - (length / 10).min(3000)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fakes::{FakeOut, FakeSource, item, track, until};
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct Setup {
        source: Arc<FakeSource>,
        out: Arc<FakeOut>,
        player: Player,
        events: Arc<Mutex<Vec<String>>>,
    }

    impl Setup {
        fn new(options: PlayerOptions) -> Setup {
            let (source, out) = (Arc::new(FakeSource::default()), Arc::new(FakeOut::default()));
            let (tx, mut rx) = mpsc::unbounded_channel();
            let player = Player::new(Arc::clone(&source), tx, options);
            player.set_output(Some(out.clone()));
            let events = Arc::new(Mutex::new(vec![]));
            let list = Arc::clone(&events);
            tokio::spawn(async move {
                while let Some(event) = rx.recv().await {
                    list.lock().unwrap().push(match event {
                        PlayerEvent::Started(i) => format!("start {}", i.track.info.title),
                        PlayerEvent::Failed(i) => format!("fail {}", i.track.info.title),
                        PlayerEvent::Idle => "idle".into(),
                    });
                }
            });
            Setup { source, out, player, events }
        }

        fn events(&self) -> Vec<String> {
            self.events.lock().unwrap().clone()
        }

        async fn has(&self, event: &str) {
            until(|| self.events().iter().any(|e| e == event), event).await;
        }
    }

    fn setup() -> Setup {
        Setup::new(PlayerOptions::default())
    }

    #[tokio::test]
    async fn plays_the_queue_in_order_every_frame_of_every_track() {
        let s = setup();
        s.player.enqueue(vec![item("one", 1000), item("two", 500)]);
        s.has("idle").await;
        assert_eq!(s.events(), ["start one", "start two", "idle"]);
        assert_eq!(s.out.played_ms(), 1500);
        assert!(!s.player.is_active());
        assert_eq!(s.out.ended(), 1);
        // Each frame says which song it is of, and where in it.
        let seen = s.out.seen();
        assert_eq!((seen[0].clone(), seen[49].clone(), seen[50].clone()), (("one".into(), 0), ("one".into(), 980), ("two".into(), 0)));
    }

    #[tokio::test]
    async fn waits_for_an_output_before_reading() {
        let s = setup();
        s.player.set_output(None);
        s.player.enqueue(vec![item("one", 200)]);
        sleep(Duration::from_millis(20)).await;
        assert!(s.source.calls().is_empty());
        s.player.set_output(Some(s.out.clone()));
        s.has("idle").await;
        assert_eq!(s.out.played_ms(), 200);
    }

    #[tokio::test]
    async fn skip_drops_what_is_queued_and_moves_on() {
        let s = setup();
        s.out.hold();
        s.player.enqueue(vec![item("one", 10_000), item("two", 300)]);
        s.has("start one").await;
        assert_eq!(s.player.skip().unwrap().track.info.title, "one");
        s.out.release();
        s.has("idle").await;
        assert_eq!(s.events(), ["start one", "start two", "idle"]);
        assert!(s.out.cleared() >= 1);
        assert_eq!(s.out.played_ms(), 300);
    }

    #[tokio::test]
    async fn stop_clears_the_queue() {
        let s = setup();
        s.out.hold();
        s.player.enqueue(vec![item("one", 10_000), item("two", 300)]);
        s.has("start one").await;
        s.player.stop();
        s.has("idle").await;
        assert_eq!(s.events(), ["start one", "idle"]);
        assert!(s.player.upcoming().is_empty());
        assert!(s.player.skip().is_none());
    }

    #[tokio::test]
    async fn pause_stops_writing_and_resume_continues_where_it_was() {
        let s = setup();
        s.out.hold();
        assert!(!s.player.pause(), "nothing plays");
        s.player.enqueue(vec![item("one", 1000)]);
        s.has("start one").await;
        assert!(s.player.pause());
        assert!(!s.player.pause());
        s.out.release();
        sleep(Duration::from_millis(20)).await;
        let at_pause = s.out.played_ms();
        sleep(Duration::from_millis(20)).await;
        assert_eq!(s.out.played_ms(), at_pause, "frames written while paused");
        assert!(s.player.resume());
        assert!(!s.player.resume());
        s.has("idle").await;
        assert_eq!(s.out.played_ms(), 1000);
        assert_eq!(s.source.calls().len(), 1);
    }

    #[tokio::test]
    async fn a_long_pause_drops_the_stream_and_resume_reopens_it_at_the_position() {
        let s = Setup::new(PlayerOptions { hold: Duration::from_millis(10), ..Default::default() });
        s.out.limit(10);
        s.player.enqueue(vec![item("one", 2000)]);
        until(|| s.out.played_ms() == 200, "some audio").await;
        s.player.pause();
        s.out.release();
        sleep(Duration::from_millis(40)).await;
        let (_, position) = s.player.now_playing().unwrap();
        assert!(position >= 200, "position {position}");
        s.player.resume();
        s.has("idle").await;
        assert_eq!(s.source.calls(), [("one".into(), 0), ("one".into(), position)]);
        assert_eq!(s.out.played_ms(), 2000);
    }

    #[tokio::test]
    async fn stop_ends_a_song_whose_stream_a_pause_dropped() {
        let s = Setup::new(PlayerOptions { hold: Duration::from_millis(5), ..Default::default() });
        s.out.limit(10);
        s.player.enqueue(vec![item("one", 2000)]);
        until(|| s.out.played_ms() == 200, "some audio").await;
        s.player.pause();
        sleep(Duration::from_millis(30)).await;
        s.player.stop();
        s.has("idle").await;
        assert!(!s.player.is_active() && !s.player.is_paused());
    }

    #[tokio::test]
    async fn reopens_a_stream_that_breaks_mid_track() {
        for error in [false, true] {
            let s = setup();
            s.source.breaks("one", &[600], error);
            s.player.enqueue(vec![item("one", 2000)]);
            s.has("idle").await;
            assert_eq!(s.events(), ["start one", "idle"]);
            assert_eq!(s.source.calls(), [("one".into(), 0), ("one".into(), 600)]);
            assert_eq!(s.out.played_ms(), 2000);
        }
    }

    #[tokio::test]
    async fn a_break_within_3_s_of_the_end_is_the_end() {
        let s = setup();
        s.source.breaks("one", &[58_000], true);
        s.player.enqueue(vec![item("one", 60_000)]);
        s.has("idle").await;
        assert_eq!(s.source.calls().len(), 1);
        assert_eq!(s.out.played_ms(), 58_000);
    }

    #[tokio::test]
    async fn gives_up_on_a_track_after_the_reopens_and_plays_the_next() {
        let s = setup();
        s.source.breaks("one", &[200, 300, 400], false);
        s.player.enqueue(vec![item("one", 5000), item("two", 200)]);
        s.has("idle").await;
        assert_eq!(s.events(), ["start one", "fail one", "start two", "idle"]);
        assert_eq!(s.source.calls().iter().filter(|c| c.0 == "one").count(), 3);
    }

    #[tokio::test]
    async fn breaks_far_apart_dont_add_up() {
        let s = setup();
        // An hour-long mix that breaks every 40 s, five times.
        s.source.breaks("mix", &[40_000, 80_000, 120_000, 160_000, 200_000], true);
        s.player.enqueue(vec![item("mix", 240_000)]);
        s.has("idle").await;
        assert_eq!(s.events(), ["start mix", "idle"]);
        assert_eq!(s.out.played_ms(), 240_000);
    }

    #[tokio::test]
    async fn reports_a_track_whose_stream_cant_be_opened() {
        let s = Setup::new(PlayerOptions { max_reopens: 0, ..Default::default() });
        s.source.refuse("one");
        s.player.enqueue(vec![item("one", 1000), item("two", 100)]);
        s.has("idle").await;
        assert_eq!(s.events(), ["start one", "fail one", "start two", "idle"]);
    }

    /// Takes 10 frames; the 11th write fails once the test allows it.
    #[derive(Default)]
    struct Closing {
        taken: AtomicU64,
        close: tokio::sync::Notify,
    }

    impl AudioOut for Closing {
        fn write<'a>(&'a self, _: Frame<'a>) -> BoxFuture<'a, Result<(), String>> {
            Box::pin(async {
                if self.taken.fetch_add(1, Ordering::SeqCst) < 10 {
                    return Ok(());
                }
                self.close.notified().await;
                Err("closed".into())
            })
        }
        fn clear(&self) {}
        fn ended(&self) {}
    }

    #[tokio::test]
    async fn a_frame_goes_to_the_next_output_when_its_output_closes() {
        let s = setup();
        let closing = Arc::new(Closing::default());
        s.player.set_output(Some(closing.clone()));
        s.player.enqueue(vec![item("one", 1000)]);
        until(|| closing.taken.load(Ordering::SeqCst) > 10, "11th write").await;
        // As a leave or a reconnect does: detach it, then close it.
        s.player.set_output(None);
        closing.close.notify_one();
        sleep(Duration::from_millis(10)).await;
        s.player.set_output(Some(s.out.clone()));
        s.has("idle").await;
        assert_eq!(s.events(), ["start one", "idle"]);
        assert_eq!(s.source.calls().len(), 1, "no reopen");
        assert_eq!(10 * 20 + s.out.played_ms(), 1000);
    }

    #[tokio::test]
    async fn the_queue_is_capped() {
        let s = setup();
        s.out.hold();
        let added = s.player.enqueue((0..150).map(|n| item(&format!("t{n}"), 1000)).collect());
        assert_eq!(added, 100);
        assert!(s.player.upcoming().len() <= 100);
    }

    #[test]
    fn near_the_end() {
        let mut live = track("live", 0);
        live.info.is_stream = true;
        assert!(!near_end(&live, 999_999));
        let (minute, short) = (track("t", 60_000), track("t", 10_000));
        assert!(near_end(&minute, 57_000) && !near_end(&minute, 56_999));
        assert!(near_end(&short, 9000) && !near_end(&short, 8999));
    }
}
