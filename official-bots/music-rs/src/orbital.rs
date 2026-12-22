//! Orbital Bot API v1 client: the gateway (events) and REST (actions).
//!
//! The token goes in the identify frame and the Authorization header only,
//! never in a log line or a URL. `Orbital` has no `Debug`, so it can't be
//! printed by accident.

use crate::log::log;
use futures_util::{SinkExt, StreamExt};
use reqwest::{Method, Url};
use serde::de::{DeserializeOwned, IgnoredAny};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fmt;
use std::hash::{BuildHasher, Hasher, RandomState};
use std::sync::Mutex;
use std::time::Duration;
use tokio::time::{Instant, interval_at, sleep, timeout};
use tokio_tungstenite::connect_async;
use tokio_tungstenite::tungstenite::Message as Ws;

/// Close codes after which reconnecting can't help.
const FATAL_CLOSE_CODES: [u16; 7] = [4001, 4002, 4003, 4004, 4010, 4011, 4012];
/// How a connection that ended without a close frame counts.
const NO_CLOSE_FRAME: u16 = 1006;

#[derive(Clone, Debug, Deserialize)]
pub struct Room {
    pub id: String,
    #[serde(rename = "type", default)]
    pub kind: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct User {
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub is_bot: bool,
}

#[derive(Clone, Debug, Deserialize)]
pub struct Ready {
    pub session_id: String,
    pub bot_user: User,
    #[serde(default)]
    pub granted_intents: Option<Vec<String>>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct CommandOption {
    pub name: String,
    #[serde(default)]
    pub value: Value,
}

#[derive(Clone, Deserialize)]
pub struct Interaction {
    pub id: String,
    pub token: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(default)]
    pub room_id: String,
    pub user: User,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub options: Option<Vec<CommandOption>>,
}

impl Interaction {
    /// A text option of the command, trimmed; empty when it is missing.
    pub fn text(&self, name: &str) -> &str {
        let option = self.options.iter().flatten().find(|o| o.name == name);
        option.and_then(|o| o.value.as_str()).unwrap_or_default().trim()
    }
}

#[derive(Clone, Debug, Default, Deserialize)]
pub struct VoiceStateUpdate {
    pub user_id: String,
    #[serde(default)]
    pub room_id: Option<String>,
    #[serde(default)]
    pub prev_room_id: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
pub struct VoiceState {
    pub user_id: String,
}

/// Where and with which token to join LiveKit.
#[derive(Clone, Deserialize)]
pub struct VoiceConnection {
    pub url: String,
    pub token: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Message {
    pub content: String,
    /// Only the person who used the command sees it.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub ephemeral: bool,
}

/// The first answer to an interaction, due within 3 s.
#[derive(Clone, Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Answer {
    /// The real answer follows as a follow-up.
    Defer,
    Reply(Message),
}

#[derive(Clone, Debug)]
pub enum Error {
    /// The server refused: its HTTP status and error code.
    Api { status: u16, code: String, message: String },
    /// No answer, or one we can't read.
    Other(String),
}

impl Error {
    pub fn status(&self) -> Option<u16> {
        match self {
            Error::Api { status, .. } => Some(*status),
            Error::Other(_) => None,
        }
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Api { status, code, message } => write!(f, "{status} {code}: {message}"),
            Error::Other(text) => f.write_str(text),
        }
    }
}

impl From<String> for Error {
    fn from(text: String) -> Error {
        Error::Other(text)
    }
}

/// An HTTP error with its cause, which reqwest's own text leaves out, and
/// without the URL.
pub fn http_error(e: reqwest::Error) -> String {
    let e = e.without_url();
    let mut text = e.to_string();
    let mut cause = std::error::Error::source(&e);
    while let Some(c) = cause {
        text = format!("{text}: {c}");
        cause = c.source();
    }
    text
}

/// An HTTP client for our own services: direct, whatever the proxy variables say.
pub fn http_client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder().no_proxy().connect_timeout(Duration::from_secs(10)).build().map_err(http_error)
}

/// What happens on the gateway.
pub enum Event {
    Ready(Ready),
    /// The connection is gone. A new one follows, unless the code was fatal.
    Closed,
    Interaction(Interaction),
    VoiceState(VoiceStateUpdate),
}

#[derive(Deserialize)]
struct Frame {
    op: String,
    #[serde(default)]
    t: Option<String>,
    #[serde(default)]
    d: Value,
}

pub struct Orbital {
    http: reqwest::Client,
    /// `<base>/api/bot/v1`
    api: Url,
    token: String,
    intents: &'static [&'static str],
    version: String,
    /// The gateway session, while there is one.
    session: Mutex<Option<String>>,
}

