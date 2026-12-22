//! The visualizer as the voice connection sees it, and the thread that draws.
//!
//! One thread lives as long as the bot. It owns the GPU, finds an encoder that
//! works once, and gets the sound the player writes. A voice connection gives
//! it a video track to feed (attach); it draws and encodes only while someone
//! watches. When it fails, it says so and stops; the music plays on.

use super::Painter;
use super::encode::{self, Encoder, Unit};
use super::scene::Style;
use super::show::Show;
use crate::bench::{ms, percentile};
use crate::log::log;
use crate::lyrics::Lyrics;
use crate::nodelink::Track;
use futures_util::future::BoxFuture;
use livekit::webrtc::video_frame::{EncodedFrameType, EncodedVideoCodec, EncodedVideoFrame};
use livekit::webrtc::video_source::{VideoResolution, native::NativeVideoSource};
use std::collections::VecDeque;
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::sync::watch;

/// Keeps drawing this long after the last viewer left: a quick return doesn't
/// restart ffmpeg.
const IDLE: Duration = Duration::from_secs(5);
const REPORT: Duration = Duration::from_secs(5);
/// ffmpeg may stop this often per viewing before the picture stays off.
const MAX_RESTARTS: u32 = 3;
/// Songs whose lyrics are remembered.
const REMEMBERED: usize = 32;

#[derive(Clone, Debug)]
pub struct Settings {
    pub encode: encode::Settings,
    /// Always this scene; None: another one each song.
    pub style: Option<Style>,
    /// Draw even without a GPU, on the CPU (for checks).
    pub software: bool,
    /// How long sound waits in LiveKit's queue, ms.
    pub delay_ms: u32,
}

/// Looks timed lyrics up.
pub type Lookup = Arc<dyn Fn(Arc<Track>) -> BoxFuture<'static, Result<Option<Lyrics>, String>> + Send + Sync>;

enum Order {
    /// Feed this video track. Shares are numbered; a later one replaces it.
    Attach(u64, NativeVideoSource),
    Detach(u64),
    Watched(u64, bool),
    Sound { pcm: Vec<i16>, track: Arc<Track>, position_ms: u64 },
    Cleared,
    Ended,
    Lyrics(Arc<Track>, Option<Arc<Lyrics>>),
}

pub struct Visualizer {
    orders: Sender<Order>,
    /// None until the thread knows whether it can draw and encode.
    works: watch::Receiver<Option<bool>>,
    pub settings: Settings,
}

impl Visualizer {
    /// Starts the thread; call it on the Tokio runtime that is to look lyrics up.
    pub fn start(settings: Settings, lookup: Option<Lookup>) -> Visualizer {
        let (orders, inbox) = channel();
        let (tell, works) = watch::channel(None);
        let library = lookup.map(|lookup| Library { lookup, runtime: tokio::runtime::Handle::current(), answers: orders.clone(), asked: None, known: Arc::default() });
        let s = settings.clone();
        std::thread::spawn(move || {
            let studio = Studio::new(s, inbox, library);
            tell.send_replace(Some(studio.is_ok()));
            if let Err(e) = studio.and_then(Studio::run) {
                log!("visualizer off, playing audio only: {e}");
                tell.send_replace(Some(false));
            }
        });
        Visualizer { orders, works, settings }
    }

    /// Whether it can draw and encode here; waits until that is known.
    pub async fn works(&self) -> bool {
        self.works.clone().wait_for(Option::is_some).await.is_ok_and(|w| *w == Some(true))
    }

    /// The thread may have stopped: then there is nothing to tell.
    fn order(&self, order: Order) {
        let _ = self.orders.send(order);
    }

    pub fn attach(&self, share: u64, source: NativeVideoSource) {
        self.order(Order::Attach(share, source));
    }

    /// Stops feeding this share, also when its attach is still to come.
    pub fn detach(&self, share: u64) {
        self.order(Order::Detach(share));
    }

