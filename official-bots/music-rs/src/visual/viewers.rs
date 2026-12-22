//! Who watches the bot's screen share. LiveKit doesn't tell a publisher who
//! subscribed, but Orbital clients do: on "watch" and "stop watching" a viewer
//! sends a data message
//!   {type: "screen_viewer", action: "join" | "leave", sharerId, trackSid}
//! (frontend/src/services/screenViewers.ts, docs/specs/AUDIO_BOTS.md §6a).
//! Viewers drop their subscription when the share ends, so each new one starts
//! with nobody watching.

use serde::Deserialize;
use std::collections::HashMap;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Message {
    #[serde(rename = "type")]
    kind: String,
    action: String,
    sharer_id: String,
    track_sid: Option<String>,
}

pub struct Viewers {
    /// The bot's own identity.
    own: String,
    /// Each viewer, with the track they named.
    watching: HashMap<String, Option<String>>,
}

impl Viewers {
    pub fn new(own: String) -> Viewers {
        Viewers { own, watching: HashMap::new() }
    }

    /// A data packet. `sender` is the identity LiveKit reports, never one from
    /// the message.
    pub fn data(&mut self, payload: &[u8], sender: Option<&str>) {
        let (Some(sender), Ok(m)) = (sender, serde_json::from_slice::<Message>(payload)) else { return };
        if m.kind != "screen_viewer" || m.sharer_id != self.own {
            return;
        }
        match m.action.as_str() {
            "join" => drop(self.watching.insert(sender.into(), m.track_sid)),
            // One about an older share doesn't end the current one.
            "leave" if m.track_sid.is_none() || self.watching.get(sender).is_some_and(|sid| sid.is_none() || *sid == m.track_sid) => self.left(sender),
            _ => {}
        }
    }

    /// Someone left the room: no "leave" comes when a tab dies.
    pub fn left(&mut self, identity: &str) {
        self.watching.remove(identity);
    }

    /// How many watch this track. Messages can come before the bot itself
    /// learns the track's id, so it is only looked at here.
    pub fn count(&self, track: &str) -> usize {
        self.watching.values().filter(|sid| sid.as_deref().is_none_or(|sid| sid == track)).count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fakes::{ALICE, BOB, BOT};
    use serde_json::{Value, json};

    fn message(action: &str, sharer: &str, sid: Option<&str>) -> Value {
        json!({ "type": "screen_viewer", "action": action, "sharerId": sharer, "trackSid": sid })
    }

    fn send(v: &mut Viewers, m: &Value, sender: Option<&str>) -> usize {
        v.data(m.to_string().as_bytes(), sender);
        v.count("TR_1")
    }

    #[test]
    fn joins_leaves_and_lost_tabs() {
        let mut v = Viewers::new(BOT.into());
        assert_eq!(send(&mut v, &message("join", BOT, Some("TR_1")), Some(ALICE)), 1);
        assert_eq!(send(&mut v, &message("join", BOT, Some("TR_1")), Some(ALICE)), 1, "twice is once");
        assert_eq!(send(&mut v, &message("join", BOT, None), Some(BOB)), 2);
        assert_eq!(send(&mut v, &message("leave", BOT, Some("TR_1")), Some(ALICE)), 1);
        v.left(BOB);
        assert_eq!(v.count("TR_1"), 0);
    }

    #[test]
    fn other_shares_and_junk_dont_count() {
        let mut v = Viewers::new(BOT.into());
        assert_eq!(send(&mut v, &message("join", ALICE, Some("TR_1")), Some(BOB)), 0, "someone else's share");
        assert_eq!(send(&mut v, &message("join", BOT, Some("TR_old")), Some(BOB)), 0, "an older share of ours");
        assert_eq!(send(&mut v, &message("join", BOT, Some("TR_1")), None), 0, "no sender");
        assert_eq!(send(&mut v, &message("join", BOT, Some("TR_1")), Some(ALICE)), 1);
        assert_eq!(send(&mut v, &message("leave", BOT, Some("TR_old")), Some(ALICE)), 1, "a late leave of an older share");
        for junk in [json!(null), json!([1]), json!({ "type": "chat" }), json!({ "type": "screen_viewer", "action": 5 })] {
            assert_eq!(send(&mut v, &junk, Some(BOB)), 1);
        }
        v.data(b"\xff{", Some(BOB));
        assert_eq!(v.count("TR_1"), 1);
    }
}