impl Orbital {
    pub fn new(base: &str, token: String, intents: &'static [&'static str], version: String) -> Result<Orbital, String> {
        let api = format!("{}/api/bot/v1", base.trim_end_matches('/'));
        let api = Url::parse(&api).map_err(|e| format!("ORBITAL_URL: {e}"))?;
        if !matches!(api.scheme(), "http" | "https") {
            return Err("ORBITAL_URL must be http:// or https://".into());
        }
        Ok(Orbital { http: http_client()?, api, token, intents, version, session: Mutex::default() })
    }

    // ---- gateway ------------------------------------------------------------

    /// Keeps the gateway connected, with backoff. Returns the close code when
    /// it was fatal.
    pub async fn run(&self, on_event: impl Fn(Event)) -> u16 {
        let mut attempt = 0;
        loop {
            let (code, reason) = self.connection(&on_event, &mut attempt).await;
            self.set_session(None);
            on_event(Event::Closed);
            if FATAL_CLOSE_CODES.contains(&code) {
                log!("gateway closed with {code} ({reason}): not reconnecting; fix the bot in Orbital, then restart it");
                return code;
            }
            // One identify per 5 s per bot: never come back sooner.
            let delay = Duration::from_millis((5500u64 << attempt).min(30_000) + random() % 1000);
            attempt = (attempt + 1).min(4);
            log!("gateway closed with {code} ({reason}); reconnecting in {} s", delay.as_secs());
            sleep(delay).await;
        }
    }

    /// One gateway connection, to its end: the close code and reason.
    async fn connection(&self, on_event: &impl Fn(Event), attempt: &mut u32) -> (u16, String) {
        let mut url = format!("{}/gateway?v=1", self.api);
        // http -> ws, https -> wss
        url.replace_range(..4, "ws");
        let mut ws = match timeout(Duration::from_secs(15), connect_async(url)).await {
            Ok(Ok((ws, _))) => ws,
            Ok(Err(e)) => return (NO_CLOSE_FRAME, e.to_string()),
            Err(_) => return (NO_CLOSE_FRAME, "no answer".into()),
        };
        // Until hello says how often to send a heartbeat: the time to wait for it.
        let mut every = Duration::from_secs(30);
        let mut beat = interval_at(Instant::now() + every, every);
        let mut identified = false;
        let mut heard = false;
        loop {
            let message = tokio::select! {
                message = ws.next() => message,
                _ = beat.tick() => {
                    // Nothing (not even the last heartbeat_ack) since the
                    // previous heartbeat: the link is dead.
                    if !heard {
                        return (NO_CLOSE_FRAME, "no answer since the last heartbeat".into());
                    }
                    heard = false;
                    if identified && let Err(e) = ws.send(op("heartbeat", &json!({}))).await {
                        return (NO_CLOSE_FRAME, e.to_string());
                    }
                    continue;
                }
            };
            heard = true;
            let text = match message {
                Some(Ok(Ws::Text(text))) => text,
                Some(Ok(Ws::Close(frame))) => {
                    // Lets the library answer the close.
                    let _ = timeout(Duration::from_secs(1), ws.next()).await;
                    return frame.map_or((NO_CLOSE_FRAME, String::new()), |f| (f.code.into(), f.reason.to_string()));
                }
                Some(Ok(_)) => continue,
                Some(Err(e)) => return (NO_CLOSE_FRAME, e.to_string()),
                None => return (NO_CLOSE_FRAME, "connection lost".into()),
            };
            let Ok(frame) = serde_json::from_str::<Frame>(&text) else { continue };
            match frame.op.as_str() {
                "hello" => {
                    every = Duration::from_millis(frame.d["heartbeat_interval_ms"].as_u64().unwrap_or(30_000).max(1000));
                    beat = interval_at(Instant::now() + every, every);
                    let client = json!({ "name": "orbital-bot-music", "version": self.version });
                    let identify = json!({ "token": self.token, "intents": self.intents, "client": client });
                    if let Err(e) = ws.send(op("identify", &identify)).await {
                        return (NO_CLOSE_FRAME, e.to_string());
                    }
                    identified = true;
                }
                "ready" => match serde_json::from_value::<Ready>(frame.d) {
                    Ok(ready) => {
                        *attempt = 0;
                        self.set_session(Some(ready.session_id.clone()));
                        let intents = ready.granted_intents.as_deref().unwrap_or_default().join(",");
                        log!("ready as {}, intents {}", ready.bot_user.name, if intents.is_empty() { "none" } else { &intents });
                        on_event(Event::Ready(ready));
                    }
                    Err(e) => return (NO_CLOSE_FRAME, format!("can't read ready: {e}")),
                },
                "dispatch" => match dispatch(frame.t.as_deref(), frame.d) {
                    Ok(Some(event)) => on_event(event),
                    Ok(None) => {}
                    Err(e) => log!("can't read a {} event: {e}", frame.t.unwrap_or_default()),
                },
                "reconnect" => {
                    let _ = timeout(Duration::from_secs(1), ws.close(None)).await;
                    return (NO_CLOSE_FRAME, "the server asked to reconnect".into());
                }
                // heartbeat_ack, and ops newer than this client.
                _ => {}
            }
        }
    }

    fn set_session(&self, session: Option<String>) {
        *self.session.lock().unwrap() = session;
    }

    fn session(&self) -> Option<String> {
        self.session.lock().unwrap().clone()
    }

    // ---- REST -----------------------------------------------------------------

    /// Calls the API; None for an empty or null answer. Retries 429s (up to 3
    /// times, after retry_after_ms, with the same Idempotency-Key).
    async fn rest<T: DeserializeOwned>(&self, method: Method, path: &[&str], body: Option<Value>, once: bool) -> Result<Option<T>, Error> {
        let mut url = self.api.clone();
        // Escapes each part.
        url.path_segments_mut().map_err(|()| "ORBITAL_URL can't have a path".to_string())?.extend(path);
        let key = once.then(|| format!("{:016x}{:016x}", random(), random()));
        let mut attempt = 0;
        loop {
            let mut request = self.http.request(method.clone(), url.clone()).timeout(Duration::from_secs(15));
            request = request.header("Authorization", format!("Bot {}", self.token));
            if let Some(body) = &body {
                request = request.json(body);
            }
            if let Some(key) = &key {
                request = request.header("Idempotency-Key", key);
            }
            let response = request.send().await.map_err(http_error)?;
            let status = response.status();
            let text = response.bytes().await.map_err(http_error)?;
            if status.is_success() {
                if text.is_empty() {
                    return Ok(None);
                }
                return serde_json::from_slice(&text).map_err(|e| Error::Other(format!("can't read the answer: {e}")));
            }
            let body: Value = serde_json::from_slice(&text).unwrap_or_default();
            if status.as_u16() == 429 && attempt < 3 {
                attempt += 1;
                sleep(Duration::from_millis(body["retry_after_ms"].as_u64().unwrap_or(1000))).await;
                continue;
            }
            let word = |name: &str| body[name].as_str().unwrap_or_default().to_string();
            return Err(Error::Api { status: status.as_u16(), code: word("code"), message: word("message") });
        }
    }

    async fn act(&self, method: Method, path: &[&str], body: Option<Value>, once: bool) -> Result<(), Error> {
        self.rest::<IgnoredAny>(method, path, body, once).await.map(|_| ())
    }

    /// Replaces the slash commands. Retries network errors, 408, 429 and 5xx
    /// until the gateway session ends.
    pub async fn register_commands(&self, commands: Value) {
        let session = self.session();
        for attempt in 0.. {
            let Err(e) = self.act(Method::PUT, &["commands"], Some(commands.clone()), false).await else { return };
            if e.status().is_some_and(|s| s != 408 && s != 429 && s < 500) {
                log!("commands rejected: {e}");
                return;
            }
            sleep(Duration::from_millis((1000u64 << attempt.min(5)).min(30_000))).await;
            if self.session() != session {
                return;
            }
        }
    }
}