    pub fn watched(&self, share: u64, watched: bool) {
        self.order(Order::Watched(share, watched));
    }

    pub fn sound(&self, pcm: &[i16], track: &Arc<Track>, position_ms: u64) {
        self.order(Order::Sound { pcm: pcm.to_vec(), track: Arc::clone(track), position_ms });
    }

    pub fn cleared(&self) {
        self.order(Order::Cleared);
    }

    pub fn ended(&self) {
        self.order(Order::Ended);
    }
}

type Known = Arc<Mutex<VecDeque<(String, Option<Arc<Lyrics>>)>>>;

/// Looks lyrics up once per song and remembers the last answers, so a second
/// play or viewer doesn't ask the providers again. A failed lookup isn't
/// remembered: lyrics are decoration, the song goes on without them.
struct Library {
    lookup: Lookup,
    runtime: tokio::runtime::Handle,
    answers: Sender<Order>,
    asked: Option<Arc<Track>>,
    known: Known,
}

impl Library {
    fn ask(&mut self, track: &Arc<Track>) {
        if self.asked.as_ref().is_some_and(|t| Arc::ptr_eq(t, track)) {
            return;
        }
        self.asked = Some(Arc::clone(track));
        let (track, answers, known) = (Arc::clone(track), self.answers.clone(), Arc::clone(&self.known));
        let remembered = known.lock().unwrap().iter().find(|(encoded, _)| *encoded == track.encoded).map(|(_, l)| l.clone());
        if let Some(lyrics) = remembered {
            let _ = answers.send(Order::Lyrics(track, lyrics));
            return;
        }
        let answer = (self.lookup)(Arc::clone(&track));
        self.runtime.spawn(async move {
            let lyrics = match answer.await {
                Ok(lyrics) => {
                    let lyrics = lyrics.map(Arc::new);
                    let mut known = known.lock().unwrap();
                    known.push_back((track.encoded.clone(), lyrics.clone()));
                    if known.len() > REMEMBERED {
                        known.pop_front();
                    }
                    lyrics
                }
                Err(e) => {
                    log!("lyrics lookup failed: {e}");
                    None
                }
            };
            match &lyrics {
                Some(l) => log!("visualizer: lyrics timed by {}, {} lines", if l.by_word { "word" } else { "line" }, l.lines.len()),
                None => log!("visualizer: no timed lyrics"),
            }
            let _ = answers.send(Order::Lyrics(track, lyrics));
        });
    }
}

/// What came back from the encoder since the last report.
#[derive(Default)]
struct Encoded {
    latency: Vec<f64>,
    accepted: u32,
    refused: u32,
    /// The first one of this viewing.
    first: Option<Instant>,
}

/// Drawing and encoding, while someone watches.
struct Take {
    encoder: Encoder,
    encoded: Arc<Mutex<Encoded>>,
    started: Instant,
    /// Frame n is due at `started` + n periods.
    n: u32,
    /// Set when the last viewer left.
    stop_at: Option<Instant>,
    restarts: u32,
    /// Since the last report.
    reported: Instant,
    drawn: Vec<f64>,
    late: u32,
    busy: u32,
}

struct Studio {
    settings: Settings,
    period: Duration,
    inbox: Receiver<Order>,
    library: Option<Library>,
    painter: Painter,
    show: Show,
    share: Option<(u64, NativeVideoSource)>,
    /// The newest share that was detached.
    gone: u64,
    watched: bool,
    take: Option<Take>,
}

