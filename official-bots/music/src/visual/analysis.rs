//! What the music looks like: recent sound in a ring, an FFT around the
//! playhead, and from it bands, loudness and beats. No GPU, no clock.

use std::collections::VecDeque;
use std::f32::consts::TAU;

const RATE: f32 = 48_000.0;
const FFT: usize = 2048;
pub const BANDS: usize = 64;
const MIN_HZ: f32 = 30.0;
const MAX_HZ: f32 = 16_000.0;
/// Levels map this many dB below full scale .. full scale to 0..1.
const RANGE_DB: f32 = 80.0;
/// About 1.4 s.
const RING: usize = 1 << 16;

/// What the scenes draw from.
#[derive(Clone)]
pub struct Features {
    /// Log-spaced bands, 0..1 relative to the song's own loudness; they rise
    /// at once and fall slowly.
    pub bands: [f32; BANDS],
    /// Loudness, rising fast and falling slowly, 0..1.
    pub level: f32,
    /// Below 250 Hz, 0..1.
    pub bass: f32,
    /// 1 at a beat, then fading.
    pub beat: f32,
}

impl Default for Features {
    fn default() -> Self {
        Features { bands: [0.0; BANDS], level: 0.0, bass: 0.0, beat: 0.0 }
    }
}

/// In-place radix-2 FFT with its tables.
struct Fft {
    cos: Vec<f32>,
    sin: Vec<f32>,
    reversed: Vec<usize>,
}

impl Fft {
    fn new(n: usize) -> Fft {
        assert!(n.is_power_of_two() && n >= 2);
        let bits = n.trailing_zeros();
        let angle = |i: usize| TAU * i as f32 / n as f32;
        Fft {
            cos: (0..n / 2).map(|i| angle(i).cos()).collect(),
            sin: (0..n / 2).map(|i| angle(i).sin()).collect(),
            reversed: (0..n).map(|i| i.reverse_bits() >> (usize::BITS - bits)).collect(),
        }
    }

    fn run(&self, re: &mut [f32], im: &mut [f32]) {
        let n = self.reversed.len();
        for (i, &j) in self.reversed.iter().enumerate() {
            if j > i {
                re.swap(i, j);
                im.swap(i, j);
            }
        }
        let mut size = 2;
        while size <= n {
            let (half, step) = (size / 2, n / size);
            for start in (0..n).step_by(size) {
                for k in 0..half {
                    let (wr, wi) = (self.cos[k * step], -self.sin[k * step]);
                    let (a, b) = (start + k, start + k + half);
                    let xr = re[b] * wr - im[b] * wi;
                    let xi = re[b] * wi + im[b] * wr;
                    (re[b], im[b]) = (re[a] - xr, im[a] - xi);
                    (re[a], im[a]) = (re[a] + xr, im[a] + xi);
                }
            }
            size *= 2;
        }
    }
}

fn band_hz(b: f32) -> f32 {
    MIN_HZ * (MAX_HZ / MIN_HZ).powf(b / BANDS as f32)
}

/// The FFT bins of each band, at least one.
fn band_bins() -> [(usize, usize); BANDS] {
    let bin = |b: usize| (band_hz(b as f32) * FFT as f32 / RATE).round() as usize;
    std::array::from_fn(|b| {
        let low = bin(b).max(1);
        (low, (bin(b + 1).max(1) - 1).clamp(low, FFT / 2 - 1))
    })
}

/// Turns a smoothing step tuned at 60 fps into one of `dt` seconds.
fn ease(step: f32, dt: f32) -> f32 {
    1.0 - (1.0 - step).powf(dt * 60.0)
}

pub struct Analyzer {
    ring: Vec<f32>,
    /// Samples pushed so far.
    written: u64,
    fft: Fft,
    window: Vec<f32>,
    re: Vec<f32>,
    im: Vec<f32>,
    levels: Vec<f32>,
    bins: [(usize, usize); BANDS],
    /// Raw band levels, smoothed.
    smooth: [f32; BANDS],
    /// The loudest band lately: quiet songs move as much as loud ones.
    peak: f32,
    features: Features,
    flux: VecDeque<f32>,
    low_peak: f32,
    since_beat: f32,
}

impl Analyzer {
    pub fn new() -> Analyzer {
        Analyzer {
            ring: vec![0.0; RING],
            written: 0,
            fft: Fft::new(FFT),
            window: (0..FFT).map(|i| 0.5 - 0.5 * (TAU * i as f32 / (FFT - 1) as f32).cos()).collect(),
            re: vec![0.0; FFT],
            im: vec![0.0; FFT],
            levels: vec![0.0; FFT / 2],
            bins: band_bins(),
            smooth: [0.0; BANDS],
            peak: 0.6,
            features: Features::default(),
            flux: VecDeque::new(),
            low_peak: 0.0,
            since_beat: f32::INFINITY,
        }
    }