/// What the commands need from Orbital (faked in tests).
pub trait Api: Send + Sync + 'static {
    fn answer(&self, i: &Interaction, answer: Answer) -> impl Future<Output = Result<(), Error>> + Send;
    fn follow_up(&self, i: &Interaction, message: Message) -> impl Future<Output = Result<(), Error>> + Send;
    fn send_message(&self, room: &str, message: Message) -> impl Future<Output = Result<(), Error>> + Send;
    fn rooms(&self) -> impl Future<Output = Result<Vec<Room>, Error>> + Send;
    fn voice_states(&self, room: &str) -> impl Future<Output = Result<Vec<VoiceState>, Error>> + Send;
    fn user(&self, id: &str) -> impl Future<Output = Result<User, Error>> + Send;
}

/// What the voice connection needs from Orbital (faked in tests).
pub trait VoiceApi: Send + Sync + 'static {
    fn join_voice(&self, room: &str) -> impl Future<Output = Result<VoiceConnection, Error>> + Send;
    fn leave_voice(&self, room: &str) -> impl Future<Output = Result<(), Error>> + Send;
}

impl Api for Orbital {
    async fn answer(&self, i: &Interaction, answer: Answer) -> Result<(), Error> {
        self.act(Method::POST, &["interactions", &i.id, &i.token, "callback"], Some(json!(answer)), false).await
    }

