//! H.264 through ffmpeg as a child process: NV12 frames on its stdin, encoded
//! frames on its stdout.
//!
//! The drawing thread never waits for the encoder: it fills a free buffer and
//! a thread pipes that to ffmpeg. With no buffer free the frame is dropped.
//!
//! ffmpeg announces each encoded frame on stderr with its size (STATS), so a
//! frame can be passed on as soon as its last byte is there. Looking for the
//! start of the next frame instead would delay every frame by one. stdout has a
//! thread that never stops reading: a frame larger than the pipe would block
//! ffmpeg before it announced the size, and both would wait forever.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

pub const ENCODERS: [&str; 3] = ["h264_rkmpp", "h264_nvenc", "libx264"];
const BUFFERS: usize = 3;
/// The line for each encoded frame: K (keyframe) or N, and its size.
const STATS: &str = "unit {key} {size}";
/// Larger than any real frame: a size above it means we misread ffmpeg.
const MAX_UNIT: usize = 16 << 20;

/// A keyframe every 0.2 s for the first 3 s, then one per GOP. ffmpeg starts
/// when someone begins to watch, and LiveKit only forwards a fresh stream from
/// a keyframe that comes after its own warm-up (~0.75 s).
const STARTUP_KEYFRAMES: &str = "expr:lt(t,3)*gte(t,n_forced*0.2)";

#[derive(Clone, Debug)]
pub struct Settings {
    pub ffmpeg: String,
    pub encoder: String,
    pub width: usize,
    pub height: usize,
    pub fps: u32,
    /// bits/s
    pub bitrate: u32,
    /// Frames between keyframes.
    pub gop: u32,
}

impl Settings {
    /// The defaults of the bot's environment (README.md).
    pub fn new(encoder: &str, width: usize, height: usize, fps: u32) -> Settings {
        let ffmpeg = std::env::var("FFMPEG_PATH").unwrap_or_else(|_| "ffmpeg".into());
        Settings { ffmpeg, encoder: encoder.into(), width, height, fps, bitrate: 8_000_000, gop: fps }
    }

    /// Low latency, no B-frames, constant bitrate, baseline profile (what
    /// every WebRTC H.264 decoder takes).
    fn arguments(&self) -> Vec<String> {
        let own: &[&str] = match self.encoder.as_str() {
            "h264_rkmpp" => &["-rc_mode", "CBR"],
            "h264_nvenc" => &["-pix_fmt", "yuv420p", "-preset", "p1", "-tune", "ull", "-rc", "cbr", "-zerolatency", "1", "-delay", "0", "-forced-idr", "1"],
            _ => &["-pix_fmt", "yuv420p", "-preset", "ultrafast", "-tune", "zerolatency"],
        };
        let size = format!("{}x{}", self.width, self.height);
        let (rate, gop) = (self.fps.to_string(), self.gop.to_string());
        // A quarter second of buffer: steady enough for CBR, small enough for low latency.
        let (bits, buffer) = (self.bitrate.to_string(), (self.bitrate / 4).to_string());
        let mut out = vec!["-hide_banner", "-loglevel", "error", "-nostdin"];
        out.extend(["-f", "rawvideo", "-pix_fmt", "nv12", "-s", &size, "-r", &rate, "-i", "pipe:0"]);
        out.extend(["-an", "-c:v", &self.encoder]);
        out.extend(own);
        out.extend(["-profile:v", "baseline", "-b:v", &bits, "-maxrate", &bits, "-bufsize", &buffer]);
        out.extend(["-g", &gop, "-force_key_frames", STARTUP_KEYFRAMES, "-bf", "0"]);
        // The colours as the shader made them: BT.709 (1), limited range (0).
        out.extend(["-bsf:v", "h264_metadata=video_full_range_flag=0:colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1"]);
        out.extend(["-stats_mux_pre", "pipe:2", "-stats_mux_pre_fmt", STATS]);
        out.extend(["-f", "h264", "-flush_packets", "1", "pipe:1"]);
        out.into_iter().map(String::from).collect()
    }
}

/// Reads a STATS line: whether the frame is a keyframe, and its size.
fn announced(line: &str) -> Option<(bool, usize)> {
    let mut parts = line.strip_prefix("unit ")?.split(' ');
    let key = match parts.next()? {
        "K" => true,
        "N" => false,
        _ => return None,
    };
    let size = parts.next()?.parse().ok()?;
    parts.next().is_none().then_some((key, size))
}

/// One encoded frame.
pub struct Unit {
    /// Its H.264 bytes (Annex B).
    pub data: Vec<u8>,
    pub key: bool,
    /// When its drawing started, when it was handed over, when it was encoded.
    pub drawn: Instant,
    pub handed: Instant,
    pub encoded: Instant,
}

/// Frames in the encoder: when drawn, when handed over. They come out in
/// order (no B-frames).
type Pending = Arc<Mutex<VecDeque<(Instant, Instant)>>>;