impl Studio {
    fn new(mut settings: Settings, inbox: Receiver<Order>, library: Option<Library>) -> Result<Studio, String> {
        let painter = Painter::new(settings.encode.width, settings.encode.height)?;
        if painter.software() && !settings.software {
            return Err(format!("no GPU here, only {}", painter.describe()));
        }
        settings.encode.encoder = working_encoder(&settings.encode)?;
        let e = &settings.encode;
        log!("visualizer: {}x{} at {} fps with {}, drawn by {}", e.width, e.height, e.fps, e.encoder, painter.describe());
        let show = Show::new(settings.style, library.is_some(), settings.delay_ms, Instant::now());
        let period = Duration::from_secs_f64(1.0 / f64::from(e.fps));
        Ok(Studio { settings, period, inbox, library, painter, show, share: None, gone: 0, watched: false, take: None })
    }

    /// Until the bot ends, or the GPU fails.
    fn run(mut self) -> Result<(), String> {
        loop {
            let order = match &self.take {
                None => self.inbox.recv().map_err(|_| RecvTimeoutError::Disconnected),
                Some(take) => {
                    let due = take.started + self.period * take.n;
                    self.inbox.recv_timeout(due.saturating_duration_since(Instant::now()))
                }
            };
            match order {
                Ok(order) => self.follow(order),
                Err(RecvTimeoutError::Timeout) => {}
                Err(RecvTimeoutError::Disconnected) => return Ok(()),
            }
            let now = Instant::now();
            if self.take.as_ref().is_some_and(|t| t.stop_at.is_some_and(|at| now >= at)) {
                log!("visualizer: nobody watching, pausing");
                self.stop();
            }
            if self.take.as_ref().is_some_and(|t| now >= t.started + self.period * t.n) {
                self.draw()?;
            }
        }
    }

    fn follow(&mut self, order: Order) {
        let now = Instant::now();
        match order {
            Order::Attach(share, source) if share > self.gone => {
                self.stop();
                self.watched = false;
                self.share = Some((share, source));
            }
            Order::Attach(..) => {}
            Order::Detach(share) => {
                self.gone = self.gone.max(share);
                if self.share.as_ref().is_some_and(|(s, _)| *s <= share) {
                    self.stop();
                    self.share = None;
                }
            }
            Order::Watched(share, watched) => {
                if self.share.as_ref().is_some_and(|(s, _)| *s == share) {
                    self.watched = watched;
                    if let Some(take) = &mut self.take {
                        take.stop_at = (!watched).then(|| now + IDLE);
                    } else if watched {
                        log!("visualizer: someone is watching");
                        self.start(0);
                    }
                }
            }
            Order::Sound { pcm, track, position_ms } => {
                self.show.sound(&pcm, &track, position_ms, now);
                self.ask_lyrics();
            }
            Order::Cleared => self.show.cleared(),
            Order::Ended => self.show.ended(),
            Order::Lyrics(track, lyrics) => self.show.lyrics(&track, lyrics, now),
        }
    }

    /// Only while someone watches.
    fn ask_lyrics(&mut self) {
        if self.take.is_some()
            && let (Some(library), Some(track)) = (&mut self.library, self.show.wanted_lyrics())
        {
            library.ask(track);
        }
    }

    fn start(&mut self, restarts: u32) {
        let Some((_, source)) = &self.share else { return };
        let encoded = Arc::new(Mutex::new(Encoded::default()));
        let encoder = match Encoder::start(&self.settings.encode, deliver(source.clone(), &self.settings.encode, Arc::clone(&encoded))) {
            Ok(encoder) => encoder,
            Err(e) => return log!("visualizer: no picture until someone watches again: {e}"),
        };
        let now = Instant::now();
        self.take = Some(Take { encoder, encoded, started: now, n: 0, stop_at: None, restarts, reported: now, drawn: vec![], late: 0, busy: 0 });
        self.ask_lyrics();
    }

    /// Ends the drawing; what ffmpeg had to say if it failed.
    fn stop(&mut self) -> Option<String> {
        self.take.take().and_then(|take| take.encoder.finish().err())
    }

