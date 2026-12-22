//! Official Orbital music bot. Settings come from the environment (README.md).
//!
//! A missing setting or a fatal gateway close parks the bot until it is
//! stopped (official-bots/README.md rule 6): exiting would make Docker restart
//! it in a loop.

mod bench;
mod check;
#[cfg(test)]
mod fakes;
mod log;
mod lyrics;
mod music;
mod music_check;
mod nodelink;
mod orbital;
mod player;
mod visual;
mod voice;

use log::log;
use music::{MusicBot, MusicOptions};
use nodelink::NodeLink;
use orbital::{Event, Orbital};
use player::{Player, PlayerOptions};
use std::sync::Arc;
use std::time::Duration;
use tokio::signal::unix::{SignalKind, signal};
use tokio::time::timeout;
use visual::encode;
use visual::scene::Style;
use visual::visualizer::{self, Lookup, Visualizer};
use voice::{LiveKitVoice, Voice};

const USAGE: &str = "usage: orbital-bot-music                          run the bot
       orbital-bot-music bench [OPTIONS]          how fast this machine draws and encodes
       orbital-bot-music check publish|listen     send test video and sound through LiveKit, or measure it
       orbital-bot-music music-check              play real songs through NodeLink and LiveKit, and measure them
       orbital-bot-music visual-check             the same, watching the screen share";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.split_first() {
        None => runtime().and_then(|r| r.block_on(run())),
        Some((command, rest)) if command == "bench" => bench::run(rest),
        Some((command, rest)) if command == "check" => check::run(rest),
        Some((command, [])) if command == "music-check" => runtime().and_then(|r| r.block_on(music_check::run())),
        Some((command, [])) if command == "visual-check" => runtime().and_then(|r| r.block_on(music_check::run_visual())),
        _ => Err(USAGE.into()),
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}

/// Two threads for sound and network; drawing gets its own.
fn runtime() -> Result<tokio::runtime::Runtime, String> {
    tokio::runtime::Builder::new_multi_thread().worker_threads(2).enable_all().build().map_err(|e| e.to_string())
}

