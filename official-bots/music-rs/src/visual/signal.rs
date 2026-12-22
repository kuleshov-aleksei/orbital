//! Stand-in for the audio analysis: a spectrum that moves and a beat every 0.5 s.

pub const BANDS: usize = 128;

pub struct Features {
    pub time: f32,
    pub beat: f32,
    pub level: f32,
    pub bands: [u8; BANDS],
}

pub fn at(time: f32) -> Features {
    let beat = (-(time % 0.5) * 7.0).exp();
    let bands = std::array::from_fn(|i| {
        let x = i as f32 / BANDS as f32;
        let bass = beat * (-x * 14.0).exp() * 0.7;
        let mids = 0.5 + 0.5 * (x * 31.0 + time * 2.3).sin() * (x * 13.0 - time * 1.7).sin();
        let highs = 0.5 + 0.5 * (x * 83.0 + time * 5.1).sin();
        let v = bass + (1.0 - x * 0.7) * (0.45 * mids + 0.12 * highs);
        (v.clamp(0.0, 1.0) * 255.0) as u8
    });
    Features { time, beat, level: 0.55 + 0.35 * beat, bands }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_beat_peaks_every_half_second_and_the_bands_move() {
        assert!(at(1.0).beat > 0.99 && at(1.4).beat < 0.1 && at(1.5).beat > 0.99);
        assert_ne!(at(1.0).bands, at(1.1).bands);
    }
}
