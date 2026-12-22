//! `check`: sends the test scene and a tone through a real LiveKit server the
//! way the bot will, and measures what arrives. Two processes, so that the
//! listener's decoder doesn't count as the bot's work:
//!   check publish   joins, publishes for CHECK_SECONDS, reports what it sent
//!   check listen    joins, waits for both tracks, reports PASS or FAIL
//! Environment: LIVEKIT_URL, LIVEKIT_TOKEN (scripts/livekit-token.py);
//! VISUALIZER_ENCODER, VISUALIZER_SIZE, VISUALIZER_FPS, CHECK_SECONDS (20);
//! CHECK_PNG: where `listen` saves a frame (`-` for stdout).

use crate::bench::{ms, percentile, summary, write_png};
use crate::visual::demo::Demo;
use crate::visual::scene::Style;
use crate::visual::{Painter, encode, nv12};
use futures_util::StreamExt;
use livekit::options::{VideoCodec, VideoEncoding};
use livekit::prelude::*;
use livekit::webrtc::audio_frame::AudioFrame;
use livekit::webrtc::audio_source::{AudioSourceOptions, native::NativeAudioSource};
use livekit::webrtc::audio_stream::native::NativeAudioStream;
use livekit::webrtc::rtp_sender::VideoEncoderBackend;
use livekit::webrtc::video_frame::{EncodedFrameType, EncodedVideoCodec, EncodedVideoFrame, I420Buffer, VideoBuffer};
use livekit::webrtc::video_source::{RtcVideoSource, VideoResolution, native::NativeVideoSource};
use livekit::webrtc::video_stream::native::NativeVideoStream;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const RATE: u32 = 48_000;
const CHANNELS: u32 = 2;
/// 20 ms, what the player writes.
const SAMPLES: u32 = RATE / 50;
const TONE_HZ: f32 = 440.0;

struct Settings {
    url: String,
    token: String,
    width: usize,
    height: usize,
    fps: u32,
    encoder: String,
    seconds: u64,
}

impl Settings {
    fn from_env() -> Result<Settings, String> {
        let var = |name: &str| std::env::var(name).ok().filter(|v| !v.is_empty());
        let need = |name: &str| var(name).ok_or(format!("{name} is not set"));
        let number = |name: &str, default: u64| var(name).map_or(Ok(default), |v| v.parse().map_err(|_| format!("{name} is not a number")));
        let size = var("VISUALIZER_SIZE").unwrap_or("1920x1080".into());
        let (width, height) = size.split_once('x').and_then(|(w, h)| Some((w.parse().ok()?, h.parse().ok()?))).ok_or("VISUALIZER_SIZE is WIDTHxHEIGHT")?;
        Ok(Settings {
            url: need("LIVEKIT_URL")?,
            token: need("LIVEKIT_TOKEN")?,
            width,
            height,
            fps: number("VISUALIZER_FPS", 30)?.clamp(1, 60) as u32,
            encoder: var("VISUALIZER_ENCODER").unwrap_or("libx264".into()),
            seconds: number("CHECK_SECONDS", 20)?.max(1),
        })
    }
}

pub fn run(args: &[String]) -> Result<(), String> {
    let settings = Settings::from_env()?;
    // Two threads, as in the bot: audio and network never wait for drawing.
    let runtime = tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().map_err(|e| e.to_string())?;
    match args.first().map(String::as_str) {
        Some("publish") => runtime.block_on(publish(settings)),
        Some("listen") => runtime.block_on(listen(settings)),
        _ => Err("check publish, or check listen".into()),
    }
}

async fn join(s: &Settings, subscribe: bool) -> Result<(Room, tokio::sync::mpsc::UnboundedReceiver<RoomEvent>), String> {
    let mut options = RoomOptions::default();
    options.auto_subscribe = subscribe;
    options.dynacast = false;
    Room::connect(&s.url, &s.token, options).await.map_err(|e| format!("joining {}: {e}", s.url))
}

#[derive(Default)]
struct Sent {
    accepted: AtomicU32,
    refused: AtomicU32,
    dropped: AtomicU32,
}