/// A setting; an empty one counts as missing.
fn setting(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

async fn run() -> Result<(), String> {
    let handler = |kind| signal(kind).map_err(|e| format!("signals: {e}"));
    let (mut terminate, mut interrupt) = (handler(SignalKind::terminate())?, handler(SignalKind::interrupt())?);
    let stopped = async {
        tokio::select! {
            _ = terminate.recv() => {}
            _ = interrupt.recv() => {}
        }
    };
    tokio::pin!(stopped);

    let bot = match start() {
        Ok(bot) => bot,
        Err(reason) => {
            log!("{reason}; idling until stopped");
            stopped.await;
            return Ok(());
        }
    };
    tokio::select! {
        // Ends only when the gateway closed for good: stay, without music.
        _ = bot.orbital.run(|event| bot.handle(event)) => stopped.as_mut().await,
        () = &mut stopped => {}
    }
    log!("shutting down");
    bot.player.stop();
    let _ = timeout(Duration::from_secs(5), bot.voice.leave()).await;
    Ok(())
}

struct Bot {
    orbital: Arc<Orbital>,
    player: Player,
    voice: Arc<LiveKitVoice<Orbital>>,
    music: Arc<MusicBot<Orbital, Arc<LiveKitVoice<Orbital>>, NodeLink>>,
}

/// Puts the bot together; an error is a setting that is missing or wrong.
fn start() -> Result<Bot, String> {
    let need = |name: &str| setting(name).ok_or(format!("{name} is not set"));
    let version = setting("VERSION").unwrap_or("dev".into());
    let url = setting("ORBITAL_URL").unwrap_or("http://backend:8080".into());
    let orbital = Arc::new(Orbital::new(&url, need("ORBITAL_BOT_TOKEN")?, &["interactions", "voice_states"], version.clone())?);
    let url = setting("NODELINK_URL").unwrap_or("http://nodelink:3000".into());
    let nodelink = Arc::new(NodeLink::new(&url, need("NODELINK_PASSWORD")?)?);

    let (events, reports) = tokio::sync::mpsc::unbounded_channel();
    let player = Player::new(Arc::clone(&nodelink), events, PlayerOptions::default());
    let visualizer = visualizer(&nodelink);
    let voice = LiveKitVoice::new(Arc::clone(&orbital), player.clone(), visualizer);
    let music = MusicBot::new(Arc::clone(&orbital), Arc::new(Arc::clone(&voice)), nodelink, player.clone(), MusicOptions::default());
    tokio::spawn(Arc::clone(&music).follow_player(reports));
    log!("music bot {version} starting");
    Ok(Bot { orbital, player, voice, music })
}

/// The visualizer, when VISUALIZER=1. Wrong values fall back to the defaults.
fn visualizer(nodelink: &Arc<NodeLink>) -> Option<Arc<Visualizer>> {
    if setting("VISUALIZER").as_deref() != Some("1") {
        return None;
    }
    let settings = visual_settings(&setting);
    let nodelink = Arc::clone(nodelink);
    let lookup: Lookup = Arc::new(move |track| {
        let nodelink = Arc::clone(&nodelink);
        Box::pin(async move { nodelink.lyrics(&track).await })
    });
    let lookup = (setting("VISUALIZER_LYRICS").as_deref() != Some("0")).then_some(lookup);
    Some(Arc::new(Visualizer::start(settings, lookup)))
}

fn visual_settings(setting: &impl Fn(&str) -> Option<String>) -> visualizer::Settings {
    let number = |name: &str, default: f64, low: f64, high: f64| setting(name).and_then(|v| v.parse().ok()).unwrap_or(default).clamp(low, high);
    let size = setting("VISUALIZER_SIZE").unwrap_or_default();
    let size = size.split_once('x').and_then(|(w, h)| Some((w.parse::<usize>().ok()?, h.parse::<usize>().ok()?)));
    let (width, height) = size.filter(|(w, h)| (160..=3840).contains(w) && (90..=2160).contains(h)).unwrap_or((1920, 1080));
    let encoder = setting("VISUALIZER_ENCODER").unwrap_or("libx264".into());
    let known = encode::ENCODERS.contains(&encoder.as_str());
    if !known {
        log!("VISUALIZER_ENCODER={encoder} is not one of {}; using libx264", encode::ENCODERS.join(", "));
    }
    let style = setting("VISUALIZER_STYLE");
    let pinned = style.as_deref().and_then(Style::named);
    if let (Some(style), None) = (style, pinned) {
        log!("VISUALIZER_STYLE={style} is not silk, stage or vinyl; using a random one per song");
    }
    let fps = number("VISUALIZER_FPS", 30.0, 10.0, 60.0) as u32;
    // Sizes the NV12 packing and 4:2:0 allow.
    let mut e = encode::Settings::new(if known { &encoder } else { "libx264" }, width & !3, height & !1, fps);
    e.bitrate = number("VISUALIZER_BITRATE", 8e6, 5e5, 2e7) as u32;
    e.gop = (number("VISUALIZER_GOP_S", 1.0, 0.5, 10.0) * f64::from(fps)).round() as u32;
    let software = setting("VISUALIZER_SOFTWARE_GL").as_deref() == Some("1");
    visualizer::Settings { encode: e, style: pinned, software, delay_ms: voice::QUEUE_MS }
}

impl Bot {
    /// Each event is handled in a task of its own: a slow lookup holds up nothing.
    fn handle(&self, event: Event) {
        let music = Arc::clone(&self.music);
        match event {
            Event::Ready(ready) => {
                let orbital = Arc::clone(&self.orbital);
                tokio::spawn(async move { orbital.register_commands(music::commands()).await });
                tokio::spawn(async move { music.on_ready(ready).await });
            }
            Event::Closed => drop(tokio::spawn(async move { music.on_gateway_closed().await })),
            Event::Interaction(i) => drop(tokio::spawn(async move { music.on_interaction(i).await })),
            Event::VoiceState(u) => drop(tokio::spawn(async move { music.on_voice_state(u).await })),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(vars: &[(&str, &str)]) -> visualizer::Settings {
        visual_settings(&|name: &str| vars.iter().find(|(n, _)| *n == name).map(|(_, v)| v.to_string()))
    }

    #[test]
    fn visualizer_settings() {
        let s = read(&[]);
        assert_eq!((s.encode.width, s.encode.height, s.encode.fps, s.encode.gop, s.encode.bitrate), (1920, 1080, 30, 30, 8_000_000));
        assert_eq!((s.encode.encoder.as_str(), s.style, s.software), ("libx264", None, false));
        let s = read(&[
            ("VISUALIZER_SIZE", "1283x721"),
            ("VISUALIZER_FPS", "60"),
            ("VISUALIZER_GOP_S", "2"),
            ("VISUALIZER_BITRATE", "4000000"),
            ("VISUALIZER_ENCODER", "h264_rkmpp"),
            ("VISUALIZER_STYLE", "waveform"),
        ]);
        assert_eq!((s.encode.width, s.encode.height, s.encode.fps, s.encode.gop, s.encode.bitrate), (1280, 720, 60, 120, 4_000_000));
        assert_eq!((s.encode.encoder.as_str(), s.style), ("h264_rkmpp", Some(Style::Silk)));
        let s = read(&[("VISUALIZER_SIZE", "huge"), ("VISUALIZER_FPS", "1000"), ("VISUALIZER_ENCODER", "webrtc"), ("VISUALIZER_STYLE", "nope")]);
        assert_eq!((s.encode.width, s.encode.fps, s.encode.encoder.as_str(), s.style), (1920, 60, "libx264", None));
    }
}
