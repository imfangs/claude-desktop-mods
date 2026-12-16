#!/usr/bin/env python3
"""Closed-loop dev driver for Claude Desktop Mods (no restart needed).

Usage:
  python3 dev_loop.py reload [mod-id]        # Hot-reload all mods, or incrementally reload a single mod
  python3 dev_loop.py verify                 # Read live DOM & React Fiber status state from Claude into JSON
  python3 dev_loop.py all [mod-id]           # Run reload (full or single mod), then verify
  python3 dev_loop.py stats [--local|--json] # Report host & Claude process RSS + per-mod CPU/DOM/storage/heap stats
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


def run_verify(timeout: float = 20.0, quiet: bool = False) -> dict:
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
                if not quiet:
                    print(json.dumps(data, indent=2, ensure_ascii=False))
                if not data.get("ok"):
                    sys.exit(1)
                return data
        time.sleep(0.2)
    sys.exit("Timed out waiting for /tmp/cdm-verify.json.")


def collect_process_memory() -> dict:
    """Measure live macOS RSS (MB) and %CPU for ClaudeDesktopMods and Claude processes."""
    r = subprocess.run(
        ["ps", "-axo", "pid=,rss=,%cpu=,comm="],
        capture_output=True,
        text=True,
        check=False,
    )
    groups = {
        "mods_host": [],
        "claude_main": [],
        "claude_renderer": [],
        "claude_helper": [],
        "claude_cli": [],
    }
    for line in r.stdout.splitlines():
        parts = line.strip().split(None, 3)
        if len(parts) < 4:
            continue
        pid_s, rss_s, cpu_s, comm = parts
        try:
            item = {
                "pid": int(pid_s),
                "rss_mb": round(int(rss_s) / 1024.0, 1),
                "cpu_pct": round(float(cpu_s), 1),
                "comm": comm,
            }
        except ValueError:
            continue
        if comm.endswith("/ClaudeDesktopMods") or comm == "ClaudeDesktopMods":
            groups["mods_host"].append(item)
        elif comm.endswith("/Claude.app/Contents/MacOS/Claude"):
            groups["claude_main"].append(item)
        elif "Claude Helper (Renderer)" in comm:
            groups["claude_renderer"].append(item)
        elif "/Claude.app/Contents/Frameworks/Claude Helper" in comm:
            groups["claude_helper"].append(item)
        elif comm.endswith("/claude") and "Claude" in comm:
            groups["claude_cli"].append(item)

    def summarize(items: list[dict]) -> dict:
        return {
            "count": len(items),
            "total_rss_mb": round(sum(x["rss_mb"] for x in items), 1),
            "total_cpu_pct": round(sum(x["cpu_pct"] for x in items), 1),
            "processes": sorted(items, key=lambda x: x["rss_mb"], reverse=True),
        }

    return {k: summarize(v) for k, v in groups.items()}


def collect_static_mod_sizes() -> dict:
    root = Path(__file__).resolve().parent
    rt_path = root / "runtime" / "runtime.js"
    rt_kb = round(rt_path.stat().st_size / 1024.0, 1) if rt_path.exists() else 0.0
    mods = []
    mods_dir = root / "mods"
    if mods_dir.is_dir():
        for mdir in sorted(mods_dir.iterdir()):
            mf = mdir / "manifest.json"
            if not mf.is_file():
                continue
            meta = json.loads(mf.read_text(encoding="utf-8"))
            js_path = mdir / meta["main"]
            js_kb = round(js_path.stat().st_size / 1024.0, 1) if js_path.is_file() else 0.0
            asset_bytes = 0
            for ap in meta.get("assets", {}).values():
                p = mdir / ap
                if p.is_file():
                    asset_bytes += p.stat().st_size
            mods.append({
                "id": meta["id"],
                "version": meta["version"],
                "js_kb": js_kb,
                "assets_kb": round(asset_bytes / 1024.0, 1),
            })
    return {
        "runtime_kb": rt_kb,
        "total_js_kb": round(rt_kb + sum(m["js_kb"] for m in mods), 1),
        "total_assets_kb": round(sum(m["assets_kb"] for m in mods), 1),
        "mods": mods,
    }


def run_stats(local_only: bool = False, as_json: bool = False) -> dict:
    procs = collect_process_memory()
    static = collect_static_mod_sizes()
    live = None
    live_note = None

    if not local_only:
        app_up = subprocess.run(["pgrep", "-x", "ClaudeDesktopMods"], capture_output=True).returncode == 0
        if app_up:
            try:
                v = run_verify(timeout=15.0, quiet=True)
                live = v.get("perfStats")
                if live is None:
                    live_note = "Live verify succeeded, but running Claude uses runtime < v3 (hot-reload to enable per-mod stats)."
            except SystemExit as exc:
                live_note = f"Live probe unavailable: {exc}"
        else:
            live_note = "ClaudeDesktopMods.app is not running (showing OS process & static sizes only)."

    report = {
        "ok": True,
        "processes": procs,
        "static": static,
        "live": live,
        "note": live_note,
    }

    if as_json:
        print(json.dumps(report, indent=2, ensure_ascii=False))
        return report

    print("=== OS Process Memory (RSS) ===")
    labels = [
        ("mods_host", "ClaudeDesktopMods (菜单栏宿主)"),
        ("claude_main", "Claude (Electron 主进程)"),
        ("claude_renderer", "Claude Renderer (页面渲染进程)"),
        ("claude_helper", "Claude Helper (GPU/网络辅助)"),
        ("claude_cli", "claude CLI (工作子进程)"),
    ]
    for key, title in labels:
        g = procs[key]
        print(f"  {title:<32} {g['count']:>2} proc | {g['total_rss_mb']:>7.1f} MB RSS | {g['total_cpu_pct']:>5.1f}% CPU")

    print(f"\n=== Static Bundle Footprint ===")
    print(f"  Runtime: {static['runtime_kb']:.1f} KB | All JS: {static['total_js_kb']:.1f} KB | Assets: {static['total_assets_kb']:.1f} KB")

    if live:
        heap = live.get("heap") or {}
        page = live.get("page") or {}
        heap_str = f"{heap.get('usedMB', '?')}/{heap.get('totalMB', '?')} MB (limit {heap.get('limitMB', '?')} MB)" if heap else "N/A"
        print(f"\n=== Live Renderer Runtime v{live.get('runtimeVersion', '?')} (uptime {live.get('uptimeSec', 0)}s) ===")
        print(
            f"  JS Heap: {heap_str} | Mod DOM: {page.get('modDomNodes', 0)}/{page.get('domNodes', 0)} | "
            f"CSS: {page.get('modStyleKB', 0)} KB | Storage: {page.get('localStorageCdmKB', 0)} KB "
            f"(shared {page.get('sharedStorageKB', 0)} KB) | Watch: {page.get('recentWatchMsPerSec', 0)} ms/s"
        )
        print(f"\n  {'Mod':<28} {'ms/s':>6} {'avg':>6} {'max':>6} {'calls':>6} {'init':>6} {'DOM':>5} {'CSS':>7} {'LS':>7} {'Assets':>8}")
        print("  " + "-" * 96)
        for m in live.get("mods", []):
            name = f"{m['id']}@{m['version']}"
            print(
                f"  {name:<28} {m['recentMsPerSec']:>6.2f} {m['watchAvgMs']:>6.2f} {m['watchMaxMs']:>6.2f} "
                f"{m['watchCalls']:>6d} {m['activateMs']:>6.1f} {m['domNodes']:>5d} "
                f"{m['styleKB']:>6.1f}K {m['storageKB']:>6.1f}K {m['assetsKB']:>7.1f}K"
            )
    elif live_note:
        print(f"\n[Note] {live_note}")
        print(f"\n  {'Mod':<28} {'JS':>8} {'Assets':>9}")
        print("  " + "-" * 48)
        for m in static["mods"]:
            name = f"{m['id']}@{m['version']}"
            print(f"  {name:<28} {m['js_kb']:>7.1f}K {m['assets_kb']:>8.1f}K")
    return report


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
    rest = sys.argv[2:]
    arg = rest[0] if rest else None
    if cmd == "reload":
        run_reload(arg)
    elif cmd == "verify":
        run_verify()
    elif cmd == "all":
        run_reload(arg)
        time.sleep(1.5)
        run_verify()
    elif cmd == "stats":
        run_stats(local_only="--local" in rest, as_json="--json" in rest)
    elif cmd == "import-topics":
        if not arg:
            sys.exit("Usage: python3 dev_loop.py import-topics <path-to-json>")
        run_import_topics(arg)
    else:
        sys.exit(
            f"Unknown command: {cmd} "
            "(use reload [mod-id] | verify | all [mod-id] | stats [--local] [--json] | import-topics <json>)"
        )


if __name__ == "__main__":
    main()
