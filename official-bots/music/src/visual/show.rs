//! What is on: follows the sound and the songs, and says what each frame
//! shows. No GPU, no threads; the caller passes the time.

use super::analysis::{Analyzer, Features};
use super::scene::{Choice, Frame, Song, Style};
use crate::lyrics::Lyrics;
use crate::nodelink::Track;
use crate::orbital::random;
use std::sync::Arc;
use std::time::Instant;

const RATE: f64 = 48_000.0;
/// A frame is on screen this long after it is drawn, roughly: the encoder and
/// the network's audio path take their time too.
const LEAD: f64 = 0.02;

struct Playing {
    track: Arc<Track>,
    /// Sample `start` of the sound is `offset_ms` into the track.
    start: u64,
    offset_ms: f64,
    lyrics: Option<Arc<Lyrics>>,
}

pub struct Show {
    analyzer: Analyzer,
    /// 0..1
    choice: Choice,
    /// Whether lyrics are looked up at all.
    lookup: bool,
    playing: Option<Playing>,
    features: Features,
    /// How long sound waits in LiveKit's queue before it is heard, s.
    delay: f64,
    /// When the scene began, the last sound came, and the last frame was drawn.
    began: Instant,
    last_sound: Instant,
    last_frame: Instant,
    /// The sample the listeners hear. Never goes back.
    playhead: u64,
}

fn seed() -> f32 {
    (random() % 10_000) as f32 / 10_000.0
}

impl Show {
    pub fn new(pinned: Option<Style>, lookup: bool, delay_ms: u32, now: Instant) -> Show {
        let choice = Choice::new(pinned, seed());
        Show {
            lookup: lookup && choice.wants_lyrics(),
            choice,
            analyzer: Analyzer::new(),
            playing: None,
            features: Features::default(),
            delay: f64::from(delay_ms) / 1000.0,
            began: now,
            last_sound: now,
            last_frame: now,
            playhead: 0,
        }
    }

    pub fn style(&self) -> Style {
        self.choice.style
    }

    /// Sound the player just wrote.
    pub fn sound(&mut self, pcm: &[i16], track: &Arc<Track>, position_ms: u64, now: Instant) {
        let start = self.analyzer.position();
        self.analyzer.push(pcm);
        self.last_sound = now;
        let offset_ms = position_ms as f64;
        match &mut self.playing {
            Some(p) if Arc::ptr_eq(&p.track, track) => {
                // The position jumps when a broken stream is opened again.
                if (p.offset_ms + (start - p.start) as f64 / RATE * 1000.0 - offset_ms).abs() > 30.0 {
                    (p.start, p.offset_ms) = (start, offset_ms);
                }
            }
            _ => {
                self.playing = Some(Playing { track: Arc::clone(track), start, offset_ms, lyrics: None });
                self.choice.new_song(seed(), self.wanted_lyrics().is_some());
                self.began = now;
            }
        }
    }

    /// The song playing, if its lyrics should be looked up.
    pub fn wanted_lyrics(&self) -> Option<&Arc<Track>> {
        self.playing.as_ref().map(|p| &p.track).filter(|t| self.lookup && !t.info.is_stream)
    }

    /// The answer of a lookup. Without lyrics the scene stays as it is.
    pub fn lyrics(&mut self, track: &Arc<Track>, lyrics: Option<Arc<Lyrics>>, now: Instant) {
        let Some(p) = self.playing.as_mut().filter(|p| Arc::ptr_eq(&p.track, track)) else { return };
        let first = p.lyrics.is_none();
        p.lyrics = lyrics;
        if p.lyrics.is_none() || !first {
            return;
        }
        let before = self.choice.style;
        self.choice.lyrics_found();
        if self.choice.style != before {
            self.began = now;
        }
    }

    /// The output dropped what it had queued (skip, stop).
    pub fn cleared(&mut self) {
        self.analyzer.silence();
    }

    /// Nothing plays any more: the scene stays, without the text.
    pub fn ended(&mut self) {
        self.playing = None;
    }

    /// What to draw now.
    pub fn frame(&mut self, now: Instant) -> Frame<'_> {
        let seconds = |a: Instant, b: Instant| a.saturating_duration_since(b).as_secs_f64();
        let written = self.analyzer.position() as f64;
        let heard = written + (seconds(now, self.last_sound) + LEAD - self.delay) * RATE;
        self.playhead = self.playhead.max(heard.clamp(0.0, written) as u64);
        // In a pause the sound runs out: from there on it is silent.
        let at = if heard > written { heard as u64 } else { self.playhead };
        let dt = seconds(now, self.last_frame).clamp(0.001, 0.1) as f32;
        self.last_frame = now;
        self.features = self.analyzer.features(at, dt).clone();
        let song = self.playing.as_ref().map(|p| Song {
            title: &p.track.info.title,
            author: &p.track.info.author,
            length_ms: if p.track.info.is_stream { 0.0 } else { p.track.info.length as f64 },
            ms: p.offset_ms + (self.playhead as f64 - p.start as f64) / RATE * 1000.0,
            lyrics: p.lyrics.as_deref(),
        });
        Frame { style: self.choice.style, seed: self.choice.seed, time: seconds(now, self.began) as f32, features: &self.features, song }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fakes::track;
    use std::time::Duration;

    const MS: Duration = Duration::from_millis(1);

    struct Test {
        show: Show,
        now: Instant,
        /// How much the player has written of the song.
        written_ms: u64,
    }

