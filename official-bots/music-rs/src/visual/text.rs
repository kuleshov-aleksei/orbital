//! Text on the CPU side: shaping, line breaking, and glyphs in an atlas. A
//! frame's text comes out as quads that the renderer draws in one call.

use super::scene::Rgb;
use cosmic_text::fontdb::{Database, ID};
use cosmic_text::{Attrs, Buffer, CacheKey, CacheKeyFlags, Family, FontSystem, Metrics, Shaping, SubpixelBin, SwashCache, SwashContent, Weight, Wrap};
use std::collections::HashMap;
use std::rc::Rc;

/// The atlas is square, one byte per pixel.
pub const ATLAS: usize = 2048;
/// Text is shaped once at this size, and measured by scaling.
const SHAPED_PX: f32 = 100.0;
/// Shaped words and laid out blocks to keep: more than any song has on screen.
const KEEP: usize = 1024;

pub const HEAVY: u16 = 800;
pub const MEDIUM: u16 = 600;

/// One glyph as the shader wants it. Positions in pixels from the top left.
#[repr(C)]
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Quad {
    /// Left, top, right, bottom.
    pub place: [f32; 4],
    /// The same in the atlas, 0..1.
    pub atlas: [f32; 4],
    /// Where it lies in its word (left, right; 0..1), and how far the word is
    /// sung (0..1).
    pub wipe: [f32; 3],
    pub sung: [f32; 4],
    pub unsung: [f32; 4],
}

/// The colours of a word, and how far it is sung (1: all of it).
#[derive(Clone, Copy)]
pub struct Ink {
    pub sung: [f32; 4],
    pub unsung: [f32; 4],
    pub progress: f32,
}

impl Ink {
    pub fn plain(colour: Rgb, alpha: f32) -> Ink {
        let c = with_alpha(colour, alpha);
        Ink { sung: c, unsung: c, progress: 1.0 }
    }
}

pub fn with_alpha([r, g, b]: Rgb, alpha: f32) -> [f32; 4] {
    [r, g, b, alpha]
}

#[derive(Debug)]
struct Glyph {
    font: ID,
    id: u16,
    /// From the word's left end and its baseline, at SHAPED_PX.
    x: f32,
    y: f32,
}

/// A word, or any piece of text on one line.
#[derive(Debug)]
pub struct Shaped {
    glyphs: Vec<Glyph>,
    weight: u16,
    /// At SHAPED_PX.
    width: f32,
}

impl Shaped {
    pub fn width(&self, px: f32) -> f32 {
        self.width / SHAPED_PX * px
    }
}

/// Words in rows, centred around y = 0.
pub struct Block {
    pub px: f32,
    pub words: Vec<Placed>,
    pub height: f32,
}

