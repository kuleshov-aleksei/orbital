//! The bot's voice connection: Orbital gives a LiveKit token, and the bot
//! publishes one stereo audio track as its microphone (people get their usual
//! per-user volume slider). It never subscribes: it asks for no listen_voice,
//! so people see it as deafened.
//!
//! With a visualizer it also publishes a screen share. Without the screenshare
//! permission, or when the visualizer doesn't work here, it only plays. The
//! share stays published, but is drawn only while someone watches.

use crate::log::log;
use crate::nodelink::{CHANNELS, SAMPLE_RATE};
use crate::orbital::{Error, VoiceApi};
use crate::player::{AudioOut, Frame, Player};
use crate::visual::viewers::Viewers;
use crate::visual::visualizer::Visualizer;
use futures_util::future::BoxFuture;
use livekit::DisconnectReason;
use livekit::options::{VideoCodec, VideoEncoding};
use livekit::prelude::*;
use livekit::webrtc::audio_frame::AudioFrame;
use livekit::webrtc::audio_source::{AudioSourceOptions, native::NativeAudioSource};
use livekit::webrtc::rtp_sender::VideoEncoderBackend;
use livekit::webrtc::video_source::{RtcVideoSource, VideoResolution, native::NativeVideoSource};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::mpsc::UnboundedReceiver;
use tokio::time::sleep;

/// Audio waiting in LiveKit's source: little, so skip and pause act fast.
pub const QUEUE_MS: u32 = 200;

/// What the commands need from a voice connection (faked in tests). It hands
/// the player its output, and takes it back when the connection goes.
pub trait Voice: Send + Sync + 'static {
    /// The voice room the bot is in.
    fn room(&self) -> Option<String>;
    /// Joins (or moves to) a room; sound goes there once this is done.
    fn join(&self, room: &str) -> impl Future<Output = Result<(), Error>> + Send;
    /// Leaves on purpose, telling Orbital.
    fn leave(&self) -> impl Future<Output = ()> + Send;
    /// The server already took the bot out: only drops the connection. Returns
    /// the room it was in.
    fn disconnect(&self) -> impl Future<Output = Option<String>> + Send;
}

/// Disconnects after which joining again would undo what someone did.
const FINAL: [DisconnectReason; 4] =
    [DisconnectReason::ClientInitiated, DisconnectReason::ParticipantRemoved, DisconnectReason::RoomDeleted, DisconnectReason::DuplicateIdentity];

#[derive(Default)]
struct State {
    room: Option<String>,
    /// Counts joins and leaves: work of an older one gives up.
    generation: u64,
}

struct Connection {
    room: Room,
    /// The number of its screen share, for the visualizer.
    share: u64,
}

pub struct LiveKitVoice<A> {
    api: Arc<A>,
    player: Player,
    visualizer: Option<Arc<Visualizer>>,
    shares: AtomicU64,
    state: Mutex<State>,
    /// The LiveKit room. Whoever holds the lock may connect or disconnect; in
    /// line, so a join waits for the DELETE of the leave before it.
    connection: tokio::sync::Mutex<Option<Connection>>,
}

impl<A: VoiceApi> LiveKitVoice<A> {
    pub fn new(api: Arc<A>, player: Player, visualizer: Option<Arc<Visualizer>>) -> Arc<Self> {
        Arc::new(LiveKitVoice { api, player, visualizer, shares: AtomicU64::new(0), state: Mutex::default(), connection: tokio::sync::Mutex::default() })
    }

    /// Sets the room; returns the one before and the new generation.
    fn set_room(&self, room: Option<&str>) -> (Option<String>, u64) {
        let mut s = self.state.lock().unwrap();
        s.generation += 1;
        (std::mem::replace(&mut s.room, room.map(String::from)), s.generation)
    }

    fn current(&self, generation: u64) -> bool {
        self.state.lock().unwrap().generation == generation
    }