    async fn follow_up(&self, i: &Interaction, message: Message) -> Result<(), Error> {
        self.act(Method::POST, &["interactions", &i.token, "followups"], Some(json!(message)), true).await
    }

    async fn send_message(&self, room: &str, message: Message) -> Result<(), Error> {
        self.act(Method::POST, &["rooms", room, "messages"], Some(json!(message)), true).await
    }

    async fn rooms(&self) -> Result<Vec<Room>, Error> {
        Ok(self.rest(Method::GET, &["rooms"], None, false).await?.unwrap_or_default())
    }

    async fn voice_states(&self, room: &str) -> Result<Vec<VoiceState>, Error> {
        Ok(self.rest(Method::GET, &["rooms", room, "voice-states"], None, false).await?.unwrap_or_default())
    }

    async fn user(&self, id: &str) -> Result<User, Error> {
        self.rest(Method::GET, &["users", id], None, false).await?.ok_or_else(|| Error::Other("no user in the answer".into()))
    }
}

impl VoiceApi for Orbital {
    async fn join_voice(&self, room: &str) -> Result<VoiceConnection, Error> {
        let answer = self.rest(Method::POST, &["rooms", room, "voice"], Some(json!({})), false).await?;
        answer.ok_or_else(|| Error::Other("no voice connection in the answer".into()))
    }

    async fn leave_voice(&self, room: &str) -> Result<(), Error> {
        self.act(Method::DELETE, &["rooms", room, "voice"], None, false).await
    }
}

fn op(op: &str, d: &Value) -> Ws {
    Ws::text(json!({ "op": op, "d": d }).to_string())
}

/// The events the bot handles; None for others.
fn dispatch(name: Option<&str>, data: Value) -> Result<Option<Event>, serde_json::Error> {
    Ok(match name {
        Some("interaction_create") => Some(Event::Interaction(serde_json::from_value(data)?)),
        Some("voice_state_update") => Some(Event::VoiceState(serde_json::from_value(data)?)),
        _ => None,
    })
}

