//! The scenes, which one a song gets, and everything one frame needs.

use super::analysis::Features;
use crate::lyrics::Lyrics;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Style {
    /// Folds of silk that carry the spectrum. No lyrics.
    Silk,
    /// Light beams on a stage, with the lyrics word by word.
    Stage,
    /// A record that plays, with the lyrics as a poster.
    Vinyl,
}

impl Style {
    pub const ALL: [Style; 3] = [Style::Silk, Style::Stage, Style::Vinyl];

    /// A VISUALIZER_STYLE; `waveform` is what silk replaced.
    pub fn named(name: &str) -> Option<Style> {
        if name == "waveform" {
            return Some(Style::Silk);
        }
        Style::ALL.into_iter().find(|s| s.name() == name)
    }

    pub fn name(self) -> &'static str {
        match self {
            Style::Silk => "silk",
            Style::Stage => "stage",
            Style::Vinyl => "vinyl",
        }
    }

    pub fn shows_lyrics(self) -> bool {
        self != Style::Silk
    }
}

/// Picks the scene: another one each song, and for songs with timed lyrics one
/// that shows them, taking turns.
pub struct Choice {
    /// Always this one.
    pinned: Option<Style>,
    pub style: Style,
    /// 0..1: the colours of this song.
    pub seed: f32,
    last_with_lyrics: Option<Style>,
}

impl Choice {
    pub fn new(pinned: Option<Style>, seed: f32) -> Choice {
        let mut choice = Choice { pinned, style: Style::Silk, seed, last_with_lyrics: None };
        choice.style = choice.pick(None, false);
        choice
    }

    /// Whether lyrics could be shown at all.
    pub fn wants_lyrics(&self) -> bool {
        self.pinned.is_none_or(Style::shows_lyrics)
    }

    /// A new song. With lyrics being looked up, a scene for them stays: it
    /// shows the title meanwhile, and the answer decides.
    pub fn new_song(&mut self, seed: f32, lyrics_may_come: bool) {
        self.seed = seed;
        if !(lyrics_may_come && self.style.shows_lyrics()) {
            self.style = self.pick(Some(self.style), false);
        }
    }

    /// The song's lyrics arrived, or there are none.
    pub fn lyrics(&mut self, found: bool) {
        if found {
            self.style = self.pick(self.last_with_lyrics, true);
            self.last_with_lyrics = Some(self.style);
        } else if self.style.shows_lyrics() {
            self.style = self.pick(Some(self.style), false);
        }
    }

    fn pick(&self, avoid: Option<Style>, lyrics: bool) -> Style {
        if let Some(pinned) = self.pinned {
            return pinned;
        }
        let options: Vec<Style> = Style::ALL.into_iter().filter(|s| Some(*s) != avoid && (!lyrics || s.shows_lyrics())).collect();
        options[(self.seed * options.len() as f32) as usize % options.len()]
    }
}

/// The song as the listeners hear it now.
#[derive(Clone, Copy)]
pub struct Song<'a> {
    pub title: &'a str,
    pub author: &'a str,
    /// 0 for live streams.
    pub length_ms: f64,
    /// Negative while the previous song's last sound still plays.
    pub ms: f64,
    pub lyrics: Option<&'a Lyrics>,
}

impl Song<'_> {
    /// How much of it has played, 0..1.
    pub fn progress(&self) -> f32 {
        if self.length_ms > 0.0 { (self.ms / self.length_ms).clamp(0.0, 1.0) as f32 } else { 0.0 }
    }
}

pub struct Frame<'a> {
    pub style: Style,
    pub seed: f32,
    /// Seconds since the scene began.
    pub time: f32,
    pub features: &'a Features,
    pub song: Option<Song<'a>>,
}

pub type Rgb = [f32; 3];

/// Saturation and lightness 0..1, hue in turns.
pub fn hsl(hue: f32, saturation: f32, lightness: f32) -> Rgb {
    let a = saturation * lightness.min(1.0 - lightness);
    [0.0, 8.0, 4.0].map(|n| {
        let k = (n + hue.rem_euclid(1.0) * 12.0) % 12.0;
        lightness - a * (k - 3.0).min(9.0 - k).clamp(-1.0, 1.0)
    })
}

pub fn mix(a: Rgb, b: Rgb, t: f32) -> Rgb {
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t)
}

/// The two colours of a scene, the same in its shader and its text.
pub fn colours(style: Style, seed: f32) -> (Rgb, Rgb) {
    match style {
        // The folds have a palette of their own; these tint the title.
        Style::Silk => (hsl(seed, 0.6, 0.85), hsl(seed + 0.15, 0.6, 0.85)),
        Style::Stage => (hsl(seed, 0.95, 0.6), hsl(seed + 0.83, 1.0, 0.62)),
        Style::Vinyl => {
            const INKS: [(Rgb, Rgb); 5] = [
                ([1.0, 0.35, 0.21], [1.0, 0.95, 0.84]),
                ([1.0, 0.22, 0.50], [1.0, 0.93, 0.88]),
                ([0.0, 0.80, 0.67], [0.95, 0.96, 0.88]),
                ([1.0, 0.68, 0.14], [1.0, 0.95, 0.84]),
                ([0.45, 0.58, 1.0], [0.94, 0.94, 0.96]),
            ];
            INKS[(seed * 5.0) as usize % 5]
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(Style::named("waveform"), Some(Style::Silk));
        assert!(Style::ALL.into_iter().all(|s| Style::named(s.name()) == Some(s)));
        assert_eq!(Style::named("webrtc"), None);
    }

    #[test]
    fn each_song_gets_another_scene() {
        let mut c = Choice::new(None, 0.1);
        for n in 0..50 {
            let before = c.style;
            c.new_song(n as f32 / 50.0, false);
            assert_ne!(c.style, before);
        }
    }

    #[test]
    fn songs_with_lyrics_take_turns_between_the_scenes_that_show_them() {
        let mut c = Choice::new(None, 0.0);
        let mut seen = vec![];
        for seed in [0.1, 0.1, 0.9, 0.9] {
            c.new_song(seed, true);
            c.lyrics(true);
            seen.push(c.style);
        }
        assert!(seen.iter().all(|s| s.shows_lyrics()));
        assert!(seen.windows(2).all(|w| w[0] != w[1]), "{seen:?}");
    }

    #[test]
    fn a_lyrics_scene_waits_for_the_answer() {
        let mut c = Choice::new(None, 0.0);
        c.new_song(0.3, true);
        c.lyrics(true);
        let scene = c.style;
        c.new_song(0.7, true);
        assert_eq!(c.style, scene);
        c.lyrics(false);
        assert_ne!(c.style, scene);
    }

    #[test]
    fn a_pinned_scene_never_changes() {
        for style in Style::ALL {
            let mut c = Choice::new(Some(style), 0.5);
            c.new_song(0.2, true);
            c.lyrics(true);
            c.new_song(0.8, true);
            c.lyrics(false);
            assert_eq!(c.style, style);
            assert_eq!(c.wants_lyrics(), style != Style::Silk);
        }
    }

    #[test]
    fn hsl_to_rgb() {
        let close = |a: Rgb, b: Rgb| a.iter().zip(b).all(|(x, y)| (x - y).abs() < 0.01);
        assert!(close(hsl(0.0, 1.0, 0.5), [1.0, 0.0, 0.0]) && close(hsl(1.0 / 3.0, 1.0, 0.5), [0.0, 1.0, 0.0]));
        assert!(close(hsl(0.6, 0.0, 0.7), [0.7; 3]) && close(hsl(1.5, 1.0, 0.5), [0.0, 1.0, 1.0]));
    }
}