async fn publish(s: Settings) -> Result<(), String> {
    let (room, _events) = join(&s, false).await?;
    let audio = NativeAudioSource::new(AudioSourceOptions::default(), RATE, CHANNELS, 200);
    let track = LocalAudioTrack::create_audio_track("music", RtcAudioSource::Native(audio.clone()));
    let options = TrackPublishOptions { source: TrackSource::Microphone, ..Default::default() };
    room.local_participant().publish_track(LocalTrack::Audio(track), options).await.map_err(|e| format!("publishing audio: {e}"))?;

    let video = NativeVideoSource::new_encoded(VideoResolution { width: s.width as u32, height: s.height as u32 });
    let track = LocalVideoTrack::create_video_track("visualizer", RtcVideoSource::Native(video.clone()));
    let options = TrackPublishOptions {
        source: TrackSource::Screenshare,
        video_codec: VideoCodec::H264,
        // Without this LiveKit starts an encoder of its own, which never sees
        // a raw frame, and sends nothing.
        video_encoder: VideoEncoderBackend::PreEncoded,
        simulcast: false,
        video_encoding: Some(VideoEncoding { max_bitrate: 8_000_000, max_framerate: f64::from(s.fps) }),
        ..Default::default()
    };
    room.local_participant().publish_track(LocalTrack::Video(track), options).await.map_err(|e| format!("publishing video: {e}"))?;
    eprintln!("publishing for {} s: {}x{} at {} fps with {}, and a tone", s.seconds, s.width, s.height, s.fps, s.encoder);

    let sent = Arc::new(Sent::default());
    let stop = Arc::new(AtomicBool::new(false));
    let seconds = s.seconds;
    let drawing = {
        let (sent, stop) = (Arc::clone(&sent), Arc::clone(&stop));
        std::thread::spawn(move || draw(&s, video, &sent, &stop))
    };
    let start = Instant::now();
    let mut phase = 0.0f32;
    let mut slowest = Duration::ZERO;
    // The source blocks while its 200 ms are full: that paces the loop.
    while start.elapsed() < Duration::from_secs(seconds) && !drawing.is_finished() {
        let mut frame = AudioFrame::new(RATE, CHANNELS, SAMPLES);
        for pair in frame.data.to_mut().as_chunks_mut::<{ CHANNELS as usize }>().0 {
            pair.fill((phase.sin() * 6000.0) as i16);
            phase = (phase + std::f32::consts::TAU * TONE_HZ / RATE as f32) % std::f32::consts::TAU;
        }
        let begin = Instant::now();
        audio.capture_frame(&frame).await.map_err(|e| format!("audio: {e}"))?;
        slowest = slowest.max(begin.elapsed());
    }
    stop.store(true, Ordering::Relaxed);
    let drawn = tokio::task::spawn_blocking(move || drawing.join()).await.map_err(|e| e.to_string())?;
    let work = drawn.map_err(|_| "the drawing thread crashed")??;
    room.close().await.map_err(|e| e.to_string())?;
    let count = |n: &AtomicU32| n.load(Ordering::Relaxed);
    eprintln!("sent: {} frames, {} refused by LiveKit, {} dropped before ffmpeg", count(&sent.accepted), count(&sent.refused), count(&sent.dropped));
    eprintln!("drawn and read back: {}", summary(&work));
    eprintln!("slowest audio write: {:.0} ms", ms(slowest));
    Ok(())
}

