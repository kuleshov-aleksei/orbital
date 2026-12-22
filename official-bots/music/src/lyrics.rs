//! Timed lyrics for the visualizer, from NodeLink's /v4/loadlyrics (which asks
//! the providers enabled in its config: docs/specs/AUDIO_BOTS.md §4). Only
//! synced lyrics are kept, timed by word (Deezer, YouTube captions) or by line
//! (LRCLIB). Plain text is dropped: it can't follow the song.

use serde_json::Value;

#[derive(Clone, Debug, PartialEq)]
pub struct Word {
    pub text: String,
    /// Milliseconds from the start of the track.
    pub start: f64,
    pub end: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct Line {
    pub text: String,
    pub start: f64,
    pub end: f64,
    /// Empty when only lines are timed; otherwise they cover the line.
    pub words: Vec<Word>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Lyrics {
    pub by_word: bool,
    pub lines: Vec<Line>,
}

// Keeps a broken or hostile answer from flooding the drawing thread.
const MAX_LINES: usize = 600;
const MAX_WORDS_PER_LINE: usize = 60;
const MAX_TEXT: usize = 160;
/// A line without a duration, and nothing after it, stays this long.
const DEFAULT_LINE_MS: f64 = 5000.0;

/// A time in ms, as a number or its text.
fn number(v: &Value) -> Option<f64> {
    let n = match v {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) if s.starts_with(|c: char| c.is_ascii_digit()) => s.parse().ok()?,
        _ => return None,
    };
    (n.is_finite() && n >= 0.0).then_some(n)
}

/// The text with single spaces, cut to a sane length; None when nothing is left.
fn clean(v: &Value) -> Option<String> {
    let text = v.as_str()?.split_whitespace().collect::<Vec<_>>().join(" ");
    (!text.is_empty()).then(|| text.chars().take(MAX_TEXT).collect())
}

/// Providers send 0 for "unknown".
fn duration(v: &Value) -> Option<f64> {
    number(v).filter(|&d| d > 0.0)
}

struct Raw {
    text: String,
    start: f64,
    duration: Option<f64>,
    words: Vec<(String, f64, Option<f64>)>,
}

/// Synced lyrics from a loadlyrics answer, or None (none, unsynced, too few
/// lines, or not this song's). With the track's length, lyrics that run past
/// its end or stop before 40 % of it are dropped: a provider's fuzzy search can
/// answer with another song's (an hour-long mix got a three-minute song's).
pub fn parse(body: &Value, length_ms: u64) -> Option<Lyrics> {
    if body["loadType"] != "lyrics" || body["data"]["synced"] != true {
        return None;
    }
    let mut raw: Vec<Raw> = vec![];
    for l in body["data"]["lines"].as_array()?.iter().take(MAX_LINES * 2) {
        if l["kind"] == "instrumental" {
            continue;
        }
        let (Some(text), Some(start)) = (clean(&l["text"]), number(&l["time"])) else { continue };
        let mut words = vec![];
        for w in l["words"].as_array().into_iter().flatten().take(MAX_WORDS_PER_LINE) {
            let at = if w["timestamp"].is_null() { &w["time"] } else { &w["timestamp"] };
            if let (Some(text), Some(at)) = (clean(&w["text"]), number(at)) {
                words.push((text, at, duration(&w["duration"])));
            }
        }
        words.sort_by(|a, b| a.1.total_cmp(&b.1));
        raw.push(Raw { text, start, duration: duration(&l["duration"]), words });
    }
    raw.sort_by(|a, b| a.start.total_cmp(&b.start));
    let last = raw.last()?.start;
    let length = length_ms as f64;
    if length_ms > 0 && (last > length + 5000.0 || last < length * 0.4) {
        return None;
    }
    raw.truncate(MAX_LINES);
    if raw.len() < 2 {
        return None;
    }

    // Word timing only counts when it splits lines: a provider that gives one
    // "word" per line (manual YouTube captions) is line-timed.
    let by_word = raw.iter().filter(|l| l.words.len() >= 2).count() * 2 >= raw.len();
    let starts: Vec<f64> = raw.iter().map(|l| l.start).collect();
    let lines = raw.into_iter().enumerate().map(|(i, mut l)| {
        let next = starts.get(i + 1).copied();
        let mut end = l.duration.map_or(next.unwrap_or(l.start + DEFAULT_LINE_MS), |d| l.start + d);
        // Rolling captions overlap the next line: one line at a time.
        if let Some(next) = next.filter(|&n| n > l.start) {
            end = end.min(next);
        }
        if end <= l.start {
            end = l.start + 1.0;
        }
        if !by_word {
            return Line { text: l.text, start: l.start, end, words: vec![] };
        }
        if l.words.len() < 2 {
            l.words = vec![(l.text, l.start, None)];
        }
        let after: Vec<f64> = l.words.iter().skip(1).map(|w| w.1).chain([end]).collect();
        let words: Vec<Word> = l
            .words
            .into_iter()
            .zip(after)
            .map(|((text, start, duration), after)| Word { text, start, end: duration.map_or(after, |d| start + d).max(start + 1.0) })
            .collect();
        let text = words.iter().map(|w| w.text.as_str()).collect::<Vec<_>>().join(" ");
        Line { text, start: l.start, end, words }
    });
    Some(Lyrics { by_word, lines: lines.collect() })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn answer(lines: Value) -> Value {
        json!({ "loadType": "lyrics", "data": { "synced": true, "lines": lines, "provider": "test" } })
    }

    fn words(line: &Line) -> Vec<(&str, f64, f64)> {
        line.words.iter().map(|w| (w.text.as_str(), w.start, w.end)).collect()
    }

    #[test]
    fn word_timed_lyrics_keep_each_words_timing() {
        let l = parse(
            &answer(json!([
                { "time": 1000, "duration": 2000, "text": "hello there world", "words": [
                    { "text": "hello", "timestamp": 1000, "duration": 400 },
                    { "text": "there", "timestamp": 1500, "duration": 500 },
                    { "text": "world", "timestamp": 2200, "duration": 800 },
                ] },
                { "time": 4000, "duration": 1000, "text": "again now", "words": [
                    { "text": "again", "timestamp": 4000, "duration": 500 }, { "text": "now", "timestamp": 4500, "duration": 500 },
                ] },
            ])),
            0,
        )
        .unwrap();
        assert!(l.by_word);
        assert_eq!((l.lines[0].text.as_str(), l.lines[0].start, l.lines[0].end), ("hello there world", 1000.0, 3000.0));
        assert_eq!(words(&l.lines[0]), [("hello", 1000.0, 1400.0), ("there", 1500.0, 2000.0), ("world", 2200.0, 3000.0)]);
    }

    #[test]
    fn caption_words_end_where_the_next_starts() {
        let l = parse(
            &answer(json!([
                { "time": 0, "duration": 3000, "text": "one two", "words": [{ "text": "one", "timestamp": 0, "duration": 0 }, { "text": " two", "timestamp": 700, "duration": 0 }] },
                { "time": 2500, "duration": 2000, "text": "three four", "words": [{ "text": "three", "timestamp": 2500 }, { "text": " four", "time": 3000 }] },
            ])),
            0,
        )
        .unwrap();
        assert!(l.by_word);
        // The first line's 3000 ms overlaps the next line: cut at 2500.
        assert_eq!(l.lines[0].end, 2500.0);
        assert_eq!(words(&l.lines[0]), [("one", 0.0, 700.0), ("two", 700.0, 2500.0)]);
        assert_eq!(l.lines[1].words[1].end, 4500.0);
    }

    #[test]
    fn line_timed_lyrics_have_no_words() {
        let l = parse(
            &answer(json!([
                { "time": 12_340, "duration": 0, "text": "  first   line " },
                { "time": 15_000, "duration": 0, "text": "second line" },
                { "time": 18_000, "duration": 0, "text": "" },
                { "time": 20_000, "duration": 0, "text": "last line" },
            ])),
            0,
        )
        .unwrap();
        assert!(!l.by_word);
        let lines: Vec<_> = l.lines.iter().map(|x| (x.text.as_str(), x.start, x.end, x.words.len())).collect();
        assert_eq!(lines, [("first line", 12_340.0, 15_000.0, 0), ("second line", 15_000.0, 20_000.0, 0), ("last line", 20_000.0, 25_000.0, 0)]);
    }

    #[test]
    fn one_word_per_line_counts_as_line_timed() {
        let line = |t: u32, text: &str| json!({ "time": t, "duration": 1000, "text": text, "words": [{ "text": text, "timestamp": t }] });
        assert!(!parse(&answer(json!([line(0, "a b"), line(1000, "c d")])), 0).unwrap().by_word);
    }

    #[test]
    fn among_word_timed_lines_an_untimed_one_is_one_word() {
        let w = |t: &str, at: u32| json!({ "text": t, "timestamp": at, "duration": 100 });
        let l = parse(
            &answer(json!([
                { "time": 0, "duration": 1000, "text": "a b", "words": [w("a", 0), w("b", 500)] },
                { "time": 1000, "duration": 1000, "text": "untimed line" },
                { "time": 2000, "duration": 1000, "text": "c d", "words": [w("c", 2000), w("d", 2500)] },
            ])),
            0,
        )
        .unwrap();
        assert_eq!(words(&l.lines[1]), [("untimed line", 1000.0, 2000.0)]);
    }

    #[test]
    fn no_lyrics_unsynced_lyrics_errors_and_junk_are_none() {
        let two = json!([{ "time": 0, "text": "a" }, { "time": 0, "text": "b" }]);
        for junk in [
            json!({ "loadType": "empty", "data": {} }),
            json!({ "loadType": "lyrics", "data": { "synced": false, "lines": two } }),
            json!({ "loadType": "error", "data": { "message": "x" } }),
            json!(null),
            json!("lyrics"),
            answer(json!([{ "time": 0, "text": "only one" }])),
            answer(json!([{ "time": -5, "text": "a" }, { "time": "x", "text": "b" }, null, 7])),
            answer(json!([])),
        ] {
            assert_eq!(parse(&junk, 0), None, "{junk}");
        }
    }

    #[test]
    fn lines_are_sorted_without_instrumental_ones_and_text_times_are_read() {
        let l = parse(&answer(json!([{ "time": "3000", "text": "later" }, { "time": 1000, "text": "sooner" }, { "time": 2000, "text": "♪", "kind": "instrumental" }])), 0).unwrap();
        assert_eq!(l.lines.iter().map(|x| x.text.as_str()).collect::<Vec<_>>(), ["sooner", "later"]);
    }

    #[test]
    fn a_hostile_answer_is_capped() {
        let lines: Vec<Value> = (0..5000).map(|i| json!({ "time": i * 10, "text": "я".repeat(10_000) })).collect();
        let l = parse(&answer(json!(lines)), 0).unwrap();
        assert_eq!((l.lines.len(), l.lines[0].text.chars().count()), (600, 160));
    }

    #[test]
    fn lyrics_of_another_song_are_dropped() {
        let a = answer(json!([{ "time": 10_000, "text": "a" }, { "time": 150_000, "text": "b" }]));
        assert!(parse(&a, 200_000).is_some(), "a 200 s song with lyrics to 150 s");
        assert!(parse(&a, 3_600_000).is_none(), "an hour-long mix with 150 s of lyrics");
        assert!(parse(&a, 100_000).is_none(), "lyrics past the end");
        assert!(parse(&a, 0).is_some(), "length unknown: kept");
    }
}
