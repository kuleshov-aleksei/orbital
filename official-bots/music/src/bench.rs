//! `bench`: can this machine's GPU draw the visualizer without a display, and
//! how fast? Reports go to stderr; stdout is only for `--png -` and `--out -`.

use crate::visual::demo::Demo;
use crate::visual::scene::Style;
use crate::visual::{Painter, encode, nv12};
use std::io::Write;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const USAGE: &str = "usage: orbital-bot-music bench [--probe] [--size 1920x1080] [--fps 30] [--seconds 10] [--sync]
                               [--scene silk|stage|vinyl|tunnel] [--seed 0.7] [--png PATH|- [--at 3]]
                               [--encode h264_rkmpp|h264_nvenc|libx264 [--out PATH|-]]
  --probe     find a headless context, print the driver, check colours, stop
  --fps 0     as fast as it goes
  --sync      wait for the GPU after each pass and time it (slower overall)
  --seed N    the colours, 0 to 1
  --png PATH  write the frame at --at seconds as a PNG and stop; - is stdout
  --encode    also encode to H.264 with ffmpeg (FFMPEG_PATH)
  --out PATH  save the H.264 stream; - is stdout";

/// The goals at 1080p: a frame drawn and read back (half of 30 fps's 33 ms),
/// then with encoding (CPU counts ffmpeg).
const MAX_FRAME_MS: f64 = 16.0;
const MAX_LATENCY_MS: f64 = 66.0;
const MAX_CPU_PERCENT: f64 = 100.0;

struct Args {
    probe: bool,
    width: usize,
    height: usize,
    fps: u32,
    seconds: u32,
    sync: bool,
    style: Style,
    seed: f32,
    png: Option<String>,
    at: f32,
    encode: Option<String>,
    out: Option<String>,
}

fn parse(args: impl Iterator<Item = String>) -> Result<Args, String> {
    let mut out = Args { probe: false, width: 1920, height: 1080, fps: 30, seconds: 10, sync: false, style: Style::Silk, seed: 0.7, png: None, at: 3.0, encode: None, out: None };
    let mut args = args;
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or(format!("{arg} needs a value"));
        match arg.as_str() {
            "--help" => return Err(USAGE.into()),
            "--probe" => out.probe = true,
            "--sync" => out.sync = true,
            "--scene" => out.style = Style::named(&value()?).ok_or("--scene is silk, stage, vinyl or tunnel")?,
            "--seed" => out.seed = value()?.parse().map_err(|_| "bad --seed")?,
            "--png" => out.png = Some(value()?),
            "--at" => out.at = value()?.parse().map_err(|_| "bad --at")?,
            "--encode" => {
                let name = value()?;
                if !encode::ENCODERS.contains(&name.as_str()) {
                    return Err(format!("--encode is one of: {}", encode::ENCODERS.join(", ")));
                }
                out.encode = Some(name);
            }
            "--out" => out.out = Some(value()?),
            "--fps" => out.fps = value()?.parse().map_err(|_| "bad --fps")?,
            "--seconds" => out.seconds = value()?.parse().map_err(|_| "bad --seconds")?,
            "--size" => {
                let v = value()?;
                let (w, h) = v.split_once('x').ok_or("--size is WIDTHxHEIGHT")?;
                out.width = w.parse().map_err(|_| "bad width")?;
                out.height = h.parse().map_err(|_| "bad height")?;
            }
            _ => return Err(format!("unknown option {arg}\n{USAGE}")),
        }
    }
    let fits = |v: usize, step: usize| (16..=4096).contains(&v) && v.is_multiple_of(step);
    if !fits(out.width, 4) || !fits(out.height, 2) {
        return Err("--size: 16 to 4096, width a multiple of 4, height even".into());
    }
    if out.encode.is_some() && out.fps == 0 {
        return Err("--encode needs a frame rate (--fps 30)".into());
    }
    if out.out.is_some() && out.encode.is_none() {
        return Err("--out needs --encode".into());
    }
    if out.seconds == 0 {
        return Err("--seconds must be at least 1".into());
    }
    Ok(out)
}

/// The value below which a share `p` of the samples lies.
pub fn percentile(samples: &[f64], p: f64) -> f64 {
    let mut sorted = samples.to_vec();
    sorted.sort_by(f64::total_cmp);
    let at = (sorted.len() as f64 * p) as usize;
    sorted.get(at.min(sorted.len().saturating_sub(1))).copied().unwrap_or(0.0)
}