pub struct Placed {
    pub text: Rc<Shaped>,
    /// Its left end, from the block's left end or centre.
    pub x: f32,
    /// Its middle.
    pub y: f32,
    pub width: f32,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Align {
    Left,
    Centre,
}

/// How a block may be laid out.
#[derive(Clone, Copy)]
pub struct Fit {
    /// The wanted size; it shrinks until everything fits.
    pub px: f32,
    pub width: f32,
    pub rows: usize,
    /// Row height and the space between words, in sizes.
    pub leading: f32,
    pub space: f32,
    pub align: Align,
}

/// A rectangle of the atlas in pixels, and where its corner goes relative to
/// the glyph's origin.
#[derive(Clone, Copy)]
struct Stored {
    x: usize,
    y: usize,
    w: usize,
    h: usize,
    left: f32,
    top: f32,
}

/// Pixels to copy into the atlas texture.
pub struct Upload {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
    pub pixels: Vec<u8>,
}

/// Rows of glyphs, filled left to right.
#[derive(Default)]
struct Shelves {
    x: usize,
    y: usize,
    height: usize,
}

impl Shelves {
    fn place(&mut self, w: usize, h: usize) -> Option<(usize, usize)> {
        if self.x + w > ATLAS {
            *self = Shelves { x: 0, y: self.y + self.height, height: 0 };
        }
        if w > ATLAS || self.y + h > ATLAS {
            return None;
        }
        let at = (self.x, self.y);
        self.x += w;
        self.height = self.height.max(h);
        Some(at)
    }
}

pub struct Text {
    fonts: FontSystem,
    raster: SwashCache,
    shaped: HashMap<(String, u16), Rc<Shaped>>,
    blocks: HashMap<(String, [u32; 6]), Rc<Block>>,
    glyphs: HashMap<(ID, u16, u16, u32), Option<Stored>>,
    shelves: Shelves,
    /// The atlas filled up and starts over: quads made before are wrong.
    restarted: bool,
    pub uploads: Vec<Upload>,
    pub quads: Vec<Quad>,
}

impl Text {
    /// Loads the fonts in VISUALIZER_FONTS (a folder), or the system's.
    pub fn new() -> Result<Text, String> {
        let mut db = Database::new();
        let folder = std::env::var("VISUALIZER_FONTS").unwrap_or("/usr/share/fonts/truetype".into());
        db.load_fonts_dir(&folder);
        if db.is_empty() {
            return Err(format!("no fonts in {folder}"));
        }
        // What the text falls back to where Montserrat has no letters.
        db.set_sans_serif_family("DejaVu Sans");
        Ok(Text {
            fonts: FontSystem::new_with_locale_and_db("en-US".into(), db),
            raster: SwashCache::new(),
            shaped: HashMap::new(),
            blocks: HashMap::new(),
            glyphs: HashMap::new(),
            shelves: Shelves::default(),
            restarted: false,
            uploads: vec![],
            quads: vec![],
        })
    }

    /// Makes a frame's quads with `compose`.
    pub fn frame(&mut self, compose: impl Fn(&mut Text)) {
        for _ in 0..2 {
            self.quads.clear();
            compose(self);
            if !std::mem::take(&mut self.restarted) {
                break;
            }
        }
    }

    pub fn shape(&mut self, text: &str, weight: u16) -> Rc<Shaped> {
        let key = (text.to_string(), weight);
        if let Some(known) = self.shaped.get(&key) {
            return Rc::clone(known);
        }
        let mut buffer = Buffer::new(&mut self.fonts, Metrics::new(SHAPED_PX, SHAPED_PX));
        buffer.set_wrap(Wrap::None);
        let attrs = Attrs::new().family(Family::Name("Montserrat")).weight(Weight(weight));
        buffer.set_text(&plain(text), &attrs, Shaping::Advanced, None);
        buffer.shape_until_scroll(&mut self.fonts, false);
        let mut shaped = Shaped { glyphs: vec![], weight, width: 0.0 };
        if let Some(run) = buffer.layout_runs().next() {
            shaped.width = run.line_w;
            // Glyph 0 is the box for "no font has this letter": leave a gap.
            for g in run.glyphs.iter().filter(|g| g.glyph_id != 0) {
                let (x, y) = (g.x + g.x_offset * g.font_size, g.y - g.y_offset * g.font_size);
                shaped.glyphs.push(Glyph { font: g.font_id, id: g.glyph_id, x, y });
            }
        }
        let shaped = Rc::new(shaped);
        if self.shaped.len() >= KEEP {
            self.shaped.clear();
        }
        self.shaped.insert(key, Rc::clone(&shaped));
        shaped
    }

