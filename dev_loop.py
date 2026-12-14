#!/usr/bin/env python3
"""Closed-loop dev driver for Claude Desktop Mods (no restart needed).

Usage:
  python3 dev_loop.py reload [mod-id]  # Hot-reload all mods, or incrementally reload a single mod
  python3 dev_loop.py verify           # Read live DOM & React Fiber status state from Claude into JSON
  python3 dev_loop.py all [mod-id]     # Run reload (full or single mod), then verify
"""
import ctypes
import json
import os
import subprocess
import sys
import time
from pathlib import Path

LOG_PATH = Path.home() / "Library/Logs/Claude Desktop Mods.log"
VERIFY_PATH = Path("/tmp/cdm-verify.json")
IMPORT_IN_PATH = Path("/tmp/cdm-topic-import.json")
IMPORT_ACK_PATH = Path("/tmp/cdm-topic-import-ack.json")
NOTIF_RELOAD = "local.claude-desktop-mods.hot-reload"
NOTIF_VERIFY = "local.claude-desktop-mods.verify"
NOTIF_IMPORT_TOPICS = "local.claude-desktop-mods.import-topics"


def post_distributed_notification(name: str, obj: str | None = None) -> None:
    cf = ctypes.CDLL("/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation")
    cf.CFNotificationCenterGetDistributedCenter.restype = ctypes.c_void_p
    cf.CFStringCreateWithCString.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint32]
    cf.CFStringCreateWithCString.restype = ctypes.c_void_p
    cf.CFNotificationCenterPostNotification.argtypes = [
        ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_bool
    ]
    cf.CFRelease.argtypes = [ctypes.c_void_p]

    center = cf.CFNotificationCenterGetDistributedCenter()
    kCFStringEncodingUTF8 = 0x08000100
    cf_name = cf.CFStringCreateWithCString(None, name.encode("utf-8"), kCFStringEncodingUTF8)
    cf_obj = cf.CFStringCreateWithCString(None, obj.encode("utf-8"), kCFStringEncodingUTF8) if obj else None
    cf.CFNotificationCenterPostNotification(center, cf_name, cf_obj, None, True)
    cf.CFRelease(cf_name)
    if cf_obj:
        cf.CFRelease(cf_obj)


def ensure_app_running() -> None:
    r = subprocess.run(["pgrep", "-x", "ClaudeDesktopMods"], capture_output=True)
    if r.returncode != 0:
        sys.exit("Claude Desktop Mods.app is not running. Launch it first.")


def run_reload(mod_id: str | None = None, timeout: float = 25.0) -> str:
    ensure_app_running()
    before_size = LOG_PATH.stat().st_size if LOG_PATH.exists() else 0
    post_distributed_notification(NOTIF_RELOAD, mod_id)
    deadline = time.time() + timeout
    while time.time() < deadline:
        if LOG_PATH.exists() and LOG_PATH.stat().st_size > before_size:
            with open(LOG_PATH, "rb") as f:
                f.seek(before_size)
                added = f.read().decode("utf-8", "ignore").strip()
            for line in added.splitlines():
                if "Hot-reloaded mod" in line or "Hot reload failed" in line:
                    print(line)
                    if "Hot reload failed" in line:
                        sys.exit(1)
                    return line
        time.sleep(0.2)
    sys.exit("Timed out waiting for hot-reload log confirmation.")


def run_verify(timeout: float = 20.0) -> dict:
    ensure_app_running()
    if VERIFY_PATH.exists():
        VERIFY_PATH.unlink()
    post_distributed_notification(NOTIF_VERIFY)
    deadline = time.time() + timeout
    while time.time() < deadline:
        if VERIFY_PATH.exists() and VERIFY_PATH.stat().st_size > 0:
            text = VERIFY_PATH.read_text(encoding="utf-8", errors="ignore").strip()
            if text:
                data = json.loads(text)
                print(json.dumps(data, indent=2, ensure_ascii=False))
                if not data.get("ok"):
                    sys.exit(1)
                return data
        time.sleep(0.2)
    sys.exit("Timed out waiting for /tmp/cdm-verify.json.")


def run_import_topics(src_path: str, timeout: float = 20.0) -> dict:
    ensure_app_running()
    payload = Path(src_path).read_text(encoding="utf-8")
    json.loads(payload)  # validate JSON
    IMPORT_IN_PATH.write_text(payload, encoding="utf-8")
    if IMPORT_ACK_PATH.exists():
        IMPORT_ACK_PATH.unlink()
    post_distributed_notification(NOTIF_IMPORT_TOPICS)
    deadline = time.time() + timeout
    try:
        while time.time() < deadline:
            if IMPORT_ACK_PATH.exists() and IMPORT_ACK_PATH.stat().st_size > 0:
                text = IMPORT_ACK_PATH.read_text(encoding="utf-8", errors="ignore").strip()
                if text:
                    data = json.loads(text)
                    print(json.dumps(data, indent=2, ensure_ascii=False))
                    if not data.get("ok"):
                        sys.exit(1)
                    return data
            time.sleep(0.2)
        sys.exit("Timed out waiting for /tmp/cdm-topic-import-ack.json.")
    finally:
        for p in (IMPORT_IN_PATH, IMPORT_ACK_PATH):
            if p.exists():
                p.unlink()


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else "all"
    arg = sys.argv[2] if len(sys.argv) > 2 else None
    if cmd == "reload":
        run_reload(arg)
    elif cmd == "verify":
        run_verify()
    elif cmd == "all":
        run_reload(arg)
        time.sleep(1.5)
        run_verify()
    elif cmd == "import-topics":
        if not arg:
            sys.exit("Usage: python3 dev_loop.py import-topics <path-to-json>")
        run_import_topics(arg)
    else:
        sys.exit(f"Unknown command: {cmd} (use reload [mod-id] | verify | all [mod-id] | import-topics <json>)")


if __name__ == "__main__":
    main()