pub fn summary(samples: &[f64]) -> String {
    format!("p50 {:.2} / p95 {:.2} / max {:.2} ms", percentile(samples, 0.5), percentile(samples, 0.95), percentile(samples, 1.0))
}

/// The numbers in /proc/PID/stat from field `first` on (counted as in proc(5)).
fn proc_stat(pid: &str, first: usize) -> Vec<f64> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap_or_default();
    // Field 3 follows the name, which may hold spaces and brackets.
    let after = stat.rsplit(')').next().unwrap_or_default();
    after.split_whitespace().skip(first - 3).map_while(|v| v.parse().ok()).collect()
}

/// CPU time of a process, all threads, in seconds: user and system, 100 ticks/s on Linux.
fn cpu_seconds(pid: &str) -> f64 {
    proc_stat(pid, 14).iter().take(2).sum::<f64>() / 100.0
}

/// Clock of the core the drawing thread last ran on.
fn cpu_mhz() -> Option<u64> {
    let core = *proc_stat("self", 39).first()?;
    let khz: u64 = std::fs::read_to_string(format!("/sys/devices/system/cpu/cpu{core}/cpufreq/scaling_cur_freq")).ok()?.trim().parse().ok()?;
    Some(khz / 1000)
}

fn gpu_mhz() -> Option<u64> {
    let dir = std::fs::read_dir("/sys/class/devfreq").ok()?.flatten().find(|e| e.file_name().to_string_lossy().contains("gpu"))?;
    let hz: u64 = std::fs::read_to_string(dir.path().join("cur_freq")).ok()?.trim().parse().ok()?;
    Some(hz / 1_000_000)
}

/// A file, or stdout for `-`.
fn output(path: &str) -> Result<Box<dyn Write + Send>, String> {
    if path == "-" {
        return Ok(Box::new(std::io::stdout()));
    }
    Ok(Box::new(std::fs::File::create(path).map_err(|e| format!("{path}: {e}"))?))
}

pub fn write_png(path: &str, rgb: &[u8], width: usize, height: usize) -> Result<(), String> {
    let mut encoder = png::Encoder::new(output(path)?, width as u32, height as u32);
    encoder.set_color(png::ColorType::Rgb);
    encoder.write_header().and_then(|mut w| w.write_image_data(rgb)).map_err(|e| e.to_string())
}

pub fn run(args: &[String]) -> Result<(), String> {
    let args = parse(args.iter().cloned())?;
    let mut painter = Painter::new(args.width, args.height)?;
    eprintln!("renderer: {}", painter.describe());
    if painter.software() {
        eprintln!("WARNING: this is a software renderer on the CPU, not a GPU. Its speed says nothing.");
    }
    eprintln!("colour check: ok (shader, NV12, readback at {}x{})", args.width, args.height);
    if args.probe {
        return Ok(());
    }
    if let Some(path) = &args.png {
        let mut frame = painter.blank();
        // The frames before it: the scenes show the last two seconds of sound.
        let mut demo = Demo::new(args.style, args.seed);
        for n in (0..=70).rev() {
            painter.paint(&demo.frame((args.at - n as f32 / 30.0).max(0.0)), false, &mut frame)?;
        }
        painter.check("drawing")?;
        return write_png(path, &nv12::to_rgb(&frame, args.width, args.height), args.width, args.height);
    }
    measure(&args, &mut painter)
}