    fn draw(&mut self) -> Result<(), String> {
        let Some(take) = &mut self.take else { return Ok(()) };
        let begin = Instant::now();
        // Frames that are already late are skipped, not caught up on.
        let due = ((begin - take.started).as_secs_f64() / self.period.as_secs_f64()) as u32;
        take.late += due.saturating_sub(take.n);
        take.n = due.max(take.n) + 1;
        match take.encoder.buffer() {
            Ok(Some(mut buffer)) => {
                self.painter.paint(&self.show.frame(begin), false, &mut buffer)?;
                take.encoder.submit(buffer, begin);
                take.drawn.push(ms(begin.elapsed()));
            }
            // Until the first frame is back, ffmpeg is only starting.
            Ok(None) => take.busy += u32::from(take.encoded.lock().unwrap().first.is_some()),
            Err(_) => {
                let restarts = take.restarts + 1;
                let why = self.stop().unwrap_or("it ended by itself".into());
                let again = self.watched && restarts <= MAX_RESTARTS;
                log!("visualizer: ffmpeg stopped ({why}); {}", if again { "starting it again" } else { "no picture until someone watches again" });
                if again {
                    self.start(restarts);
                }
                return Ok(());
            }
        }
        if begin - take.reported >= REPORT {
            self.report(begin);
        }
        Ok(())
    }

    fn report(&mut self, now: Instant) {
        let (Some(take), Some((_, source))) = (&mut self.take, &self.share) else { return };
        let mut e = take.encoded.lock().unwrap();
        let fps = f64::from(e.accepted) / (now - take.reported).as_secs_f64();
        let mut text = format!(
            "visualizer ({}, {}): {fps:.1} fps, draw p50 {:.1} / p95 {:.1} / max {:.1} ms, encode p95 {:.1} ms, late {}, busy {}, refused {}",
            self.settings.encode.encoder,
            self.show.style().name(),
            percentile(&take.drawn, 0.5),
            percentile(&take.drawn, 0.95),
            percentile(&take.drawn, 1.0),
            percentile(&e.latency, 0.95),
            take.late,
            take.busy,
            e.refused,
        );
        if source.take_keyframe_request() {
            text += ", keyframe asked for";
        }
        if let Some(first) = e.first.filter(|&f| f >= take.reported) {
            text += &format!(", first frame after {:.0} ms", ms(first - take.started));
        }
        log!("{text}");
        // Kept: when the first frame came.
        (e.latency, e.accepted, e.refused) = (vec![], 0, 0);
        (take.reported, take.drawn, take.late, take.busy) = (now, vec![], 0, 0);
    }
}

/// Hands each encoded frame to LiveKit.
fn deliver(source: NativeVideoSource, settings: &encode::Settings, encoded: Arc<Mutex<Encoded>>) -> impl FnMut(Unit) + Send + 'static {
    let resolution = VideoResolution { width: settings.width as u32, height: settings.height as u32 };
    let clock = (Instant::now(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default());
    move |unit| {
        let accepted = source.capture_encoded_frame(&EncodedVideoFrame {
            codec: EncodedVideoCodec::H264,
            payload: &unit.data,
            timestamp_us: (clock.1 + (unit.drawn - clock.0)).as_micros() as i64,
            frame_type: if unit.key { EncodedFrameType::Key } else { EncodedFrameType::Delta },
            resolution: resolution.clone(),
            frame_metadata: None,
        });
        let mut e = encoded.lock().unwrap();
        e.latency.push(ms(unit.encoded - unit.handed));
        e.accepted += u32::from(accepted);
        e.refused += u32::from(!accepted);
        e.first.get_or_insert(unit.encoded);
    }
}

/// The encoder asked for if it works here, else libx264.
fn working_encoder(settings: &encode::Settings) -> Result<String, String> {
    let mut why = String::new();
    for encoder in [settings.encoder.as_str(), "libx264"] {
        if !why.is_empty() && encoder == settings.encoder {
            break;
        }
        match try_encoder(&encode::Settings { encoder: encoder.into(), ..settings.clone() }) {
            Ok(()) => {
                if !why.is_empty() {
                    log!("visualizer: using {encoder} instead");
                }
                return Ok(encoder.into());
            }
            Err(e) => {
                log!("visualizer: {encoder} doesn't work here: {e}");
                why = e;
            }
        }
    }
    Err(format!("no working encoder: {why}"))
}