    impl Test {
        fn new(pinned: Option<Style>) -> Test {
            let now = Instant::now();
            Test { show: Show::new(pinned, true, 200, now), now, written_ms: 0 }
        }

        /// The player fills the queue with 200 ms, then writes 20 ms every 20 ms.
        fn play(&mut self, track: &Arc<Track>, ms: u64) {
            for n in 0..ms / 20 {
                let pcm: Vec<i16> = (0..960).flat_map(|i| [((i as f32 * 0.05).sin() * 9000.0) as i16; 2]).collect();
                self.show.sound(&pcm, track, self.written_ms, self.now);
                self.written_ms += 20;
                if n >= 10 {
                    self.now += 20 * MS;
                }
            }
        }

        fn ms(&mut self) -> f64 {
            self.show.frame(self.now).song.unwrap().ms
        }
    }

    #[test]
    fn the_position_is_what_is_heard_not_what_is_written() {
        let song = Arc::new(track("one", 60_000));
        let mut t = Test::new(None);
        t.play(&song, 5200);
        let ms = t.ms();
        assert!((ms - 5020.0).abs() < 25.0, "{ms}");
    }

    #[test]
    fn joining_mid_song_and_a_reopened_stream_keep_the_position() {
        let song = Arc::new(track("one", 600_000));
        let mut t = Test::new(None);
        t.written_ms = 90_000;
        t.play(&song, 1000);
        assert!((t.ms() - 90_820.0).abs() < 25.0);
        t.written_ms = 95_000;
        t.play(&song, 1000);
        assert!((t.ms() - 95_820.0).abs() < 25.0);
    }

    #[test]
    fn a_pause_stands_still_and_falls_silent_and_goes_on_after() {
        let song = Arc::new(track("one", 60_000));
        let mut t = Test::new(None);
        t.play(&song, 3000);
        for _ in 0..30 {
            t.now += 33 * MS;
            t.ms();
        }
        assert!(t.show.features.level > 0.0);
        for _ in 0..300 {
            t.now += 33 * MS;
            assert!((t.ms() - 3000.0).abs() < 1.0);
        }
        assert!(t.show.features.level < 0.01 && t.show.features.bands.iter().all(|&b| b == 0.0));
        t.play(&song, 1000);
        assert!((t.ms() - 3820.0).abs() < 25.0);
        assert!(t.show.features.level > 0.0);
    }

    #[test]
    fn a_new_song_starts_a_new_scene_and_late_lyrics_of_the_last_one_are_dropped() {
        let (one, two) = (Arc::new(track("one", 60_000)), Arc::new(track("two", 60_000)));
        let mut t = Test::new(None);
        t.play(&one, 1000);
        t.show.cleared();
        t.written_ms = 0;
        t.play(&two, 1000);
        let lyrics = Some(Arc::new(Lyrics { by_word: false, lines: vec![] }));
        t.show.lyrics(&one, lyrics.clone(), t.now);
        assert!(t.show.frame(t.now).song.unwrap().lyrics.is_none());
        t.show.lyrics(&two, lyrics, t.now);
        let frame = t.show.frame(t.now);
        assert!(frame.style.shows_lyrics());
        let song = frame.song.unwrap();
        assert_eq!((song.title, song.lyrics.is_some()), ("two", true));
        t.show.ended();
        assert!(t.show.frame(t.now).song.is_none());
    }

    #[test]
    fn a_song_keeps_its_scene_unless_lyrics_arrive() {
        let found = Some(Arc::new(Lyrics { by_word: false, lines: vec![] }));
        let mut t = Test::new(None);
        // After a song with lyrics, too: the scene of the last one doesn't stay.
        for n in 0..6 {
            let song = Arc::new(track("song", 60_000));
            t.written_ms = 0;
            t.play(&song, 1000);
            assert_eq!(t.show.style(), Style::Silk);
            // The lookup's 20 s run out in the middle of the song.
            t.play(&song, 20_000);
            t.show.lyrics(&song, if n % 2 == 0 { found.clone() } else { None }, t.now);
            let scene = t.show.style();
            assert_eq!(scene.shows_lyrics(), n % 2 == 0);
            t.play(&song, 5000);
            t.show.lyrics(&song, found.clone().filter(|_| n % 2 == 0), t.now);
            assert_eq!(t.show.style(), scene, "it changed once at most");
        }
    }

    #[test]
    fn a_live_stream_keeps_the_scene_it_starts_with() {
        let mut live = track("live", 0);
        live.info.is_stream = true;
        let live = Arc::new(live);
        let mut t = Test::new(None);
        t.play(&live, 100);
        let scene = t.show.style();
        t.play(&live, 5000);
        assert_eq!(t.show.style(), scene);
    }

    #[test]
    fn lyrics_are_wanted_only_when_they_can_be_shown() {
        let song = Arc::new(track("one", 60_000));
        let mut live = track("live", 0);
        live.info.is_stream = true;
        for (pinned, track, wanted) in [(None, song.clone(), true), (Some(Style::Vinyl), song.clone(), true), (Some(Style::Silk), song, false), (None, Arc::new(live), false)] {
            let mut t = Test::new(pinned);
            assert!(t.show.wanted_lyrics().is_none(), "nothing plays");
            t.play(&track, 100);
            assert_eq!(t.show.wanted_lyrics().is_some(), wanted);
        }
    }
}
