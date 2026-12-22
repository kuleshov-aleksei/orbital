//! `music-check` (scripts/music-check.sh): the bot's own player, NodeLink
//! client and voice connection, against a real NodeLink and LiveKit, and a
//! listener that measures the sound it receives. It covers what the unit tests
//! can't: pacing, pause, skip, leave. Orbital is faked, so no backend is needed.
//! It plays real songs from YouTube: a manual check, never a unit test.
//! Environment: NODELINK_URL, NODELINK_PASSWORD, LIVEKIT_URL, LIVEKIT_TOKEN
//! (the bot's), LISTENER_TOKEN, MUSIC_CHECK_QUERY.
//!
//! `visual-check` watches the screen share instead: nothing before someone
//! watches, the first picture soon after, the frame rate, and the end. It takes
//! the bot's VISUALIZER_* settings, and saves a picture to CHECK_PNG.

use crate::log::log;
use crate::bench::summary;
use crate::check::save;
use crate::nodelink::{CHANNELS, Loaded, NodeLink, SAMPLE_RATE, Source, Track};
use crate::orbital::{Error, VoiceApi, VoiceConnection};
use crate::player::{Player, PlayerEvent, PlayerOptions, QueueItem};
use crate::setting;
use crate::voice::{LiveKitVoice, Voice};
use futures_util::StreamExt;
use livekit::prelude::*;
use livekit::webrtc::audio_stream::native::NativeAudioStream;
use livekit::webrtc::video_stream::native::NativeVideoStream;
use serde_json::json;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::time::{Instant, sleep, timeout, timeout_at};

/// Quieter than this (RMS of 16-bit samples) counts as silence.
const SILENCE: f64 = 30.0;

/// Orbital, as far as the voice connection sees it.
struct Tokens {
    url: String,
    token: String,
}

impl VoiceApi for Tokens {
    async fn join_voice(&self, _: &str) -> Result<VoiceConnection, Error> {
        Ok(VoiceConnection { url: self.url.clone(), token: self.token.clone() })
    }
    async fn leave_voice(&self, _: &str) -> Result<(), Error> {
        Ok(())
    }
}

/// Samples heard since the last look: all, and those with sound in them.
#[derive(Default)]
struct Heard {
    all: AtomicU64,
    loud: AtomicU64,
}

impl Heard {
    /// Waits for sound; false when none comes.
    async fn sound(&self) -> bool {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(20) {
            if self.loud.load(Ordering::Relaxed) > 0 {
                log!("sound after {:.1} s", start.elapsed().as_secs_f64());
                return true;
            }
            sleep(Duration::from_millis(50)).await;
        }
        false
    }

    /// Seconds of audio and of sound; starts over.
    fn take(&self, what: &str) -> (f64, f64) {
        let seconds = |n: &AtomicU64| n.swap(0, Ordering::Relaxed) as f64 / f64::from(SAMPLE_RATE);
        let (all, loud) = (seconds(&self.all), seconds(&self.loud));
        log!("{what}: {all:.1} s of audio, {loud:.1} s with sound");
        (all, loud)
    }
}

async fn listen(mut events: UnboundedReceiver<RoomEvent>, heard: Arc<Heard>) {
    while let Some(event) = events.recv().await {
        let RoomEvent::TrackSubscribed { track: RemoteTrack::Audio(track), .. } = event else { continue };
        let heard = Arc::clone(&heard);
        tokio::spawn(async move {
            let mut stream = NativeAudioStream::new(track.rtc_track(), SAMPLE_RATE as i32, CHANNELS as i32);
            while let Some(frame) = stream.next().await {
                let energy: f64 = frame.data.iter().map(|&v| f64::from(v).powi(2)).sum();
                let samples = u64::from(frame.samples_per_channel);
                heard.all.fetch_add(samples, Ordering::Relaxed);
                if (energy / frame.data.len().max(1) as f64).sqrt() > SILENCE {
                    heard.loud.fetch_add(samples, Ordering::Relaxed);
                }
            }
        });
    }
}

/// The bot, ready to join, with two songs to play.
struct Setup {
    listener: Room,
    events: UnboundedReceiver<RoomEvent>,
    player: Player,
    voice: Arc<LiveKitVoice<Tokens>>,
    songs: Vec<Track>,
    failed: Arc<Mutex<Vec<String>>>,
}

