//! Made-up music and lyrics, to look at the scenes and time them without a song.

use super::analysis::{BANDS, Features};
use super::scene::{Frame, Song, Style};
use crate::lyrics::{Line, Lyrics, Word};

pub struct Demo {
    pub style: Style,
    pub seed: f32,
    features: Features,
    lyrics: Lyrics,
}

/// A line every 4 s from here on.
const FIRST_LINE_MS: f64 = 4000.0;
const LINES: [&str; 5] = [
    "City lights are calling out my name",
    "Мы танцуем до утра под звёздами",
    "And I never meant to stay but every road I ever took has led me right back to your door again",
    "Hold on",
    "Ohhh, oh-oh-ohhh",
];

impl Demo {
    pub fn new(style: Style, seed: f32) -> Demo {
        let line = |(n, text): (usize, &str)| {
            let start = FIRST_LINE_MS + n as f64 * 4000.0;
            let length = 3000.0 / text.split(' ').count() as f64;
            let word = |(i, t): (usize, &str)| Word { text: t.into(), start: start + i as f64 * length, end: start + (i + 1) as f64 * length };
            Line { text: text.into(), start, end: start + 3000.0, words: text.split(' ').enumerate().map(word).collect() }
        };
        let lines = LINES.iter().cycle().take(100).copied().enumerate().map(line).collect();
        Demo { style, seed, features: Features::default(), lyrics: Lyrics { by_word: true, lines } }
    }

    /// The frame at `time` seconds; a beat every half second.
    pub fn frame(&mut self, time: f32) -> Frame<'_> {
        let beat = (-(time % 0.5) * 7.0).exp();
        self.features = Features { bands: std::array::from_fn(|i| band(i, time, beat)), level: 0.55 + 0.35 * beat, bass: 0.3 + 0.6 * beat, beat };
        let song = Song { title: "Midnight Drive", author: "The Demo Band", length_ms: 240_000.0, ms: f64::from(time) * 1000.0, lyrics: Some(&self.lyrics) };
        Frame { style: self.style, seed: self.seed, time, features: &self.features, song: Some(song) }
    }
}

fn band(i: usize, time: f32, beat: f32) -> f32 {
    let x = i as f32 / BANDS as f32;
    let bass = beat * (-x * 14.0).exp() * 0.7;
    let mids = 0.5 + 0.5 * (x * 31.0 + time * 2.3).sin() * (x * 13.0 - time * 1.7).sin();
    let highs = 0.5 + 0.5 * (x * 83.0 + time * 5.1).sin();
    (bass + (1.0 - x * 0.7) * (0.45 * mids + 0.12 * highs)).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_beat_peaks_every_half_second_and_the_bands_move() {
        let mut d = Demo::new(Style::Silk, 0.0);
        let mut at = |t: f32| d.frame(t).features.clone();
        assert!(at(1.0).beat > 0.99 && at(1.4).beat < 0.1 && at(1.5).beat > 0.99);
        assert_ne!(at(1.0).bands, at(1.1).bands);
    }
}