pub struct Encoder {
    child: Child,
    free: Receiver<Vec<u8>>,
    full: Option<Sender<Vec<u8>>>,
    pending: Pending,
    writer: Option<JoinHandle<()>>,
    /// Ends with what ffmpeg wrote to stderr, or why reading failed.
    reader: Option<JoinHandle<Result<String, String>>>,
}

impl Encoder {
    /// Starts ffmpeg; `on_unit` gets each encoded frame, on a thread of its own.
    pub fn start(settings: &Settings, mut on_unit: impl FnMut(Unit) + Send + 'static) -> Result<Encoder, String> {
        let mut child = Command::new(&settings.ffmpeg)
            .args(settings.arguments())
            // On the Orange Pi this points at libmali's folder, which has more
            // libraries than ffmpeg should see.
            .env_remove("LD_LIBRARY_PATH")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("cannot start {}: {e}", settings.ffmpeg))?;
        let mut stdin = child.stdin.take().ok_or("ffmpeg has no stdin")?;
        let mut stdout = child.stdout.take().ok_or("ffmpeg has no stdout")?;
        let stderr = child.stderr.take().ok_or("ffmpeg has no stderr")?;

        let (give_back, free) = channel();
        let (full, to_write) = channel::<Vec<u8>>();
        for _ in 0..BUFFERS {
            give_back.send(vec![0; super::nv12::bytes(settings.width, settings.height)]).map_err(|e| e.to_string())?;
        }
        let writer = std::thread::spawn(move || {
            // Ends when `full` is dropped, or when ffmpeg has gone; finish()
            // finds out why.
            for frame in to_write {
                if stdin.write_all(&frame).is_err() || give_back.send(frame).is_err() {
                    break;
                }
            }
        });
        let (output, pieces) = channel::<Vec<u8>>();
        // Ends when ffmpeg closes its stdout.
        std::thread::spawn(move || {
            let mut piece = vec![0; 64 * 1024];
            while let Ok(n) = stdout.read(&mut piece) {
                if n == 0 || output.send(piece[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
        let pending = Pending::default();
        let waiting = Arc::clone(&pending);
        let reader = std::thread::spawn(move || {
            let mut said = String::new();
            let mut read = Vec::new();
            for line in BufReader::new(stderr).split(b'\n') {
                let line = line.map_err(|e| format!("reading ffmpeg's stderr: {e}"))?;
                let line = String::from_utf8_lossy(&line);
                let Some((key, size)) = announced(line.trim_end()) else {
                    if said.len() < 4000 {
                        said.push_str(line.trim_end());
                        said.push('\n');
                    }
                    continue;
                };
                if size > MAX_UNIT {
                    return Err(format!("ffmpeg announced a frame of {size} bytes"));
                }
                while read.len() < size {
                    match pieces.recv() {
                        Ok(piece) => read.extend(piece),
                        Err(_) => break,
                    }
                }
                if read.len() < size {
                    // ffmpeg died in between: its own words follow on stderr.
                    said.push_str("(output ended within a frame)\n");
                    continue;
                }
                let rest = read.split_off(size);
                let data = std::mem::replace(&mut read, rest);
                let encoded = Instant::now();
                let frame = waiting.lock().ok().and_then(|mut list| list.pop_front());
                let (drawn, handed) = frame.ok_or("ffmpeg returned more frames than it was given")?;
                on_unit(Unit { data, key, drawn, handed, encoded });
            }
            Ok(said)
        });
        Ok(Encoder { child, free, full: Some(full), pending, writer: Some(writer), reader: Some(reader) })
    }

    pub fn pid(&self) -> u32 {
        self.child.id()
    }

    /// A buffer for the next frame; None while all are on their way to
    /// ffmpeg. An error means ffmpeg stopped: finish() says why.
    pub fn buffer(&self) -> Result<Option<Vec<u8>>, String> {
        match self.free.try_recv() {
            Ok(buffer) => Ok(Some(buffer)),
            Err(TryRecvError::Empty) => Ok(None),
            Err(TryRecvError::Disconnected) => Err("ffmpeg stopped".into()),
        }
    }

    pub fn submit(&self, frame: Vec<u8>, drawn: Instant) {
        if let Ok(mut list) = self.pending.lock() {
            list.push_back((drawn, Instant::now()));
        }
        if let Some(full) = &self.full {
            // Fails only when ffmpeg has gone: the next buffer() reports it.
            let _ = full.send(frame);
        }
    }

    /// Ends the stream and waits for the last frames; an error if ffmpeg failed.
    pub fn finish(mut self) -> Result<(), String> {
        self.full = None;
        let deadline = Instant::now() + Duration::from_secs(10);
        let status = loop {
            match self.child.try_wait() {
                Ok(Some(status)) => break Some(status),
                Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(5)),
                _ => {
                    self.kill();
                    break None;
                }
            }
        };
        let said = self.join().ok_or("the thread reading from ffmpeg crashed")?;
        match (status, said) {
            (_, Err(e)) => Err(e),
            (Some(status), Ok(said)) if status.success() => {
                if !said.is_empty() {
                    eprintln!("ffmpeg said: {}", said.trim());
                }
                Ok(())
            }
            (Some(status), Ok(said)) => Err(format!("ffmpeg failed ({status}): {}", said.trim())),
            (None, Ok(said)) => Err(format!("ffmpeg did not finish within 10 s: {}", said.trim())),
        }
    }

    fn kill(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }

    fn join(&mut self) -> Option<Result<String, String>> {
        if let Some(writer) = self.writer.take() {
            let _ = writer.join();
        }
        self.reader.take()?.join().ok()
    }
}

impl Drop for Encoder {
    /// Without finish(): stop at once, and leave no process behind.
    fn drop(&mut self) {
        if self.reader.is_some() {
            self.full = None;
            self.kill();
            self.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    /// A stand-in for ffmpeg: a shell script that ignores its arguments.
    fn fake(name: &str, script: &str) -> Settings {
        let path = std::env::temp_dir().join(format!("fake-ffmpeg-{}-{name}", std::process::id()));
        std::fs::write(&path, format!("#!/bin/sh\n{script}\n")).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        Settings { ffmpeg: path.to_string_lossy().into_owned(), ..Settings::new("libx264", 16, 16, 30) }
    }

    /// An encoded frame's bytes, and whether it is a keyframe.
    type Got = (Vec<u8>, bool);

    /// Submits `frames` frames as buffers come free; returns what came back,
    /// and how it ended.
    fn run(settings: &Settings, frames: usize) -> (Vec<Got>, Result<(), String>) {
        let units = Arc::new(Mutex::new(vec![]));
        let sink = Arc::clone(&units);
        let encoder = Encoder::start(settings, move |u| sink.lock().unwrap().push((u.data, u.key))).unwrap();
        let mut sent = 0;
        while sent < frames {
            match encoder.buffer() {
                Ok(Some(buffer)) => {
                    encoder.submit(buffer, Instant::now());
                    sent += 1;
                }
                Ok(None) => std::thread::sleep(Duration::from_millis(1)),
                Err(_) => break,
            }
        }
        let result = encoder.finish();
        let _ = std::fs::remove_file(&settings.ffmpeg);
        let units = std::mem::take(&mut *units.lock().unwrap());
        (units, result)
    }

    #[test]
    fn stats_lines() {
        assert_eq!(announced("unit K 1234"), Some((true, 1234)));
        assert_eq!(announced("unit N 7"), Some((false, 7)));
        for other in ["unit K", "unit X 7", "unit N 7 8", "unit N -1", "Error opening output"] {
            assert_eq!(announced(other), None, "{other}");
        }
    }

    #[test]
    fn frames_are_cut_at_the_announced_sizes() {
        let s = fake("ok", "head -c 768 >/dev/null; printf 'unit K 3\\n' >&2; printf abc; printf 'unit N 2\\n' >&2; printf de; cat >/dev/null");
        let (units, result) = run(&s, 2);
        assert_eq!(units, [(b"abc".to_vec(), true), (b"de".to_vec(), false)]);
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn a_size_announced_after_a_frame_larger_than_the_pipe() {
        let s = fake("late", "head -c 384 >/dev/null; head -c 300000 /dev/zero; printf 'unit K 300000\\n' >&2");
        let (units, result) = run(&s, 1);
        assert_eq!(units.iter().map(|u| u.0.len()).collect::<Vec<_>>(), [300_000]);
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn a_failure_reports_what_ffmpeg_said() {
        let (units, result) = run(&fake("fails", "echo 'no such device' >&2; exit 3"), 50);
        assert!(units.is_empty());
        let error = result.unwrap_err();
        assert!(error.contains("no such device") && error.contains('3'), "{error}");
    }

    #[test]
    fn dropping_it_stops_a_stuck_ffmpeg() {
        let s = fake("stuck", "exec sleep 60");
        let start = Instant::now();
        drop(Encoder::start(&s, |_| {}).unwrap());
        let _ = std::fs::remove_file(&s.ffmpeg);
        assert!(start.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn ffmpeg_arguments() {
        let args = Settings::new("h264_rkmpp", 1920, 1080, 30).arguments().join(" ");
        assert!(args.contains("-f rawvideo -pix_fmt nv12 -s 1920x1080 -r 30 -i pipe:0"), "{args}");
        assert!(args.contains("-c:v h264_rkmpp -rc_mode CBR -profile:v baseline"), "{args}");
        assert!(!Settings::new("libx264", 640, 360, 30).arguments().contains(&"-rc_mode".to_string()));
    }
}
