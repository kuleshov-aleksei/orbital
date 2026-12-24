//! Where the words go in each scene, and how they light up as they are sung.

use super::scene::{Frame, Rgb, Song, Style, colours, mix};
use super::text::{Align, Block, Fit, HEAVY, Ink, MEDIUM, Text, with_alpha};
use crate::lyrics::Line;
use std::rc::Rc;

/// A sung line stays this long into a break, then fades.
const HOLD_MS: f64 = 5000.0;
const FADE_MS: f64 = 800.0;
/// Before a line after a break: three dots count down.
const COUNTDOWN_MS: f64 = 3500.0;
/// Silk shows the title this long.
const TITLE_MS: f64 = 9000.0;
const WHITE: Rgb = [1.0; 3];

/// Draws the text of a frame of `w` x `h`. Returns how much text there is
/// behind which the scene should step back, 0..1.
pub fn compose(text: &mut Text, frame: &Frame, w: f32, h: f32) -> f32 {
    let Some(song) = &frame.song else { return 0.0 };
    let (a, b) = colours(frame.style, frame.seed);
    let mut page = Page { text, w, h, a, b, beat: frame.features.beat, bass: frame.features.bass };
    match frame.style {
        Style::Silk => page.silk(song),
        Style::Stage | Style::Tunnel => page.stage(song),
        Style::Vinyl => page.vinyl(song),
    }
}

/// The last line that has started, by index.
fn line_at(lines: &[Line], ms: f64) -> Option<usize> {
    lines.partition_point(|l| l.start <= ms).checked_sub(1)
}

fn ramp(ms: f64, length: f64) -> f32 {
    (ms / length).clamp(0.0, 1.0) as f32
}

fn ease_out(t: f32) -> f32 {
    1.0 - (1.0 - t).powi(3)
}

/// Up in `rise` ms, then down over `fall` ms: the pop of a word.
fn bump(ms: f64, rise: f64, fall: f64) -> f32 {
    if ms < 0.0 {
        0.0
    } else if ms < rise {
        ease_out(ramp(ms, rise))
    } else {
        (1.0 - ramp(ms - rise, fall)).powi(2)
    }
}

/// How far a word is sung.
fn sung(ms: f64, start: f64, end: f64) -> f32 {
    ramp(ms - start, (end - start).max(1.0))
}

fn words(line: &Line) -> impl Iterator<Item = &str> + Clone {
    let timed = line.words.iter().map(|w| w.text.as_str());
    let untimed = if line.words.is_empty() { line.text.as_str() } else { "" };
    timed.chain(untimed.split_whitespace())
}

/// How large a line of text is: it shrinks to `min` of its size to fit the
/// width before it is cut.
struct Size {
    weight: u16,
    px: f32,
    width: f32,
    min: f32,
}

struct Page<'a> {
    text: &'a mut Text,
    w: f32,
    h: f32,
    /// The scene's colours.
    a: Rgb,
    b: Rgb,
    beat: f32,
    bass: f32,
}

