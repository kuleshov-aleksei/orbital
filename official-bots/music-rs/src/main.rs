//! Official Orbital music bot. So far only its two test commands (README.md).

mod bench;
mod check;
mod visual;

const USAGE: &str = "usage: orbital-bot-music bench [OPTIONS]            how fast this machine draws and encodes
       orbital-bot-music check publish|listen    send test video and sound through LiveKit, or measure it";

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let result = match args.split_first() {
        Some((command, rest)) if command == "bench" => bench::run(rest),
        Some((command, rest)) if command == "check" => check::run(rest),
        _ => Err(USAGE.into()),
    };
    if let Err(e) = result {
        eprintln!("error: {e}");
        std::process::exit(1);
    }
}
