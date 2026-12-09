#!/usr/bin/env python3
"""Publish deploy/dist-static/ to https://tailguard.beacon.host via beacon.host API.

Auth: API key from ~/.config/beacon/config.json ({"apiKey": "chk_..."}, chmod 600)
or BEACON_API_KEY env. Never prints the key. No browser login / email code needed.
"""
import json
import os
import sys
import urllib.request
import uuid

SLUG = "tailguard"
DIST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dist-static")


def load_key() -> str:
    key = os.environ.get("BEACON_API_KEY")
    if key:
        return key
    cfg = os.path.expanduser("~/.config/beacon/config.json")
    with open(cfg) as fh:
        return json.load(fh)["apiKey"]


def main() -> int:
    files = sorted(f for f in os.listdir(DIST) if os.path.isfile(os.path.join(DIST, f)))
    if "index.html" not in files:
        print("ERR index.html missing in", DIST)
        return 1
    boundary = "----tailguard" + uuid.uuid4().hex
    body = b""
    for name in files:
        ctype = "text/html; charset=utf-8" if name.endswith(".html") else "application/json"
        body += (
            f"--{boundary}\r\n"
            f'Content-Disposition: form-data; name="file"; filename="{name}"\r\n'
            f"Content-Type: {ctype}\r\n\r\n"
        ).encode() + open(os.path.join(DIST, name), "rb").read() + b"\r\n"
    body += f"--{boundary}--\r\n".encode()
    req = urllib.request.Request(
        f"https://beacon.host/v1/publish?slug={SLUG}",
        data=body,
        headers={
            "Authorization": "Bearer " + load_key(),
            "X-Beacon-Client": "muse/1",
            "Content-Type": "multipart/form-data; boundary=" + boundary,
        },
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.load(resp)
    print(resp.status, data.get("url"), "version", data.get("versionId"),
          "files", data.get("fileCount"), "expires", data.get("expiresAt"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