impl Page<'_> {
    fn stage_block(&mut self, line: &Line, px: f32) -> Rc<Block> {
        let fit = Fit { px: self.h * px, width: self.w * 0.84, rows: 2, leading: 1.2, space: 0.42, align: Align::Centre };
        self.text.block(words(line), HEAVY, fit)
    }

    /// A block in one colour around `centre`.
    fn plain_block(&mut self, block: &Block, centre: (f32, f32), ink: Ink) {
        for word in &block.words {
            self.text.draw(&word.text, block.px, (centre.0 + word.x + word.width / 2.0, centre.1 + word.y), 1.0, ink);
        }
    }

    /// One line of text; `at` is its left end or its middle.
    fn label(&mut self, text: &str, size: Size, align: Align, at: (f32, f32), ink: Ink) {
        let (shaped, px) = self.text.line(text, size.weight, size.px, size.width, size.min);
        let x = if align == Align::Left { at.0 + shaped.width(px) / 2.0 } else { at.0 };
        self.text.draw(&shaped, px, (x, at.1), 1.0, ink);
    }

    // ---- silk: the title, at the start ----------------------------------------

    fn silk(&mut self, song: &Song) -> f32 {
        let alpha = ramp(song.ms, 700.0) * (1.0 - ramp(song.ms - TITLE_MS, 1500.0));
        let (w, h) = (self.w, self.h);
        let rise = (1.0 - ease_out(ramp(song.ms, 700.0))) * h * 0.02;
        let x = w * 0.05;
        self.label(song.title, Size { weight: HEAVY, px: h * 0.055, width: w * 0.7, min: 0.6 }, Align::Left, (x, h * 0.12 + rise), Ink::plain(mix(WHITE, self.a, 0.4), alpha));
        self.label(song.author, Size { weight: MEDIUM, px: h * 0.03, width: w * 0.7, min: 0.75 }, Align::Left, (x, h * 0.185 + rise), Ink::plain(mix(WHITE, self.b, 0.6), alpha * 0.75));
        0.0
    }

    // ---- stage and tunnel: the lyrics in the middle ---------------------------------------

    fn stage(&mut self, song: &Song) -> f32 {
        let (w, h, ms) = (self.w, self.h, song.ms);
        let centre = (w / 2.0, h * 0.44);
        let lines = song.lyrics.map_or(&[][..], |l| &l.lines);
        let index = line_at(lines, ms);
        let next = lines.get(index.map_or(0, |i| i + 1));
        let to_next = next.map_or(f64::INFINITY, |n| n.start - ms);

        let Some(index) = index else {
            // The title: before the first line, and without lyrics.
            let near = 1.0 - ramp(to_next, COUNTDOWN_MS);
            let alpha = ramp(ms, 500.0) * (1.0 - near * 0.6);
            self.title(song, centre, alpha);
            if let Some(next) = next.filter(|_| near > 0.0) {
                self.countdown((centre.0, h * 0.63), to_next);
                let block = self.stage_block(next, 0.045);
                self.plain_block(&block, (centre.0, h * 0.72), Ink::plain(WHITE, 0.5 * near));
            }
            return alpha;
        };

        // A line stays up, sung, until the next one starts. In a long break it
        // goes, and leaves the scene to itself.
        let line = &lines[index];
        let gone = ramp(ms - line.end - HOLD_MS, FADE_MS);
        let enter = ramp(ms - line.start, 260.0);
        let block = self.stage_block(line, 0.084);
        let alpha = enter * (1.0 - gone);
        let scale = 0.92 + 0.08 * ease_out(enter);
        let middle = (centre.0, centre.1 + (1.0 - ease_out(enter)) * h * 0.03);
        self.sung_block(&block, line, ms, middle, scale, alpha);

        // The one before fades up and away; the next one waits below.
        if let Some(before) = index.checked_sub(1).map(|i| &lines[i])
            && line.start - before.end < HOLD_MS
        {
            let k = ramp(ms - line.start, 700.0);
            let old = self.stage_block(before, 0.042);
            let y = middle.1 - block.height / 2.0 - old.height / 2.0 - h * (0.03 + k * 0.05);
            self.plain_block(&old, (centre.0, y), Ink::plain(mix(WHITE, self.a, 0.3), 0.45 * (1.0 - k)));
        }
        if let Some(next) = next.filter(|_| to_next < 6000.0) {
            let alpha = 0.42 * (1.0 - ramp(to_next - 4500.0, 1500.0));
            let waiting = self.stage_block(next, 0.045);
            let y = centre.1 + block.height / 2.0 + waiting.height / 2.0 + h * 0.05;
            self.plain_block(&waiting, (centre.0, y), Ink::plain(WHITE, alpha));
            if gone > 0.0 && to_next < COUNTDOWN_MS {
                self.countdown(centre, to_next);
            }
        }
        let corner = if song.author.is_empty() { song.title.to_string() } else { format!("{} · {}", song.title, song.author) };
        self.label(&corner, Size { weight: MEDIUM, px: h * 0.024, width: w * 0.92, min: 0.8 }, Align::Left, (w * 0.03, h * 0.055), Ink::plain(mix(WHITE, self.a, 0.15), 0.55));
        alpha
    }

    /// The line being sung. With timed words each lights up and pops as it is
    /// sung; otherwise the whole line does, once.
    fn sung_block(&mut self, block: &Block, line: &Line, ms: f64, centre: (f32, f32), scale: f32, alpha: f32) {
        for (i, word) in block.words.iter().enumerate() {
            let (start, end) = line.words.get(i).map_or((line.start, line.start + 1.0), |t| (t.start, t.end));
            let since = ms - start;
            let pop = bump(since, 150.0, 500.0);
            // Brightest while sung: only that passes the glow's threshold fully.
            let shine = if ms < end { ramp(since, 100.0) } else { 1.0 - ramp(ms - end, 450.0) };
            let across = (word.x + word.width / 2.0) / (self.w * 0.84) + 0.5;
            let tint = mix(self.a, self.b, across);
            let lit = with_alpha(mix(tint, WHITE, 0.62 + 0.25 * shine), alpha);
            let x = centre.0 + (word.x + word.width / 2.0) * scale;
            let y = centre.1 + (word.y - block.px * 0.06 * pop) * scale;
            let ink = Ink { sung: lit, unsung: with_alpha(WHITE, 0.34 * alpha), progress: sung(ms, start, end) };
            self.text.draw(&word.text, block.px, (x, y), scale * (1.0 + 0.09 * pop), ink);
        }
    }

    fn title(&mut self, song: &Song, centre: (f32, f32), alpha: f32) {
        let (w, h) = (self.w, self.h);
        let breathe = 1.0 + self.bass * 0.025 + self.beat * 0.02;
        // The breathing needs a margin.
        let fit = Fit { px: h * 0.08, width: w * 0.84, rows: 2, leading: 1.15, space: 0.3, align: Align::Centre };
        let title = self.text.block(song.title.split_whitespace(), HEAVY, fit);
        let ink = Ink::plain(mix(self.a, WHITE, 0.7), alpha);
        for word in &title.words {
            let at = (centre.0 + (word.x + word.width / 2.0) * breathe, centre.1 + word.y * breathe);
            self.text.draw(&word.text, title.px, at, breathe, ink);
        }
        let author = song.author.to_uppercase();
        self.label(&author, Size { weight: MEDIUM, px: h * 0.034, width: w * 0.8, min: 0.75 }, Align::Centre, (centre.0, centre.1 + title.height / 2.0 + h * 0.04), Ink::plain(mix(self.b, WHITE, 0.6), 0.8 * alpha));
    }

    /// Three dots that light one by one in the last seconds.
    fn countdown(&mut self, centre: (f32, f32), to_next: f64) {
        let dot = self.text.shape("•", HEAVY);
        for i in 0..3 {
            let on = to_next < f64::from(3 - i) * 1000.0;
            let ink = if on { Ink::plain(mix(self.b, WHITE, 0.4), 1.0) } else { Ink::plain(WHITE, 0.25) };
            let x = centre.0 + (i - 1) as f32 * self.h * 0.036;
            self.text.draw(&dot, self.h * 0.06, (x, centre.1), if on { 1.15 } else { 1.0 }, ink);
        }
    }

    // ---- vinyl: a poster in the left column -------------------------------------

    fn vinyl(&mut self, song: &Song) -> f32 {
        let (h, ms) = (self.h, song.ms);
        let (x, width) = (self.w * 0.05, self.w * 0.47);
        let (ink, paper) = (self.a, self.b);
        self.label("SIDE A  /  33⅓ RPM", Size { weight: HEAVY, px: h * 0.024, width, min: 0.8 }, Align::Left, (x, h * 0.1), Ink::plain(ink, 1.0));

        let lines = song.lyrics.map_or(&[][..], |l| &l.lines);
        let index = line_at(lines, ms);
        let fit = |rows| Fit { px: h * 0.115, width, rows, leading: 1.06, space: 0.3, align: Align::Left };
        let middle = h * 0.44;
        let grey = mix([0.0; 3], paper, 0.45);
        let footer = match index {
            None => {
                let title = self.text.block(song.title.split_whitespace(), HEAVY, fit(4));
                self.plain_block(&title, (x, middle), Ink::plain(paper, ramp(ms, 400.0)));
                song.author
            }
            Some(i) => {
                let line = &lines[i];
                let alpha = 1.0 - ramp(ms - line.end - 1500.0, 400.0);
                let block = self.text.block(words(line), HEAVY, fit(4));
                for (n, word) in block.words.iter().enumerate() {
                    let ink = match line.words.get(n) {
                        // The word being sung is in the scene's ink, then dries to paper.
                        Some(t) => {
                            let dried = mix(ink, paper, ramp(ms - t.end, 350.0));
                            Ink { sung: with_alpha(dried, alpha), unsung: with_alpha(grey, alpha), progress: sung(ms, t.start, t.end) }
                        }
                        None => Ink::plain(mix(ink, paper, ramp(ms - line.start, 900.0)), alpha),
                    };
                    let slide = (1.0 - ease_out(ramp(ms - line.start, 220.0))) * h * 0.02;
                    self.text.draw(&word.text, block.px, (x + word.x + word.width / 2.0, middle + word.y + slide), 1.0, ink);
                }
                lines.get(i + 1).map_or("", |l| &l.text)
            }
        };
        self.label(footer, Size { weight: MEDIUM, px: h * 0.034, width, min: 0.7 }, Align::Left, (x, h * 0.765), Ink::plain(grey, 1.0));
        0.0
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::lyrics::{Lyrics, Word};
    use crate::visual::analysis::Features;

    fn line(start: f64, text: &str) -> Line {
        let timed = text.split(' ').enumerate().map(|(i, t)| Word { text: t.into(), start: start + i as f64 * 500.0, end: start + (i + 1) as f64 * 500.0 });
        Line { text: text.into(), start, end: start + 2000.0, words: timed.collect() }
    }

    /// The quads of one frame, and how much the scene steps back.
    fn at(style: Style, ms: f64, lyrics: Option<&Lyrics>) -> (Vec<super::super::text::Quad>, f32) {
        let mut text = Text::new().unwrap();
        let features = Features::default();
        let song = Song { title: "Title", author: "Artist", length_ms: 60_000.0, ms, lyrics };
        let frame = Frame { style, seed: 0.3, time: 1.0, features: &features, song: Some(song) };
        let back = std::cell::Cell::new(0.0);
        text.frame(|t| back.set(compose(t, &frame, 1920.0, 1080.0)));
        (text.quads, back.get())
    }

    fn two_lines() -> Lyrics {
        Lyrics { by_word: true, lines: vec![line(5000.0, "aaa bbb"), line(30_000.0, "ccc ddd")] }
    }

    #[test]
    fn which_line() {
        let l = two_lines().lines;
        assert_eq!([0.0, 5000.0, 29_999.0, 90_000.0].map(|ms| line_at(&l, ms)), [None, Some(0), Some(0), Some(1)]);
        assert_eq!(line_at(&[], 5.0), None);
    }

    #[test]
    fn words_light_up_in_turn() {
        for style in [Style::Stage, Style::Vinyl, Style::Tunnel] {
            let quads = at(style, 5250.0, Some(&two_lines())).0;
            let progress: Vec<f32> = quads.iter().map(|q| q.wipe[2]).filter(|&p| p < 1.0).collect();
            assert_eq!(progress, [0.5, 0.5, 0.5, 0.0, 0.0, 0.0], "{style:?}");
        }
    }

    #[test]
    fn a_long_break_leaves_the_stage_empty_until_the_countdown() {
        let l = two_lines();
        assert_eq!(at(Style::Stage, 6500.0, Some(&l)).1, 1.0);
        let (quads, back) = at(Style::Stage, 20_000.0, Some(&l));
        let corner = |q: &&super::super::text::Quad| q.place[1] < 100.0;
        assert!(back == 0.0 && quads.iter().all(|q| corner(&q)), "only the title in the corner");
        assert!(at(Style::Stage, 28_000.0, Some(&l)).0.iter().filter(|q| !corner(q)).count() >= 3 + 6);
    }

    #[test]
    fn silk_shows_the_title_at_the_start_only() {
        assert!(at(Style::Silk, 3000.0, None).0.len() >= 11);
        assert!(at(Style::Silk, 20_000.0, None).0.is_empty());
    }

    #[test]
    fn everything_stays_in_the_picture() {
        let long = "Supercalifragilisticexpialidocious whispering thunderstorms remembering everything everywhere altogether forevermore";
        let l = Lyrics { by_word: true, lines: vec![line(1000.0, long), line(6000.0, long), line(9000.0, long)] };
        for style in Style::ALL {
            for ms in [0.0, 500.0, 1500.0, 6200.0, 9100.0] {
                for q in at(style, ms, Some(&l)).0 {
                    let [left, top, right, bottom] = q.place;
                    assert!(left >= 0.0 && right <= 1920.0 && top >= 0.0 && bottom <= 1080.0, "{style:?} at {ms}: {:?}", q.place);
                    assert!(style != Style::Vinyl || right <= 1920.0 * 0.53, "over the record: {:?}", q.place);
                }
            }
        }
    }
}