    /// Takes the room away if nothing newer happened.
    fn give_up(&self, generation: u64) -> bool {
        let mut s = self.state.lock().unwrap();
        let ours = s.generation == generation;
        if ours {
            s.room = None;
        }
        ours
    }

    /// Connects and publishes; `slot` is the locked connection.
    async fn connect(self: &Arc<Self>, slot: &mut Option<Connection>, room_id: &str, generation: u64) -> Result<(), Error> {
        let superseded = || Error::Other("the bot was told to go elsewhere meanwhile".into());
        if !self.current(generation) {
            return Err(superseded());
        }
        let to = self.api.join_voice(room_id).await?;
        let mut options = RoomOptions::default();
        options.auto_subscribe = false;
        options.dynacast = false;
        let (room, events) = Room::connect(&to.url, &to.token, options).await.map_err(|e| {
            if is_loopback(&to.url) {
                log!("LiveKit at {} points at this container itself; set LIVEKIT_BOT_URL on the server to an address the bot can reach", to.url);
            }
            Error::Other(format!("LiveKit: {e}"))
        })?;
        let audio = NativeAudioSource::new(AudioSourceOptions::default(), SAMPLE_RATE, CHANNELS, QUEUE_MS);
        let track = LocalAudioTrack::create_audio_track("music", RtcAudioSource::Native(audio.clone()));
        let publish = TrackPublishOptions { source: TrackSource::Microphone, ..Default::default() };
        let published = room.local_participant().publish_track(LocalTrack::Audio(track), publish).await;
        let result = match published {
            // Usually no speak permission: the token has no microphone source.
            Err(e) => Err(Error::Other(format!("LiveKit: publishing: {e}"))),
            Ok(_) if !self.current(generation) => Err(superseded()),
            Ok(_) => Ok(()),
        };
        if result.is_err() {
            let _ = room.close().await;
            return result;
        }
        let me = room.local_participant();
        let share = self.shares.fetch_add(1, Ordering::Relaxed) + 1;
        *slot = Some(Connection { room, share });
        self.player.set_output(Some(Arc::new(Output { audio, visualizer: self.visualizer.clone() })));
        tokio::spawn(Arc::clone(self).watch(events, me, share, room_id.to_string(), generation));
        Ok(())
    }

    async fn close(&self, slot: &mut Option<Connection>) {
        if let Some(Connection { room, share }) = slot.take() {
            if let Some(visualizer) = &self.visualizer {
                visualizer.detach(share);
            }
            let _ = room.close().await;
        }
    }

    /// Publishes the screen share, once the visualizer is known to work.
    /// Returns the track's id.
    async fn publish_share(&self, me: &LocalParticipant, share: u64) -> Option<String> {
        let visualizer = self.visualizer.as_ref()?;
        if !visualizer.works().await {
            return None;
        }
        let s = &visualizer.settings.encode;
        let source = NativeVideoSource::new_encoded(VideoResolution { width: s.width as u32, height: s.height as u32 });
        let track = LocalVideoTrack::create_video_track("visualizer", RtcVideoSource::Native(source.clone()));
        let options = TrackPublishOptions {
            source: TrackSource::Screenshare,
            video_codec: VideoCodec::H264,
            // Without this LiveKit starts an encoder of its own, which never
            // sees a raw frame, and sends nothing.
            video_encoder: VideoEncoderBackend::PreEncoded,
            simulcast: false,
            video_encoding: Some(VideoEncoding { max_bitrate: u64::from(s.bitrate), max_framerate: f64::from(s.fps) }),
            ..Default::default()
        };
        match me.publish_track(LocalTrack::Video(track), options).await {
            Ok(publication) => {
                visualizer.attach(share, source);
                Some(publication.sid().to_string())
            }
            Err(e) => {
                log!("visualizer not published (does the bot have the screenshare permission?): {e}");
                None
            }
        }
    }

