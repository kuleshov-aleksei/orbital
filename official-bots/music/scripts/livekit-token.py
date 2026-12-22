#!/usr/bin/env python3
"""Prints a LiveKit access token, valid for 10 minutes, for the `check` command:

    scripts/livekit-token.py ROOM IDENTITY

Signs with LIVEKIT_API_KEY and LIVEKIT_API_SECRET (default: the dev LiveKit's).
Use a made-up room name: this is not the Bot API and joins no Orbital room.
"""
import base64
import hashlib
import hmac
import json
import os
import sys
import time

if len(sys.argv) != 3:
    sys.exit(__doc__)
room, identity = sys.argv[1:]
key = os.environ.get("LIVEKIT_API_KEY") or "dev_key"
secret = os.environ.get("LIVEKIT_API_SECRET") or "this_is_a_development_secret_key_32chars"


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


now = int(time.time())
claims = {"iss": key, "sub": identity, "nbf": now - 10, "exp": now + 600, "video": {"room": room, "roomJoin": True}}
body = ".".join(b64(json.dumps(part).encode()) for part in ({"alg": "HS256", "typ": "JWT"}, claims))
print(f"{body}.{b64(hmac.new(secret.encode(), body.encode(), hashlib.sha256).digest())}")