    /// Breaks words into rows and shrinks them until they fit.
    pub fn block<'a>(&mut self, words: impl Iterator<Item = &'a str> + Clone, weight: u16, fit: Fit) -> Rc<Block> {
        let left = f32::from(u8::from(fit.align == Align::Left));
        let shape = [fit.px, fit.width, fit.rows as f32, fit.leading, f32::from(weight), left].map(f32::to_bits);
        let key = (words.clone().collect::<Vec<_>>().join("\n"), shape);
        if let Some(known) = self.blocks.get(&key) {
            return Rc::clone(known);
        }
        let shaped: Vec<Rc<Shaped>> = words.map(|w| self.shape(w, weight)).collect();
        let widest = shaped.iter().map(|s| s.width(1.0)).fold(0.0, f32::max);
        let mut px = fit.px;
        let rows = loop {
            let widths: Vec<f32> = shaped.iter().map(|s| s.width(px)).collect();
            let rows = wrap(&widths, fit.space * px, fit.width);
            if px < 6.0 || (rows.len() <= fit.rows && widest * px <= fit.width) {
                break rows;
            }
            px *= 0.92;
        };
        // Centred rows look best about equally long: no single word left over.
        let rows = if fit.align == Align::Centre { balance(&shaped.iter().map(|s| s.width(px)).collect::<Vec<_>>(), fit.space * px, fit.width, rows) } else { rows };
        let (row_height, space) = (px * fit.leading, px * fit.space);
        let mut placed = vec![];
        for (n, row) in rows.iter().enumerate() {
            let width = shaped[row.clone()].iter().map(|s| s.width(px) + space).sum::<f32>() - space;
            let mut x = if fit.align == Align::Left { 0.0 } else { -width / 2.0 };
            let y = (n as f32 - (rows.len() as f32 - 1.0) / 2.0) * row_height;
            for text in &shaped[row.clone()] {
                let width = text.width(px);
                placed.push(Placed { text: Rc::clone(text), x, y, width });
                x += width + space;
            }
        }
        let block = Rc::new(Block { px, words: placed, height: rows.len() as f32 * row_height });
        if self.blocks.len() >= KEEP {
            self.blocks.clear();
        }
        self.blocks.insert(key, Rc::clone(&block));
        block
    }

    /// One line that shrinks to `min` of its size, and is then cut with "…".
    /// Returns its size with it.
    pub fn line(&mut self, text: &str, weight: u16, px: f32, width: f32, min: f32) -> (Rc<Shaped>, f32) {
        let whole = self.shape(text, weight);
        let fits = width / whole.width(1.0).max(f32::MIN_POSITIVE);
        if fits >= px * min {
            return (whole, px.min(fits));
        }
        let px = px * min;
        let letters: Vec<char> = text.chars().collect();
        // The longest start that fits. `whole` didn't, so it is shorter.
        let (mut some, mut all) = (0, letters.len());
        while some + 1 < all {
            let middle = usize::midpoint(some, all);
            if self.shape(&cut(&letters, middle), weight).width(px) <= width { some = middle } else { all = middle }
        }
        (self.shape(&cut(&letters, some), weight), px)
    }

    /// Adds text whose middle is at `centre`, `scale` times `px` large.
    pub fn draw(&mut self, text: &Shaped, px: f32, centre: (f32, f32), scale: f32, ink: Ink) {
        if ink.sung[3] <= 0.004 && ink.unsung[3] <= 0.004 {
            return;
        }
        // Rasterized at whole sizes, so a size that changes a little doesn't
        // fill the atlas; the quads have the exact size.
        let raster = px.round().max(4.0);
        let size = px / raster * scale;
        let width = text.width(raster);
        // Capitals are 0.7 high: this puts their middle on the centre.
        let origin = (centre.0 - width / 2.0 * size, centre.1 + 0.35 * raster * size);
        for g in &text.glyphs {
            let Some(s) = self.glyph(g.font, g.id, text.weight, raster) else { continue };
            let left = g.x / SHAPED_PX * raster + s.left;
            let top = g.y / SHAPED_PX * raster + s.top;
            let (w, h) = (s.w as f32, s.h as f32);
            let atlas = [s.x, s.y, s.x + s.w, s.y + s.h].map(|v| v as f32 / ATLAS as f32);
            let across = |x: f32| x / width.max(1.0);
            self.quads.push(Quad {
                place: [origin.0 + left * size, origin.1 + top * size, origin.0 + (left + w) * size, origin.1 + (top + h) * size],
                atlas,
                wipe: [across(left), across(left + w), ink.progress],
                sung: ink.sung,
                unsung: ink.unsung,
            });
        }
    }