async fn setup(visual: bool) -> Result<Setup, String> {
    let need = |name: &str| setting(name).ok_or(format!("{name} is not set"));
    let url = need("LIVEKIT_URL")?;
    let nodelink = Arc::new(NodeLink::new(&need("NODELINK_URL")?, need("NODELINK_PASSWORD")?)?);
    let query = setting("MUSIC_CHECK_QUERY").unwrap_or("lofi hip hop beat".into());
    let visualizer = if visual { crate::visualizer(&nodelink) } else { None };

    let (listener, events) = Room::connect(&url, &need("LISTENER_TOKEN")?, RoomOptions::default()).await.map_err(|e| format!("the listener: {e}"))?;
    let (tx, mut reports) = tokio::sync::mpsc::unbounded_channel();
    let player = Player::new(Arc::clone(&nodelink), tx, PlayerOptions::default());
    let voice = LiveKitVoice::new(Arc::new(Tokens { url, token: need("LIVEKIT_TOKEN")? }), player.clone(), visualizer);
    let failed = Arc::new(Mutex::new(vec![]));
    let list = Arc::clone(&failed);
    tokio::spawn(async move {
        while let Some(event) = reports.recv().await {
            if let PlayerEvent::Failed(item) = event {
                list.lock().unwrap().push(item.track.info.title.clone());
            }
        }
    });

    let Loaded::Tracks { tracks: mut songs, .. } = nodelink.load(&format!("ytsearch:{query}")).await? else {
        return Err("the search found nothing; try MUSIC_CHECK_QUERY".into());
    };
    songs.retain(|t| !t.info.is_stream && t.info.length > 60_000);
    songs.truncate(2);
    if songs.len() < 2 {
        return Err("the search found fewer than two songs over a minute; try MUSIC_CHECK_QUERY".into());
    }
    log!("songs: {} | {}", songs[0].info.title, songs[1].info.title);
    Ok(Setup { listener, events, player, voice, songs, failed })
}

fn item(track: Track) -> QueueItem {
    QueueItem { track: Arc::new(track), requested_by: "music-check".into(), room: String::new() }
}

/// Counts what failed.
#[derive(Default)]
struct Checks(u32);

impl Checks {
    fn check(&mut self, what: &str, ok: bool) {
        log!("{} {what}", if ok { "ok  " } else { "FAIL" });
        self.0 += u32::from(!ok);
    }

    fn end(self) -> Result<(), String> {
        log!("RESULT: {}", if self.0 == 0 { "PASS" } else { "FAIL" });
        if self.0 == 0 { Ok(()) } else { Err(format!("{} checks failed", self.0)) }
    }
}

pub async fn run() -> Result<(), String> {
    let Setup { listener: _listener, events, player, voice, songs, failed } = setup(false).await?;
    let heard = Arc::new(Heard::default());
    tokio::spawn(listen(events, Arc::clone(&heard)));
    let mut checks = Checks::default();
    let mut check = |what: &str, ok: bool| checks.check(what, ok);
    let playing = || player.now_playing().map(|(item, _)| item.track.encoded.clone());

    voice.join("music-check").await.map_err(|e| e.to_string())?;
    player.enqueue(songs.into_iter().map(item).collect());
    // Opening a song takes NodeLink a while, and isn't pacing.
    check("the first song starts (within 20 s)", heard.sound().await);
    heard.take("start");

    sleep(Duration::from_secs(10)).await;
    let (all, loud) = heard.take("10 s playing");
    check("plays at real-time pace (9 to 11 s per 10 s)", (9.0..11.0).contains(&all));
    check("it isn't silent (over 4 s with sound: songs may open quietly)", loud > 4.0);
    let at = player.now_playing().map_or(0, |(_, at)| at);
    check("the position follows (9 to 14 s)", (9_000..14_000).contains(&at));

    player.pause();
    sleep(Duration::from_secs(4)).await;
    check("pause goes quiet (under 1 s with sound)", heard.take("4 s paused").1 < 1.0);

    player.resume();
    sleep(Duration::from_secs(5)).await;
    let (all, loud) = heard.take("5 s after resume");
    check("resume plays again", all > 4.0 && loud > 3.0);

    let before = playing();
    player.skip();
    // What was on its way when it was skipped.
    sleep(Duration::from_millis(500)).await;
    heard.take("0.5 s after skip");
    check("skip moves to the next song (heard within 20 s)", heard.sound().await && playing().is_some() && playing() != before);

    heard.take("before leaving");
    voice.leave().await;
    sleep(Duration::from_millis(1500)).await;
    check("leaving stops the sound", heard.take("1.5 s after leaving, a song still on").0 < 0.6);
    player.stop();
    sleep(Duration::from_millis(300)).await;
    let failed = failed.lock().unwrap().clone();
    check(&format!("stop after leaving ends cleanly, no song failed {failed:?}"), !player.is_active() && failed.is_empty());

    checks.end()
}