    /// Publishes the screen share, follows the room's events, and connects again
    /// when the connection is lost.
    fn watch(self: Arc<Self>, mut events: UnboundedReceiver<RoomEvent>, me: LocalParticipant, share: u64, room_id: String, generation: u64) -> BoxFuture<'static, ()> {
        Box::pin(async move {
            let mut viewers = Viewers::new(me.identity().to_string());
            let mut watched = false;
            let mut track = None;
            let mut publish = std::pin::pin!(self.publish_share(&me, share));
            let mut publishing = true;
            let reason = loop {
                tokio::select! {
                    sid = &mut publish, if publishing => {
                        publishing = false;
                        track = sid;
                    }
                    event = events.recv() => match event {
                        Some(RoomEvent::Disconnected { reason }) => break Some(reason),
                        Some(RoomEvent::DataReceived { payload, participant, .. }) => {
                            viewers.data(&payload, participant.as_ref().map(|p| p.identity().to_string()).as_deref());
                        }
                        Some(RoomEvent::ParticipantDisconnected(p)) => viewers.left(p.identity().as_str()),
                        Some(_) => {}
                        None => break None,
                    },
                }
                let now = track.as_deref().is_some_and(|t| viewers.count(t) > 0);
                if now != watched
                    && let Some(visualizer) = &self.visualizer
                {
                    watched = now;
                    visualizer.watched(share, now);
                }
            };
            if !self.current(generation) {
                return;
            }
            log!("LiveKit disconnected: {reason:?}");
            if reason.is_some_and(|r| FINAL.contains(&r)) {
                self.disconnect().await;
                self.player.stop();
            } else {
                self.reconnect(&room_id, generation).await;
            }
        })
    }

    /// LiveKit dropped us: a new token (Orbital keeps the bot in the room), and
    /// connect again.
    async fn reconnect(self: &Arc<Self>, room_id: &str, generation: u64) {
        self.player.set_output(None);
        for attempt in 0..6 {
            sleep(Duration::from_secs((2 << attempt).min(30))).await;
            let mut slot = self.connection.lock().await;
            if !self.current(generation) {
                return;
            }
            self.close(&mut slot).await;
            let Err(e) = self.connect(&mut slot, room_id, generation).await else { return };
            log!("voice reconnect failed: {e}");
            // The room is gone, or the bot may not connect any more.
            if matches!(e.status(), Some(403 | 404)) {
                break;
            }
        }
        if self.give_up(generation) {
            self.player.stop();
        }
    }
}

impl<A: VoiceApi> Voice for Arc<LiveKitVoice<A>> {
    fn room(&self) -> Option<String> {
        self.state.lock().unwrap().room.clone()
    }

    async fn join(&self, room: &str) -> Result<(), Error> {
        let (previous, generation) = self.set_room(Some(room));
        self.player.set_output(None);
        let mut slot = self.connection.lock().await;
        self.close(&mut slot).await;
        let result = self.connect(&mut slot, room, generation).await;
        if result.is_err() && self.give_up(generation) {
            // The server may have the bot in the room (or still in the one it
            // left) without sound: take it out, or people see a silent bot.
            let _ = self.api.leave_voice(room).await;
            if let Some(previous) = previous.filter(|p| p != room) {
                let _ = self.api.leave_voice(&previous).await;
            }
        }
        result
    }

    async fn leave(&self) {
        let (room, _) = self.set_room(None);
        self.player.set_output(None);
        let mut slot = self.connection.lock().await;
        self.close(&mut slot).await;
        if let Some(room) = room
            && let Err(e) = self.api.leave_voice(&room).await
        {
            log!("voice leave failed: {e}");
        }
    }

    async fn disconnect(&self) -> Option<String> {
        let (room, _) = self.set_room(None);
        self.player.set_output(None);
        self.close(&mut *self.connection.lock().await).await;
        room
    }
}

struct Output {
    audio: NativeAudioSource,
    visualizer: Option<Arc<Visualizer>>,
}

