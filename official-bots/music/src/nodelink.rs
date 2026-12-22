//! NodeLink client (https://github.com/PerformanC/NodeLink), run unmodified in
//! its own container: search and links, raw PCM, and timed lyrics. See
//! docs/specs/AUDIO_BOTS.md.

use crate::lyrics::{self, Lyrics};
use crate::orbital::{http_client, http_error};
use futures_util::stream::BoxStream;
use futures_util::{StreamExt, TryStreamExt};
use reqwest::{Response, Url};
use serde::{Deserialize, Deserializer};
use serde_json::Value;
use std::time::Duration;

/// The PCM of loadstream?format=raw: 16-bit little-endian, interleaved.
pub const SAMPLE_RATE: u32 = 48_000;
pub const CHANNELS: u32 = 2;
pub const BYTES_PER_MS: usize = (SAMPLE_RATE * CHANNELS * 2 / 1000) as usize;

const LOOKUP_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Clone, Debug, Deserialize, PartialEq)]
pub struct Track {
    pub encoded: String,
    pub info: TrackInfo,
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct TrackInfo {
    pub title: String,
    pub author: String,
    /// Milliseconds; meaningless for streams.
    #[serde(deserialize_with = "milliseconds")]
    pub length: u64,
    pub is_stream: bool,
    pub uri: Option<String>,
}

/// Any number: live streams get lengths that don't fit an integer.
fn milliseconds<'de, D: Deserializer<'de>>(d: D) -> Result<u64, D::Error> {
    // `as` saturates.
    Ok(Option::<f64>::deserialize(d)?.unwrap_or(0.0) as u64)
}

#[derive(Clone, Debug)]
pub enum Loaded {
    Tracks { tracks: Vec<Track>, playlist: Option<String> },
    Empty,
    /// NodeLink can't play it, and why.
    Refused(String),
}

pub type Pcm = BoxStream<'static, Result<Vec<u8>, String>>;

/// Where songs come from (faked in tests).
pub trait Source: Send + Sync + 'static {
    fn load(&self, identifier: &str) -> impl Future<Output = Result<Loaded, String>> + Send;
    /// Opens the PCM of a track at a position.
    fn stream(&self, track: &Track, position_ms: u64) -> impl Future<Output = Result<Pcm, String>> + Send;
}

/// No `Debug`: it holds the password.
pub struct NodeLink {
    http: reqwest::Client,
    base: Url,
    password: String,
}

impl NodeLink {
    pub fn new(base: &str, password: String) -> Result<NodeLink, String> {
        let base = Url::parse(&format!("{}/v4/", base.trim_end_matches('/'))).map_err(|e| format!("NODELINK_URL: {e}"))?;
        Ok(NodeLink { http: http_client()?, base, password })
    }

    async fn get(&self, call: &str, query: &[(&str, &str)], timeout: Option<Duration>) -> Result<Response, String> {
        let mut url = self.base.join(call).map_err(|e| e.to_string())?;
        url.query_pairs_mut().extend_pairs(query);
        let mut request = self.http.get(url).header("Authorization", &self.password);
        if let Some(timeout) = timeout {
            request = request.timeout(timeout);
        }
        request.send().await.map_err(http_error)
    }

    /// Timed lyrics of a track, None when it has none.
    pub async fn lyrics(&self, track: &Track) -> Result<Option<Lyrics>, String> {
        let response = self.get("loadlyrics", &[("encodedTrack", &track.encoded)], Some(LOOKUP_TIMEOUT)).await?;
        if !response.status().is_success() {
            return Err(format!("loadlyrics {}", response.status().as_u16()));
        }
        let body: Value = response.json().await.map_err(http_error)?;
        Ok(lyrics::parse(&body, if track.info.is_stream { 0 } else { track.info.length }))
    }
}

impl Source for NodeLink {
    async fn load(&self, identifier: &str) -> Result<Loaded, String> {
        let response = self.get("loadtracks", &[("identifier", identifier)], Some(LOOKUP_TIMEOUT)).await?;
        if !response.status().is_success() {
            return Ok(Loaded::Refused(format!("NodeLink answered {}", response.status().as_u16())));
        }
        loaded(response.json().await.map_err(http_error)?)
    }

    async fn stream(&self, track: &Track, position_ms: u64) -> Result<Pcm, String> {
        let position = position_ms.to_string();
        let mut query = vec![("encodedTrack", track.encoded.as_str()), ("format", "raw")];
        if position_ms > 0 {
            query.push(("position", &position));
        }
        // No time limit: it lasts as long as the song.
        let response = self.get("loadstream", &query, None).await?;
        let status = response.status();
        if !status.is_success() {
            let text: String = response.text().await.unwrap_or_default().chars().take(200).collect();
            return Err(format!("loadstream {}: {text}", status.as_u16()));
        }
        Ok(response.bytes_stream().map_ok(|b| b.to_vec()).map_err(http_error).boxed())
    }
}

/// Reads a /v4/loadtracks answer.
fn loaded(mut body: Value) -> Result<Loaded, String> {
    let kind = body["loadType"].as_str().unwrap_or_default().to_string();
    let mut data = body["data"].take();
    let read = |v: Value| serde_json::from_value::<Vec<Track>>(v).map_err(|e| format!("can't read NodeLink's tracks: {e}"));
    let (tracks, playlist) = match kind.as_str() {
        "track" => (read(Value::Array(vec![data]))?, None),
        "search" => (read(data)?, None),
        "playlist" => {
            let name = data["info"]["name"].as_str().unwrap_or("a playlist").to_string();
            (read(data["tracks"].take())?, Some(name))
        }
        "empty" => (vec![], None),
        _ => return Ok(Loaded::Refused(data["message"].as_str().unwrap_or("could not load it").into())),
    };
    Ok(if tracks.is_empty() { Loaded::Empty } else { Loaded::Tracks { tracks, playlist } })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn answers_of_loadtracks() {
        let track = |title: &str| json!({ "encoded": "QAAAjQ", "info": { "title": title, "author": "A", "length": 1000, "isStream": false, "uri": null, "isrc": 1 } });
        let read = |kind: &str, data: Value| loaded(json!({ "loadType": kind, "data": data }));
        let Ok(Loaded::Tracks { tracks, playlist: None }) = read("search", json!([track("a"), track("b")])) else { panic!() };
        assert_eq!((tracks.len(), tracks[1].info.title.as_str(), tracks[1].info.length), (2, "b", 1000));
        assert!(matches!(read("track", track("a")), Ok(Loaded::Tracks { tracks, playlist: None }) if tracks.len() == 1));
        let list = json!({ "info": { "name": "Mix" }, "tracks": [track("a")] });
        assert!(matches!(read("playlist", list), Ok(Loaded::Tracks { playlist: Some(name), .. }) if name == "Mix"));
        assert!(matches!(read("search", json!([])), Ok(Loaded::Empty)));
        assert!(matches!(read("empty", json!({})), Ok(Loaded::Empty)));
        assert!(matches!(read("error", json!({ "message": "private video" })), Ok(Loaded::Refused(m)) if m == "private video"));
        assert!(read("track", json!({ "info": {} })).is_err());
        let live = json!({ "encoded": "x", "info": { "title": "radio", "length": 9.3e18, "isStream": true } });
        assert!(matches!(read("track", live), Ok(Loaded::Tracks { tracks, .. }) if tracks[0].info.is_stream));
    }
}