    /// Samples pushed so far: where the next one goes.
    pub fn position(&self) -> u64 {
        self.written
    }

    /// Adds interleaved stereo sound.
    pub fn push(&mut self, pcm: &[i16]) {
        for [l, r] in pcm.as_chunks().0 {
            self.ring[self.written as usize % RING] = (f32::from(*l) + f32::from(*r)) / 65_536.0;
            self.written += 1;
        }
    }

    /// Forgets the sound (skip, stop); the position stays.
    pub fn silence(&mut self) {
        self.ring.fill(0.0);
    }

    /// The music `dt` seconds after the last call, around sample `at`. Sound
    /// not pushed yet, or overwritten since, counts as silence.
    pub fn features(&mut self, at: u64, dt: f32) -> &Features {
        let start = at as i64 - FFT as i64 / 2;
        let known = self.written.saturating_sub(RING as u64) as i64..self.written as i64;
        let mut energy = 0.0;
        for i in 0..FFT {
            let s = start + i as i64;
            let v = if known.contains(&s) { self.ring[s as usize % RING] } else { 0.0 };
            energy += v * v;
            self.re[i] = v * self.window[i];
            self.im[i] = 0.0;
        }
        self.fft.run(&mut self.re, &mut self.im);
        let rms = (energy / FFT as f32).sqrt();

        // With this window a full-scale sine peaks at a quarter of the length.
        let scale = 4.0 / FFT as f32;
        let mut flux = 0.0;
        let mut low_peak = 0.0f32;
        for k in 1..FFT / 2 {
            let amplitude = self.re[k].hypot(self.im[k]) * scale;
            if k as f32 * RATE / FFT as f32 <= 160.0 {
                low_peak = low_peak.max(amplitude);
            }
            let level = (20.0 * (amplitude + 1e-9).log10() / RANGE_DB + 1.0).clamp(0.0, 1.0);
            flux += (level - self.levels[k]).max(0.0);
            self.levels[k] = level;
        }
        flux /= (FFT / 2) as f32;
        // A rounded kick can light only a few bins. Give its attack a vote
        // independent of the hundreds of treble bins in the broadband flux.
        flux += 0.25 * (low_peak - self.low_peak).max(0.0);
        self.low_peak = low_peak;

        let (up, down) = (ease(0.7, dt), ease(0.12, dt));
        let (mut bass, mut basses) = (0.0, 0.0);
        for (b, &(low, high)) in self.bins.iter().enumerate() {
            let level = self.levels[low..=high].iter().copied().fold(0.0, f32::max);
            let was = self.smooth[b];
            self.smooth[b] += (level - was) * if level > was { up } else { down };
            if band_hz(b as f32 + 0.5) < 250.0 {
                bass += self.smooth[b];
                basses += 1.0;
            }
        }
        let loudest = self.smooth.iter().copied().fold(0.0, f32::max);
        // Falls by a tenth in about 4 s.
        self.peak = loudest.max(self.peak - self.peak * 0.026 * dt).max(0.45);

        let f = &mut self.features;
        for (b, out) in f.bands.iter_mut().enumerate() {
            // Music has less in the highs: lift them, or half the picture is still.
            let tilt = 0.16 * b as f32 / BANDS as f32;
            // Loud masters fill every band: only the top 28 dB make a shape.
            let below = (self.peak - self.smooth[b] - tilt) * RANGE_DB;
            *out = if self.smooth[b] > 0.2 { (1.0 - below / 28.0).clamp(0.0, 1.0).powf(1.5) } else { 0.0 };
        }
        f.bass = (bass / basses / self.peak).powi(2).min(1.0);
        let level = (rms * 2.2 + f.bass * 0.5).min(1.0);
        f.level += (level - f.level) * ease(if level > f.level { 0.35 } else { 0.04 }, dt);

        // A beat: far more new sound than in the last second, at most every 200 ms.
        self.since_beat += dt;
        f.beat *= 0.9f32.powf(dt * 60.0);
        let count = self.flux.len() as f32;
        if count * dt > 0.16 && rms > 0.01 {
            let mean = self.flux.iter().sum::<f32>() / count;
            let spread = (self.flux.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / count).sqrt();
            if flux > mean + 1.5 * spread + 0.005 && self.since_beat >= 0.2 {
                f.beat = 1.0;
                self.since_beat = 0.0;
            }
        }
        self.flux.push_back(flux);
        while self.flux.len() as f32 * dt > 1.0 {
            self.flux.pop_front();
        }
        f
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const DT: f32 = 1.0 / 30.0;

    /// Stereo sound of `seconds`, from a function of time.
    fn sound(seconds: f32, f: impl Fn(f32) -> f32) -> Vec<i16> {
        (0..(seconds * RATE) as usize).flat_map(|i| [(f(i as f32 / RATE) * 32_000.0) as i16; 2]).collect()
    }

    fn sine(hz: f32) -> impl Fn(f32) -> f32 {
        move |t| (TAU * hz * t).sin()
    }

    #[test]
    fn the_fft_finds_a_sine() {
        let fft = Fft::new(64);
        let mut re: Vec<f32> = (0..64).map(|i| (TAU * 5.0 * i as f32 / 64.0).cos()).collect();
        let mut im = vec![0.0; 64];
        fft.run(&mut re, &mut im);
        for k in 0..32 {
            let size = re[k].hypot(im[k]);
            assert!(if k == 5 { (size - 32.0).abs() < 0.01 } else { size < 0.01 }, "bin {k}: {size}");
        }
    }

    #[test]
    fn bands_are_in_order_and_never_empty() {
        let bins = band_bins();
        assert!(bins.iter().all(|&(low, high)| low >= 1 && low <= high && high < FFT / 2));
        assert!(bins.windows(2).all(|w| w[0].0 <= w[1].0));
    }

    #[test]
    fn a_tone_lights_its_own_band() {
        for hz in [100.0f32, 1000.0, 8000.0] {
            let mut a = Analyzer::new();
            a.push(&sound(0.5, sine(hz)));
            let mut f = Features::default();
            for _ in 0..10 {
                f = a.features(12_000, DT).clone();
            }
            let top = (0..BANDS).max_by(|&x, &y| a.smooth[x].total_cmp(&a.smooth[y])).unwrap();
            let (low, high) = (band_hz(top as f32), band_hz(top as f32 + 1.0));
            assert!(low * 0.75 < hz && hz < high * 1.3, "{hz} Hz lit {low} to {high} Hz");
            assert_eq!(f.bass > 0.2, hz < 250.0, "{hz} Hz: bass {}", f.bass);
        }
    }

    #[test]
    fn silence_and_sound_that_is_not_there_are_still() {
        let mut a = Analyzer::new();
        assert!(a.features(0, DT).bands.iter().all(|&b| b == 0.0));
        a.push(&sound(0.2, sine(440.0)));
        for _ in 0..200 {
            a.features(1_000_000, DT);
        }
        let f = a.features(1_000_000, DT);
        assert!(f.level < 0.01 && f.beat < 0.01 && f.bands.iter().all(|&b| b == 0.0));
    }

    #[test]
    fn a_quiet_song_moves_like_a_loud_one() {
        let bands = |volume: f32| {
            let mut a = Analyzer::new();
            a.push(&sound(1.0, |t| volume * (sine(110.0)(t) + 0.3 * sine(1200.0)(t)) / 1.3));
            (0..60).map(|_| a.features(24_000, DT).bands.iter().copied().fold(0.0, f32::max)).last().unwrap()
        };
        assert!((bands(0.9) - bands(0.12)).abs() < 0.25, "{} and {}", bands(0.9), bands(0.12));
    }

    #[test]
    fn kicks_between_frames_trigger_within_one_frame() {
        // 25,200 samples between kicks, with a soft attack and no sharp click.
        let pcm = sound(6.0, |t| {
            let age = t % 0.525;
            0.05 * sine(300.0)(t) + 0.8 * sine(70.0)(age) * (1.0 - (-age * 250.0).exp()) * (-age * 30.0).exp()
        });
        for fps in [30, 60] {
            let step = 48_000 / fps;
            let mut a = Analyzer::new();
            let mut hits = Vec::new();
            for (n, piece) in pcm.chunks(step * 2).enumerate() {
                a.push(piece);
                if a.features((n * step) as u64, 1.0 / fps as f32).beat == 1.0 {
                    hits.push(n * step);
                }
            }
            assert_eq!(hits.len(), 11, "{fps} fps: {hits:?}");
            for (i, hit) in hits.iter().enumerate() {
                assert!(hit.abs_diff((i + 1) * 25_200) <= step, "{fps} fps: {hits:?}");
            }
        }
    }

    #[test]
    fn beats_follow_the_drum_at_any_frame_rate() {
        // A thump every half second over a quiet tone.
        let pcm = sound(8.0, |t| 0.05 * sine(300.0)(t) + (-(t % 0.5) * 30.0).exp() * 0.8 * sine(70.0)(t));
        for fps in [30, 60] {
            let mut a = Analyzer::new();
            let (dt, step) = (1.0 / fps as f32, 48_000 / fps as usize);
            let mut beats = 0;
            for (n, piece) in pcm.chunks(step * 2).enumerate() {
                a.push(piece);
                beats += u32::from(a.features((n * step) as u64, dt).beat == 1.0);
            }
            assert!((13..=17).contains(&beats), "{beats} beats at {fps} fps");
        }
    }
}