impl AudioOut for Output {
    fn write<'a>(&'a self, frame: Frame<'a>) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let samples_per_channel = frame.pcm.len() as u32 / CHANNELS;
            let sound = AudioFrame { data: frame.pcm.into(), sample_rate: SAMPLE_RATE, num_channels: CHANNELS, samples_per_channel };
            self.audio.capture_frame(&sound).await.map_err(|e| e.message)?;
            if let Some(visualizer) = &self.visualizer {
                visualizer.sound(frame.pcm, frame.track, frame.position_ms);
            }
            Ok(())
        })
    }

    fn clear(&self) {
        self.audio.clear_buffer();
        if let Some(visualizer) = &self.visualizer {
            visualizer.cleared();
        }
    }

    fn ended(&self) {
        if let Some(visualizer) = &self.visualizer {
            visualizer.ended();
        }
    }
}

/// A LiveKit URL on localhost, which a bot in its own container can't reach.
fn is_loopback(url: &str) -> bool {
    let url = reqwest::Url::parse(url).ok();
    let host = url.as_ref().and_then(|u| u.host_str()).unwrap_or_default();
    host == "localhost" || host == "[::1]" || host.starts_with("127.")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fakes::{FakeSource, VOICE_A, VOICE_B};
    use crate::orbital::VoiceConnection;
    use crate::player::PlayerOptions;

    /// Orbital with a LiveKit that isn't there. DELETEs take 20 ms.
    #[derive(Default)]
    struct NoLiveKit {
        calls: Mutex<Vec<String>>,
    }

    impl VoiceApi for NoLiveKit {
        async fn join_voice(&self, room: &str) -> Result<VoiceConnection, Error> {
            self.calls.lock().unwrap().push(format!("join {room}"));
            Ok(VoiceConnection { url: "ws://127.0.0.1:1".into(), token: "not-a-token".into() })
        }
        async fn leave_voice(&self, room: &str) -> Result<(), Error> {
            sleep(Duration::from_millis(20)).await;
            self.calls.lock().unwrap().push(format!("leave {room}"));
            Ok(())
        }
    }

    fn voice() -> (Arc<LiveKitVoice<NoLiveKit>>, Arc<NoLiveKit>) {
        let player = Player::new(Arc::new(FakeSource::default()), tokio::sync::mpsc::unbounded_channel().0, PlayerOptions::default());
        let api = Arc::new(NoLiveKit::default());
        (LiveKitVoice::new(Arc::clone(&api), player, None), api)
    }

    #[tokio::test]
    async fn leaves_the_room_again_when_livekit_cant_be_reached() {
        let (voice, api) = voice();
        assert!(voice.join(VOICE_A).await.is_err());
        assert_eq!(voice.room(), None);
        assert_eq!(*api.calls.lock().unwrap(), [format!("join {VOICE_A}"), format!("leave {VOICE_A}")]);
    }

    #[tokio::test]
    async fn a_join_right_after_a_leave_waits_for_its_delete() {
        let (voice, api) = voice();
        voice.set_room(Some(VOICE_A));
        // Without the wait the DELETE would land after the join's POST, and
        // take the bot out of the room it just joined.
        let ((), joined) = tokio::join!(voice.leave(), voice.join(VOICE_B));
        assert!(joined.is_err());
        assert_eq!(*api.calls.lock().unwrap(), [format!("leave {VOICE_A}"), format!("join {VOICE_B}"), format!("leave {VOICE_B}")]);
    }

    #[test]
    fn loopback_urls() {
        for (url, is) in [
            ("ws://localhost:7880", true),
            ("ws://127.0.0.1:7880", true),
            ("ws://[::1]:7880", true),
            ("ws://host.docker.internal:7880", false),
            ("wss://orb.example.com", false),
            (VOICE_B, false),
        ] {
            assert_eq!(is_loopback(url), is, "{url}");
        }
    }
}