/// The bot's drawing thread in small: paint, hand to ffmpeg, pass what comes
/// back to LiveKit. Returns the time spent on each frame, ms.
fn draw(s: &Settings, video: NativeVideoSource, sent: &Arc<Sent>, stop: &AtomicBool) -> Result<Vec<f64>, String> {
    let mut painter = Painter::new(s.width, s.height)?;
    eprintln!("renderer: {}", painter.describe());
    let resolution = VideoResolution { width: s.width as u32, height: s.height as u32 };
    let counts = Arc::clone(sent);
    let clock = (Instant::now(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default());
    let encoder = encode::Encoder::start(&encode::Settings::new(&s.encoder, s.width, s.height, s.fps), move |unit| {
        let accepted = video.capture_encoded_frame(&EncodedVideoFrame {
            codec: EncodedVideoCodec::H264,
            payload: &unit.data,
            timestamp_us: (clock.1 + (unit.drawn - clock.0)).as_micros() as i64,
            frame_type: if unit.key { EncodedFrameType::Key } else { EncodedFrameType::Delta },
            resolution: resolution.clone(),
            frame_metadata: None,
        });
        if accepted { &counts.accepted } else { &counts.refused }.fetch_add(1, Ordering::Relaxed);
    })?;
    let period = Duration::from_secs_f64(1.0 / f64::from(s.fps));
    let start = Instant::now();
    let mut demo = Demo::new(Style::Stage, 0.7);
    let mut work = vec![];
    let mut n = 0u32;
    let ran = loop {
        if stop.load(Ordering::Relaxed) {
            break Ok(());
        }
        // Frames that are already late are skipped, not caught up on.
        n = n.max((start.elapsed().as_secs_f64() / period.as_secs_f64()) as u32);
        let due = start + period * n;
        n += 1;
        std::thread::sleep(due.saturating_duration_since(Instant::now()));
        match encoder.buffer() {
            Ok(Some(mut buffer)) => {
                let begin = Instant::now();
                if let Err(e) = painter.paint(&demo.frame((begin - start).as_secs_f32()), false, &mut buffer) {
                    break Err(e);
                }
                encoder.submit(buffer, begin);
                work.push(ms(begin.elapsed()));
            }
            Ok(None) => {
                sent.dropped.fetch_add(1, Ordering::Relaxed);
            }
            Err(_) => break Ok(()),
        }
    };
    // ffmpeg's own error, if it stopped, explains more than ours.
    encoder.finish()?;
    ran.map(|()| work)
}

/// What arrived of the video.
#[derive(Default)]
struct Seen {
    at: Vec<Instant>,
    size: (u32, u32),
    /// A frame from a few seconds in, to look at after measuring: converting
    /// it here would hold up the frames behind it.
    sample: Option<I420Buffer>,
}

async fn listen(s: Settings) -> Result<(), String> {
    let (room, mut events) = join(&s, true).await?;
    let start = Instant::now();
    let wait = Duration::from_secs(60);
    let (mut audio, mut video) = (None, None);
    eprintln!("waiting up to {} s for the tracks", wait.as_secs());
    while audio.is_none() || video.is_none() {
        let left = wait.saturating_sub(start.elapsed());
        let event = tokio::time::timeout(left, events.recv()).await.map_err(|_| "no video and audio tracks arrived; is `check publish` running in this room?")?;
        if let RoomEvent::TrackSubscribed { track, publication, .. } = event.ok_or("the room closed")? {
            match track {
                RemoteTrack::Audio(t) => audio = Some(NativeAudioStream::new(t.rtc_track(), RATE as i32, CHANNELS as i32)),
                RemoteTrack::Video(t) => {
                    eprintln!("video track: {}", publication.mime_type());
                    video = Some(NativeVideoStream::new(t.rtc_track()));
                }
            }
        }
    }
    let (Some(mut audio), Some(mut video)) = (audio, video) else { return Err("a track is missing".into()) };

    // The first second is LiveKit finding its bandwidth: not counted. Stop a
    // little early, while the publisher still sends.
    let subscribed = Instant::now();
    let end = tokio::time::sleep(Duration::from_secs(s.seconds.saturating_sub(5).max(3)));
    tokio::pin!(end);
    let mut seen = Seen::default();
    let (mut loud, mut chunks) = (0u32, 0u32);
    loop {
        tokio::select! {
            () = &mut end => break,
            Some(frame) = video.next() => {
                seen.at.push(Instant::now());
                seen.size = (frame.buffer.width(), frame.buffer.height());
                if seen.sample.is_none() && subscribed.elapsed() > Duration::from_secs(3) {
                    seen.sample = Some(frame.buffer.to_i420());
                }
            }
            Some(chunk) = audio.next() => if subscribed.elapsed() > Duration::from_secs(1) {
                chunks += 1;
                let energy = chunk.data.iter().map(|&v| f64::from(v).powi(2)).sum::<f64>() / chunk.data.len().max(1) as f64;
                loud += u32::from(energy.sqrt() > 1000.0);
            },
        }
    }
    room.close().await.map_err(|e| e.to_string())?;

    let first = seen.at.first().ok_or("no video frame arrived")?;
    eprintln!("first picture: {:.0} ms after subscribing, {}x{}", ms(*first - subscribed), seen.size.0, seen.size.1);
    let counted: Vec<Instant> = seen.at.iter().copied().filter(|t| *t - *first >= Duration::from_secs(1)).collect();
    let gaps: Vec<f64> = counted.windows(2).map(|w| ms(w[1] - w[0])).collect();
    let fps = gaps.len() as f64 / (gaps.iter().sum::<f64>() / 1000.0).max(f64::MIN_POSITIVE);
    eprintln!("video: {} frames, {fps:.1} fps, gaps {}", counted.len(), summary(&gaps));
    let heard = f64::from(loud) / f64::from(chunks.max(1)) * 100.0;
    eprintln!("sound: {heard:.1} % of {chunks} chunks carry the tone");
    let (dark, bright) = save(&seen.sample.ok_or("the video stopped before a picture was saved")?)?;
    eprintln!("picture: luma {dark} to {bright}");

    let period = 1000.0 / f64::from(s.fps);
    let pass = fps >= f64::from(s.fps) * 0.97
        && percentile(&gaps, 0.95) <= period * 1.6
        && heard >= 99.0
        && (seen.size.0 as usize, seen.size.1 as usize) == (s.width, s.height)
        && bright.saturating_sub(dark) > 60;
    eprintln!("{} (goal: {} fps, gaps p95 at most {:.0} ms, 99 % sound, a picture of {}x{})", if pass { "PASS" } else { "FAIL" }, s.fps, period * 1.6, s.width, s.height);
    if pass { Ok(()) } else { Err("the check failed".into()) }
}

/// Saves the picture to CHECK_PNG, if set; returns its darkest and brightest luma.
pub fn save(frame: &I420Buffer) -> Result<(u8, u8), String> {
    let (w, h) = (frame.width() as usize & !1, frame.height() as usize & !1);
    let ((sy, su, sv), (y, u, v)) = (frame.strides(), frame.data());
    let mut nv12 = Vec::with_capacity(nv12::bytes(w, h));
    for row in y.chunks(sy as usize).take(h) {
        nv12.extend_from_slice(&row[..w]);
    }
    for (u, v) in u.chunks(su as usize).zip(v.chunks(sv as usize)).take(h / 2) {
        nv12.extend(u[..w / 2].iter().zip(&v[..w / 2]).flat_map(|(u, v)| [*u, *v]));
    }
    if let Ok(path) = std::env::var("CHECK_PNG") {
        write_png(&path, &nv12::to_rgb(&nv12, w, h), w, h)?;
    }
    let luma = &nv12[..w * h];
    Ok((luma.iter().copied().min().unwrap_or(0), luma.iter().copied().max().unwrap_or(0)))
}
