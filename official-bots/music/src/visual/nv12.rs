//! The packed NV12 layout: four bytes per RGBA pixel, Y rows then UV rows.

/// Size in RGBA pixels of the target that holds a `width` x `height` frame.
pub fn packed_size(width: usize, height: usize) -> (usize, usize) {
    (width / 4, height * 3 / 2)
}

pub fn bytes(width: usize, height: usize) -> usize {
    width * height * 3 / 2
}

/// Back to RGB (BT.709, limited range), for looking at a frame.
pub fn to_rgb(nv12: &[u8], width: usize, height: usize) -> Vec<u8> {
    let (luma, chroma) = nv12.split_at(width * height);
    let mut out = Vec::with_capacity(width * height * 3);
    for y in 0..height {
        for x in 0..width {
            let c = (f32::from(luma[y * width + x]) - 16.0) / 219.0;
            let at = (y / 2) * width + (x & !1);
            let u = (f32::from(chroma[at]) - 128.0) / 224.0;
            let v = (f32::from(chroma[at + 1]) - 128.0) / 224.0;
            for value in [c + 1.5748 * v, c - 0.187_324 * u - 0.468_124 * v, c + 1.8556 * u] {
                out.push((value.clamp(0.0, 1.0) * 255.0).round() as u8);
            }
        }
    }
    out
}

/// Compares a decoded self-check frame with its four quadrants (see
/// check.frag); names what is wrong.
pub fn check_quadrants(rgb: &[u8], width: usize, height: usize) -> Result<(), String> {
    let expected = [("top left", [255, 0, 0]), ("top right", [0, 255, 0]), ("bottom left", [0, 0, 255]), ("bottom right", [255, 255, 255])];
    for (i, (name, want)) in expected.iter().enumerate() {
        for (fx, fy) in [(1, 1), (4, 4), (7, 7)] {
            let x = (i % 2) * width / 2 + fx * width / 16;
            let y = (i / 2) * height / 2 + fy * height / 16;
            let at = (y * width + x) * 3;
            let got = &rgb[at..at + 3];
            if got.iter().zip(want).any(|(g, w): (&u8, &u8)| g.abs_diff(*w) > 4) {
                return Err(format!("{name} at {x},{y} is {got:?}, expected {want:?}"));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// BT.709 limited range values for a colour, worked out independently.
    const RED: [u8; 3] = [63, 102, 240];
    const GREEN: [u8; 3] = [173, 42, 26];
    const BLUE: [u8; 3] = [32, 240, 118];
    const WHITE: [u8; 3] = [235, 128, 128];

    fn quadrants(colors: [[u8; 3]; 4]) -> Vec<u8> {
        let (w, h) = (32, 32);
        let mut out = vec![0; bytes(w, h)];
        for y in 0..h {
            for x in 0..w {
                let c = colors[(y / 16) * 2 + x / 16];
                out[y * w + x] = c[0];
                out[w * h + (y / 2) * w + x] = c[1 + x % 2];
            }
        }
        out
    }

    #[test]
    fn the_packed_target_holds_exactly_one_frame() {
        let (w, h) = packed_size(1920, 1080);
        assert_eq!((w, h), (480, 1620));
        assert_eq!(w * h * 4, bytes(1920, 1080));
    }

    #[test]
    fn known_colours_decode_and_pass_the_check() {
        let rgb = to_rgb(&quadrants([RED, GREEN, BLUE, WHITE]), 32, 32);
        assert_eq!(check_quadrants(&rgb, 32, 32), Ok(()));
    }

    #[test]
    fn the_check_catches_a_flipped_picture_and_swapped_chroma() {
        let flipped = to_rgb(&quadrants([BLUE, WHITE, RED, GREEN]), 32, 32);
        assert!(check_quadrants(&flipped, 32, 32).is_err());
        let swap = |c: [u8; 3]| [c[0], c[2], c[1]];
        let swapped = to_rgb(&quadrants([RED, GREEN, BLUE, WHITE].map(swap)), 32, 32);
        assert!(check_quadrants(&swapped, 32, 32).is_err());
    }
}