pub async fn run_visual() -> Result<(), String> {
    let Setup { listener, mut events, player, voice, mut songs, failed } = setup(true).await?;
    let mut checks = Checks::default();
    voice.join("visual-check").await.map_err(|e| e.to_string())?;
    player.enqueue(vec![item(songs.remove(0)), item(songs.remove(0))]);

    let share = timeout(Duration::from_secs(40), async {
        while let Some(event) = events.recv().await {
            if let RoomEvent::TrackSubscribed { track: RemoteTrack::Video(track), publication, participant } = event {
                return Some((track, publication, participant.identity().to_string()));
            }
        }
        None
    });
    let (track, publication, sharer) = share.await.ok().flatten().ok_or("no screen share within 40 s")?;
    checks.check(&format!("the share is H.264 ({})", publication.mime_type()), publication.mime_type() == "video/H264");
    let mut video = NativeVideoStream::new(track.rtc_track());
    let mut frames = async |length: u64| {
        let (mut at, mut last) = (vec![], None);
        let end = Instant::now() + Duration::from_millis(length);
        while let Ok(Some(frame)) = timeout_at(end, video.next()).await {
            at.push(Instant::now());
            last = Some(frame);
        }
        (at, last)
    };
    let tell = async |action: &str| {
        let message = json!({ "type": "screen_viewer", "action": action, "sharerId": sharer, "trackSid": publication.sid().to_string() });
        let packet = DataPacket { payload: message.to_string().into_bytes(), reliable: true, ..Default::default() };
        listener.local_participant().publish_data(packet).await.map_err(|e| e.to_string())
    };

    checks.check("nothing is drawn before someone watches", frames(3000).await.0.is_empty());
    // As a viewer joins mid-song.
    let asked = Instant::now();
    tell("join").await?;
    let (first, _) = frames(3000).await;
    let after = first.first().map_or(f64::INFINITY, |f| (*f - asked).as_secs_f64() * 1000.0);
    checks.check(&format!("the first picture comes within 1.5 s ({after:.0} ms)"), after < 1500.0);
    let (at, last) = frames(12_000).await;
    let fps = at.len() as f64 / 12.0;
    let gaps: Vec<f64> = at.windows(2).map(|w| (w[1] - w[0]).as_secs_f64() * 1000.0).collect();
    let wanted = setting("VISUALIZER_FPS").and_then(|v| v.parse().ok()).unwrap_or(30.0);
    checks.check(&format!("{wanted} fps ({fps:.1}), gaps {}", summary(&gaps)), fps > wanted * 0.95);
    let (dark, bright) = save(&last.ok_or("no picture to save")?.buffer.to_i420())?;
    checks.check(&format!("the picture isn't blank (luma {dark} to {bright})"), bright.saturating_sub(dark) > 60);

    player.skip();
    let (at, _) = frames(6000).await;
    checks.check(&format!("it goes on over a skip ({} frames in 6 s)", at.len()), at.len() as f64 > wanted * 6.0 * 0.9);
    tell("leave").await?;
    let _ = frames(6500).await;
    checks.check("it stops after the viewer left", frames(2000).await.0.is_empty());
    let failed = failed.lock().unwrap().clone();
    checks.check(&format!("no song failed {failed:?}"), failed.is_empty() && player.is_active());
    player.stop();
    voice.leave().await;
    checks.end()
}