/// A random number, good enough for jitter and idempotency keys.
pub fn random() -> u64 {
    RandomState::new().build_hasher().finish()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::Arc;

    const TOKEN: &str = "orb_bot_secret";
    const ROOM: &str = "20261110145113MiTbtB";
    const USER: &str = "qkUrdzLDoqslx8EEy2cM7Q==";

    /// An HTTP server that gives one answer per request; returns the requests.
    fn serve(answers: Vec<(u16, &'static str)>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let served = std::thread::spawn(move || {
            let mut requests = vec![];
            for (status, body) in answers {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = String::new();
                let mut piece = [0; 4096];
                loop {
                    let n = stream.read(&mut piece).unwrap();
                    request.push_str(&String::from_utf8_lossy(&piece[..n]));
                    let Some((head, sent)) = request.split_once("\r\n\r\n") else { continue };
                    let length = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length: ")?.parse().ok());
                    if sent.len() >= length.unwrap_or(0) {
                        break;
                    }
                }
                requests.push(request);
                write!(stream, "HTTP/1.1 {status} X\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
            requests
        });
        (base, served)
    }

    fn orbital(base: &str) -> Orbital {
        Orbital::new(base, TOKEN.into(), &["interactions", "voice_states"], "test".into()).unwrap()
    }

    #[tokio::test]
    async fn retries_429_with_the_same_idempotency_key() {
        let (base, served) = serve(vec![(429, r#"{"code":"rate_limited","retry_after_ms":5}"#), (201, r#"{"id":"m1"}"#)]);
        orbital(&base).send_message(ROOM, Message { content: "hi".into(), ephemeral: false }).await.unwrap();
        let requests = served.join().unwrap();
        assert!(requests[0].starts_with(&format!("POST /api/bot/v1/rooms/{ROOM}/messages ")), "{}", requests[0]);
        assert!(requests[0].ends_with(r#"{"content":"hi"}"#), "{}", requests[0]);
        let key = |r: &str| r.lines().find(|l| l.to_lowercase().starts_with("idempotency-key")).unwrap().to_string();
        assert_eq!(key(&requests[0]), key(&requests[1]));
    }

    #[tokio::test]
    async fn errors_carry_the_status_and_code_but_never_the_token() {
        let (base, served) = serve(vec![(403, r#"{"code":"forbidden","message":"missing connect"}"#), (200, "null")]);
        let api = orbital(&base);
        let error = api.join_voice(ROOM).await.err().unwrap();
        assert_eq!((error.status(), error.to_string()), (Some(403), "403 forbidden: missing connect".into()));
        assert!(api.voice_states(ROOM).await.unwrap().is_empty(), "null is an empty list");
        assert!(served.join().unwrap()[0].contains(&format!("Bot {TOKEN}")));
        let error = orbital("http://127.0.0.1:1").user(USER).await.err().unwrap().to_string();
        assert!(!error.contains(TOKEN) && !error.contains("127.0.0.1:1/"), "{error}");
    }

    #[test]
    fn answers_as_the_api_expects_them() {
        let message = |ephemeral| Message { content: "x".into(), ephemeral };
        assert_eq!(json!(Answer::Defer), json!({ "type": "defer" }));
        assert_eq!(json!(Answer::Reply(message(true))), json!({ "type": "reply", "content": "x", "ephemeral": true }));
        assert_eq!(json!(message(false)), json!({ "content": "x" }));
    }

    /// A gateway: says hello, reads identify, sends `frames`, closes with `code`.
    async fn gateway(frames: Vec<Value>, code: u16) -> (String, tokio::task::JoinHandle<Value>) {
        use tokio_tungstenite::tungstenite::protocol::CloseFrame;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            let (stream, _) = listener.accept().await.unwrap();
            let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
            ws.send(op("hello", &json!({ "heartbeat_interval_ms": 30_000 }))).await.unwrap();
            let identify = ws.next().await.unwrap().unwrap().into_text().unwrap();
            for frame in frames {
                ws.send(Ws::text(frame.to_string())).await.unwrap();
            }
            ws.close(Some(CloseFrame { code: code.into(), reason: "bye".into() })).await.unwrap();
            while let Some(Ok(_)) = ws.next().await {}
            serde_json::from_str(&identify).unwrap()
        });
        (base, task)
    }

    #[tokio::test]
    async fn identifies_dispatches_events_and_stops_on_a_fatal_code() {
        let interaction = json!({
            "id": "i1", "token": "t1", "type": "command", "room_id": ROOM, "user": { "id": USER, "name": "Alice" },
            "command": "play", "options": [{ "name": "query", "type": "string", "value": " lofi " }],
        });
        let frames = vec![
            json!({ "op": "ready", "d": { "session_id": "s1", "bot_user": { "id": "b", "name": "Music" }, "server": {}, "granted_intents": null } }),
            json!({ "op": "dispatch", "t": "interaction_create", "d": interaction }),
            json!({ "op": "dispatch", "t": "voice_state_update", "d": { "user_id": USER, "room_id": null, "prev_room_id": ROOM } }),
            json!({ "op": "dispatch", "t": "voice_state_update", "d": { "nonsense": 1 } }),
            json!({ "op": "dispatch", "t": "something_new", "d": {} }),
            json!({ "op": "something_new" }),
        ];
        let (base, task) = gateway(frames, 4004).await;
        let seen = Arc::new(Mutex::new(vec![]));
        let code = orbital(&base)
            .run(|event| {
                seen.lock().unwrap().push(match event {
                    Event::Ready(r) => format!("ready {}", r.bot_user.name),
                    Event::Closed => "closed".into(),
                    Event::Interaction(i) => format!("{} {}", i.command.clone().unwrap(), i.text("query")),
                    Event::VoiceState(u) => format!("{:?} -> {:?}", u.prev_room_id, u.room_id),
                });
            })
            .await;
        assert_eq!(code, 4004);
        assert_eq!(*seen.lock().unwrap(), ["ready Music", "play lofi", &format!("Some({ROOM:?}) -> None"), "closed"]);
        let identify = task.await.unwrap();
        assert_eq!(identify["op"], "identify");
        assert_eq!(identify["d"]["token"], TOKEN);
        assert_eq!(identify["d"]["intents"], json!(["interactions", "voice_states"]));
    }

    #[tokio::test]
    async fn a_wss_address_that_does_not_answer_is_an_error_not_a_panic() {
        let bot = orbital("https://127.0.0.1:1");
        assert_eq!(bot.connection(&|_| {}, &mut 0).await.0, NO_CLOSE_FRAME);
        // As far as TLS: something listens, but doesn't speak it.
        let (base, _served) = serve(vec![]);
        let bot = orbital(&base.replace("http", "https"));
        assert_eq!(bot.connection(&|_| {}, &mut 0).await.0, NO_CLOSE_FRAME);
    }
}