/// What one run adds up to, from the end of the warm-up on.
#[derive(Default)]
struct Samples {
    work: Vec<f64>,
    waits: Vec<f64>,
    copies: Vec<f64>,
    passes: Vec<(&'static str, Vec<f64>)>,
    gpu_mhz: Vec<u64>,
    cpu_mhz: Vec<u64>,
    late: u32,
    dropped: u32,
    /// The span measured, and the CPU seconds spent in it here and in ffmpeg.
    since: Option<Instant>,
    secs: f64,
    cpu: f64,
    ffmpeg_cpu: f64,
}

pub fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

/// An encoded frame, for the report.
struct Encoded {
    drawn: Instant,
    latency: Duration,
    total: Duration,
    bytes: usize,
    key: bool,
}

fn measure(args: &Args, painter: &mut Painter) -> Result<(), String> {
    let units = Arc::new(Mutex::new(Vec::new()));
    let encoder = match &args.encode {
        Some(name) => {
            let mut out = args.out.as_deref().map(output).transpose()?;
            let sink = Arc::clone(&units);
            let settings = encode::Settings::new(name, args.width, args.height, args.fps);
            Some(encode::Encoder::start(&settings, move |u| {
                if let Some(Err(e)) = out.as_mut().map(|out| out.write_all(&u.data)) {
                    eprintln!("--out: {e}");
                    out = None;
                }
                let unit = Encoded { drawn: u.drawn, latency: u.encoded - u.handed, total: u.encoded - u.drawn, bytes: u.data.len(), key: u.key };
                sink.lock().expect("no thread panicked with the lock").push(unit);
            })?)
        }
        None => None,
    };
    let encoding = args.encode.as_ref().map(|name| format!(", encoding with {name}")).unwrap_or_default();
    eprintln!("running {} for {} s at {}x{}, {}{encoding}", args.style.name(), args.seconds, args.width, args.height, if args.fps > 0 { format!("{} fps", args.fps) } else { "as fast as it goes".into() });
    let ran = frames(args, painter, encoder.as_ref());
    // First: when ffmpeg stopped, its own words explain more than ours.
    encoder.map(encode::Encoder::finish).transpose()?;
    let units = std::mem::take(&mut *units.lock().expect("no thread panicked with the lock"));
    report(args, &ran?, args.encode.is_some().then_some(&units), painter.software());
    Ok(())
}

fn frames(args: &Args, painter: &mut Painter, encoder: Option<&encode::Encoder>) -> Result<Samples, String> {
    // The first frames compile shaders and wake the GPU up: not counted.
    let warmup = Duration::from_secs(1);
    let length = warmup + Duration::from_secs(args.seconds.into());
    let period = (args.fps > 0).then(|| Duration::from_secs_f64(1.0 / f64::from(args.fps)));
    let ffmpeg = encoder.map(|e| e.pid().to_string());
    let cpu_now = || (cpu_seconds("self"), ffmpeg.as_deref().map_or(0.0, cpu_seconds));

    let mut s = Samples::default();
    let mut demo = Demo::new(args.style, args.seed);
    let mut frame = painter.blank();
    let mut cpu_before = (0.0, 0.0);
    let mut next_clock = warmup;
    let start = Instant::now();
    for n in 0u64.. {
        if let Some(period) = period {
            let due = start + period.mul_f64(n as f64);
            let now = Instant::now();
            if due > now {
                std::thread::sleep(due - now);
            } else if s.since.is_some() && now - due > period {
                s.late += 1;
            }
        }
        let begin = Instant::now();
        if begin - start >= length {
            break;
        }
        if s.since.is_none() && begin - start >= warmup {
            s.since = Some(begin);
            cpu_before = cpu_now();
        }
        let shown = demo.frame((begin - start).as_secs_f32());
        let (timing, times) = match encoder {
            None => painter.paint(&shown, args.sync, &mut frame)?,
            Some(encoder) => {
                let Some(mut buffer) = encoder.buffer()? else {
                    s.dropped += u32::from(s.since.is_some());
                    continue;
                };
                let painted = painter.paint(&shown, args.sync, &mut buffer)?;
                encoder.submit(buffer, begin);
                painted
            }
        };
        if s.since.is_some() {
            s.work.push(ms(begin.elapsed()));
            s.waits.push(ms(timing.wait));
            s.copies.push(ms(timing.copy));
            for (n, (pass, time)) in times.unwrap_or_default().into_iter().enumerate() {
                if n == s.passes.len() {
                    s.passes.push((pass, vec![]));
                }
                s.passes[n].1.push(time);
            }
        }
        if begin - start >= next_clock {
            next_clock += Duration::from_millis(500);
            s.gpu_mhz.extend(gpu_mhz());
            s.cpu_mhz.extend(cpu_mhz());
        }
    }
    painter.check("the run")?;
    let cpu = cpu_now();
    s.secs = s.since.ok_or("no frame finished after warm-up")?.elapsed().as_secs_f64();
    (s.cpu, s.ffmpeg_cpu) = (cpu.0 - cpu_before.0, cpu.1 - cpu_before.1);
    Ok(s)
}

fn report(args: &Args, s: &Samples, encoded: Option<&Vec<Encoded>>, software: bool) {
    let percent = |seconds: f64| seconds / s.secs * 100.0;
    eprintln!("frames: {} in {:.1} s, {:.1} fps{}", s.work.len(), s.secs, s.work.len() as f64 / s.secs, if args.fps > 0 { format!(", {} late", s.late) } else { String::new() });
    eprintln!("drawn and read back: {}", summary(&s.work));
    eprintln!("  waiting for the GPU: {}", summary(&s.waits));
    eprintln!("  copying out {:.1} MB: {}", nv12::bytes(args.width, args.height) as f64 / 1e6, summary(&s.copies));
    if args.sync {
        for (name, list) in &s.passes {
            eprintln!("  pass {name}: {}", summary(list));
        }
    }
    let mut verdict = None;
    if let Some(all) = encoded {
        let counted: Vec<_> = all.iter().filter(|e| s.since.is_some_and(|since| e.drawn >= since)).collect();
        let latency: Vec<f64> = counted.iter().map(|e| ms(e.latency)).collect();
        let total: Vec<f64> = counted.iter().map(|e| ms(e.total)).collect();
        let expected = s.work.len();
        let share = counted.len() as f64 / expected.max(1) as f64;
        let encoded_fps = share * s.work.len() as f64 / s.secs;
        let bits = counted.iter().map(|e| e.bytes).sum::<usize>() as f64 * 8.0;
        let seconds_of_video = counted.len() as f64 / f64::from(args.fps);
        eprintln!("encoded: {} of {expected} frames, {encoded_fps:.1} fps, {} dropped, {} keyframes, {:.1} Mbit/s", counted.len(), s.dropped, counted.iter().filter(|e| e.key).count(), bits / 1e6 / seconds_of_video.max(f64::MIN_POSITIVE));
        eprintln!("  handed over to encoded: {}", summary(&latency));
        eprintln!("  drawn to encoded: {}", summary(&total));
        eprintln!("ffmpeg CPU: {:.0} % of one core", percent(s.ffmpeg_cpu));
        let pass = encoded_fps >= f64::from(args.fps) * 0.99 && s.dropped == 0 && !latency.is_empty() && percentile(&latency, 0.95) <= MAX_LATENCY_MS && percent(s.cpu + s.ffmpeg_cpu) <= MAX_CPU_PERCENT;
        verdict = Some((pass, format!("{} fps encoded, none dropped, handed over to encoded p95 at most {MAX_LATENCY_MS} ms, at most {MAX_CPU_PERCENT} % CPU with ffmpeg", args.fps)));
    } else if args.fps == 0 {
        verdict = Some((percentile(&s.work, 0.95) <= MAX_FRAME_MS, format!("p95 per frame at most {MAX_FRAME_MS} ms")));
    }
    eprintln!("process CPU: {:.0} % of one core", percent(s.cpu));
    for (name, clocks) in [("GPU", &s.gpu_mhz), ("CPU", &s.cpu_mhz)] {
        match (clocks.iter().min(), clocks.iter().max()) {
            (Some(low), Some(high)) => eprintln!("{name} clock: {low} to {high} MHz"),
            _ => eprintln!("{name} clock: not readable"),
        }
    }
    // Software drawing says nothing about speed, and --sync slows it all down.
    if let (Some((pass, goal)), false) = (verdict, software || args.sync) {
        eprintln!("{} (goal: {goal})", if pass { "PASS" } else { "FAIL" });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Result<Args, String> {
        parse(list.iter().map(ToString::to_string))
    }

    #[test]
    fn percentiles() {
        let samples: Vec<f64> = (1..=100).rev().map(f64::from).collect();
        assert_eq!((percentile(&samples, 0.5), percentile(&samples, 0.95), percentile(&samples, 1.0)), (51.0, 96.0, 100.0));
        assert_eq!(percentile(&[], 0.95), 0.0);
    }

    #[test]
    fn options() {
        let a = args(&["--size", "1280x720", "--fps", "0", "--png", "-"]).unwrap();
        assert_eq!((a.width, a.height, a.fps, a.png.as_deref()), (1280, 720, 0, Some("-")));
        for bad in [&["--size", "1922x1080"][..], &["--size", "1920x1081"], &["--fps"], &["--seconds", "0"], &["--nope"], &["--scene", "waves"], &["--encode", "vp8"], &["--encode", "libx264", "--fps", "0"], &["--out", "-"]] {
            assert!(args(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn cpu_time_is_read() {
        let start = Instant::now();
        while start.elapsed() < Duration::from_millis(60) {}
        assert!(cpu_seconds("self") > 0.0);
        assert_eq!(cpu_seconds("none"), 0.0);
    }
}