/// Encodes a few frames.
fn try_encoder(settings: &encode::Settings) -> Result<(), String> {
    let units = Arc::new(Mutex::new(0));
    let count = Arc::clone(&units);
    let encoder = Encoder::start(settings, move |_| *count.lock().unwrap() += 1)?;
    let start = Instant::now();
    let mut sent = 0;
    while sent < 5 && start.elapsed() < Duration::from_secs(10) {
        match encoder.buffer() {
            Ok(Some(buffer)) => {
                encoder.submit(buffer, Instant::now());
                sent += 1;
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(5)),
            Err(_) => break,
        }
    }
    encoder.finish()?;
    if *units.lock().unwrap() == 0 { Err("it returned no frames".into()) } else { Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fakes::{fake_ffmpeg, track, until};
    use std::sync::atomic::{AtomicU32, Ordering};

    /// An ffmpeg where only libx264 works.
    const ONLY_X264: &str = r#"case "$*" in *libx264*) cat >/dev/null; printf 'unit K 3\n' >&2; printf abc;; *) echo 'no such device' >&2; exit 1;; esac"#;

    #[test]
    fn falls_back_to_libx264() {
        let (path, _keep) = fake_ffmpeg(ONLY_X264);
        let settings = |encoder: &str| encode::Settings { ffmpeg: path.clone(), ..encode::Settings::new(encoder, 16, 16, 30) };
        assert_eq!(working_encoder(&settings("h264_rkmpp")), Ok("libx264".into()));
        assert_eq!(working_encoder(&settings("libx264")), Ok("libx264".into()));
        let (path, _keep) = fake_ffmpeg("echo 'nothing works' >&2; exit 1");
        let settings = encode::Settings { ffmpeg: path, ..encode::Settings::new("h264_nvenc", 16, 16, 30) };
        assert!(working_encoder(&settings).unwrap_err().contains("nothing works"));
    }

    #[test]
    fn an_encoder_that_returns_nothing_doesnt_work() {
        let (path, _keep) = fake_ffmpeg("cat >/dev/null");
        let settings = encode::Settings { ffmpeg: path, ..encode::Settings::new("libx264", 16, 16, 30) };
        assert!(try_encoder(&settings).unwrap_err().contains("no frames"));
    }

    #[tokio::test]
    async fn lyrics_are_asked_for_once_and_failures_are_not_remembered() {
        let calls = Arc::new(AtomicU32::new(0));
        let count = Arc::clone(&calls);
        let lookup: Lookup = Arc::new(move |_| {
            let first = count.fetch_add(1, Ordering::SeqCst) == 0;
            Box::pin(async move { if first { Err("down".into()) } else { Ok(Some(Lyrics::default())) } })
        });
        let (answers, inbox) = channel();
        let mut library = Library { lookup, runtime: tokio::runtime::Handle::current(), answers, asked: None, known: Arc::default() };
        let mut found = vec![];
        for (n, asked) in [1, 2, 2].into_iter().enumerate() {
            // The same song, played again.
            let song = Arc::new(track("one", 1000));
            library.ask(&song);
            library.ask(&song);
            let mut answer = None;
            for _ in 0..500 {
                answer = inbox.try_recv().ok();
                if answer.is_some() {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(2)).await;
            }
            let Some(Order::Lyrics(of, lyrics)) = answer else { panic!("no answer to {n}") };
            assert!(Arc::ptr_eq(&of, &song));
            found.push(lyrics.is_some());
            until(|| calls.load(Ordering::SeqCst) == asked, "the lookups").await;
        }
        assert_eq!(found, [false, true, true]);
    }
}