    /// A glyph's place in the atlas; None for blank ones.
    fn glyph(&mut self, font: ID, id: u16, weight: u16, px: f32) -> Option<Stored> {
        let key = (font, id, weight, px as u32);
        if let Some(known) = self.glyphs.get(&key) {
            return *known;
        }
        let image = self.raster.get_image_uncached(
            &mut self.fonts,
            CacheKey {
                font_id: font,
                glyph_id: id,
                font_size_bits: px.to_bits(),
                x_bin: SubpixelBin::Zero,
                y_bin: SubpixelBin::Zero,
                font_weight: Weight(weight),
                // Hinting snaps letters to pixels: a growing word would jump.
                flags: CacheKeyFlags::DISABLE_HINTING,
            },
        );
        let stored = image.filter(|i| i.placement.width > 0 && i.placement.height > 0).and_then(|image| {
            let (w, h) = (image.placement.width as usize, image.placement.height as usize);
            // An empty pixel around it, so scaling blends its edge into nothing.
            let (outer_w, outer_h) = (w + 2, h + 2);
            let at = self.shelves.place(outer_w, outer_h).or_else(|| {
                self.glyphs.clear();
                self.shelves = Shelves::default();
                self.restarted = true;
                self.shelves.place(outer_w, outer_h)
            })?;
            let mut pixels = vec![0; outer_w * outer_h];
            let step = if image.content == SwashContent::Mask { 1 } else { 4 };
            for (y, row) in image.data.chunks(w * step).take(h).enumerate() {
                for (x, pixel) in row.chunks(step).enumerate() {
                    pixels[(y + 1) * outer_w + x + 1] = pixel[step - 1];
                }
            }
            self.uploads.push(Upload { x: at.0, y: at.1, w: outer_w, h: outer_h, pixels });
            let (left, top) = (image.placement.left as f32 - 1.0, -image.placement.top as f32 - 1.0);
            Some(Stored { x: at.0, y: at.1, w: outer_w, h: outer_h, left, top })
        });
        self.glyphs.insert(key, stored);
        stored
    }
}

fn cut(letters: &[char], n: usize) -> String {
    format!("{}…", letters[..n].iter().collect::<String>().trim_end())
}

/// Full-width letters, common in titles, as ordinary ones: the fonts have no
/// full-width forms.
fn plain(text: &str) -> String {
    let ordinary = |c: char| match c {
        '\u{ff01}'..='\u{ff5e}' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
        '\u{3000}' | '\n' | '\t' => ' ',
        c => c,
    };
    text.chars().map(ordinary).collect()
}

/// Words by row, no row wider than `max` unless a single word is.
fn wrap(widths: &[f32], space: f32, max: f32) -> Vec<std::ops::Range<usize>> {
    let mut rows = vec![];
    let (mut start, mut width) = (0, 0.0);
    for (i, w) in widths.iter().enumerate() {
        if i > start && width + space + w > max {
            rows.push(start..i);
            (start, width) = (i, *w);
        } else {
            width += w + if i > start { space } else { 0.0 };
        }
    }
    if start < widths.len() {
        rows.push(start..widths.len());
    }
    rows
}

/// The same number of rows, in the narrowest width that gives it.
fn balance(widths: &[f32], space: f32, max: f32, rows: Vec<std::ops::Range<usize>>) -> Vec<std::ops::Range<usize>> {
    let (mut low, mut high, mut best) = (0.0, max, rows);
    // Narrower than the widest word, it would stick out.
    let widest = widths.iter().copied().fold(0.0, f32::max);
    for _ in 0..10 {
        let middle = f32::midpoint(low, high);
        let tried = wrap(widths, space, middle);
        if tried.len() == best.len() && middle >= widest {
            (high, best) = (middle, tried);
        } else {
            low = middle;
        }
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIT: Fit = Fit { px: 80.0, width: 800.0, rows: 2, leading: 1.2, space: 0.4, align: Align::Centre };

    fn text() -> Text {
        Text::new().expect("fonts-dejavu-core, and best fonts-montserrat, must be installed")
    }

    #[test]
    fn rows() {
        assert_eq!(wrap(&[10.0, 10.0, 10.0], 2.0, 22.0), [0..2, 2..3]);
        assert_eq!(wrap(&[50.0, 10.0], 2.0, 22.0), [0..1, 1..2]);
        assert_eq!(wrap(&[], 2.0, 22.0), []);
        let widths = [10.0; 7];
        assert_eq!(balance(&widths, 0.0, 60.0, wrap(&widths, 0.0, 60.0)), [0..4, 4..7]);
    }

    #[test]
    fn a_long_line_shrinks_into_its_rows() {
        let mut t = text();
        let words = "I never meant to make it such a mess I never thought that it would go this far".split(' ');
        let b = t.block(words.clone(), HEAVY, FIT);
        assert_eq!(b.words.len(), words.count());
        assert!(b.px < 80.0);
        let rows: std::collections::BTreeSet<_> = b.words.iter().map(|w| w.y.to_bits()).collect();
        assert_eq!(rows.len(), 2);
        assert!(b.words.iter().all(|w| w.x >= -400.5 && w.x + w.width <= 400.5));
        // One word that is far too wide.
        let b = t.block(std::iter::once("Aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaargh"), HEAVY, FIT);
        assert!(b.words[0].width <= 800.0);
    }

    #[test]
    fn a_title_shrinks_first_and_is_cut_last() {
        let mut t = text();
        let (short, px) = t.line("Hey", HEAVY, 80.0, 800.0, 0.6);
        assert!(px == 80.0 && short.width(px) < 300.0);
        let (long, px) = t.line("A title that is a little too long", HEAVY, 80.0, 1000.0, 0.6);
        assert!((48.0..80.0).contains(&px) && long.width(px) <= 1000.5);
        let (cut, px) = t.line(&"Endless ".repeat(40), HEAVY, 80.0, 800.0, 0.6);
        assert_eq!(px, 48.0);
        assert!((600.0..=800.0).contains(&cut.width(px)), "{}", cut.width(px));
    }

    #[test]
    fn letters_of_other_scripts_are_found_and_unknown_ones_leave_a_gap() {
        let mut t = text();
        for (word, glyphs) in [("Привет", 6), ("Ελλάδα", 6), ("სიმღერა", 7), ("Ｎｉｇｈｔ", 5), ("", 0)] {
            assert_eq!(t.shape(word, HEAVY).glyphs.len(), glyphs, "{word}");
        }
        assert_eq!(plain("Ｎｉｇｈｔ　Ｄｒｉｖｅ！"), "Night Drive!");
        assert!(t.shape("\u{10ffff}", HEAVY).glyphs.is_empty());
    }

    #[test]
    fn glyphs_are_stored_once_and_quads_are_centred() {
        let mut t = text();
        t.frame(|t| {
            let word = t.shape("OOO", HEAVY);
            t.draw(&word, 80.0, (500.0, 300.0), 1.0, Ink::plain([1.0; 3], 1.0));
        });
        assert_eq!((t.quads.len(), t.uploads.len()), (3, 1));
        let (left, right) = (t.quads[0].place[0], t.quads[2].place[2]);
        let (top, bottom) = (t.quads[0].place[1], t.quads[0].place[3]);
        assert!(((left + right) / 2.0 - 500.0).abs() < 2.0 && ((top + bottom) / 2.0 - 300.0).abs() < 4.0, "{left} {right} {top} {bottom}");
        t.frame(|t| {
            let word = t.shape("OOO", HEAVY);
            t.draw(&word, 80.0, (500.0, 300.0), 1.0, Ink::plain([1.0; 3], 0.0));
        });
        assert!(t.quads.is_empty(), "invisible text costs nothing");
    }

    #[test]
    fn a_full_atlas_starts_over_and_the_frame_is_made_again() {
        let mut t = text();
        for px in 100..260 {
            t.frame(|t| {
                let word = t.shape("Wm", HEAVY);
                t.draw(&word, px as f32, (0.0, 0.0), 1.0, Ink::plain([1.0; 3], 1.0));
            });
            assert_eq!(t.quads.len(), 2);
            assert_ne!(t.quads[0].atlas, t.quads[1].atlas);
        }
        assert!(t.glyphs.len() < 320, "it was cleared at least once");
        assert!(t.uploads.iter().all(|u| u.x + u.w <= ATLAS && u.y + u.h <= ATLAS));
    }
}
