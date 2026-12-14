#!/usr/bin/env python3
"""Install or update Claude Desktop Mods in the Claude desktop app. Run it from Terminal.

It bundles the runtime and the enabled mods (mods/*/manifest.json, switched on or off
in settings.json) into one DevTools snippet, then, once Claude is quit, turns on
Developer Mode and saves the snippet in Claude's DevTools. Claude then reopens.
To run the mods after each launch: ⌥⌘I, ⌘P, !cdm, Enter, or let the app do it.
"""
import json
import os
import shutil
import subprocess
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
MODS = os.path.join(HERE, "mods")
SETTINGS = os.path.join(HERE, "settings.json")
BUNDLE = os.path.join(HERE, "dist", "cdm.js")
HOT_BUNDLE = os.path.join(HERE, "dist", "cdm-hot.js")
HOT_ASSETS = os.path.join(HERE, "dist", "cdm-assets.json")
SNIPPET_NAME = "cdm"
# Snippets earlier versions installed, removed so they don't run alongside the bundle.
OLD_SNIPPET_NAMES = ["claude-colors"]
CLAUDE_PROFILES = ("Claude-3p", "Claude")


def detect_claude_profile():
    """Pick the active Claude Desktop profile directory (standard 'Claude' or custom-3p 'Claude-3p')."""
    override = os.environ.get("CDM_CLAUDE_PROFILE")
    if override:
        return override
    best_name, best_mtime = "Claude", -1.0
    for name in CLAUDE_PROFILES:
        log_path = os.path.expanduser(f"~/Library/Logs/{name}/main.log")
        pref_path = os.path.expanduser(f"~/Library/Application Support/{name}/Preferences")
        mtime = max(
            os.path.getmtime(log_path) if os.path.exists(log_path) else -1.0,
            os.path.getmtime(pref_path) if os.path.exists(pref_path) else -1.0,
        )
        if mtime > best_mtime:
            best_name, best_mtime = name, mtime
    return best_name


CLAUDE_PROFILE = detect_claude_profile()
CLAUDE_DATA = os.environ.get(
    "CDM_CLAUDE_DATA",
    os.path.expanduser(f"~/Library/Application Support/{CLAUDE_PROFILE}"),
)
# What Help → Enable Developer Mode… writes.
DEVELOPER_SETTINGS = os.path.join(CLAUDE_DATA, "developer_settings.json")
# Chromium keeps DevTools snippets in the app's preferences.
PREFERENCES = os.path.join(CLAUDE_DATA, "Preferences")


def read_json(path):
    with open(path) as f:
        return json.load(f)


def read_text(path):
    with open(path) as f:
        return f.read().strip()


def load_mods():
    mods = []
    for mod_id in sorted(os.listdir(MODS)):
        folder = os.path.join(MODS, mod_id)
        if os.path.exists(os.path.join(folder, "manifest.json")):
            mods.append((folder, read_json(os.path.join(folder, "manifest.json"))))
    return mods


def load_settings():
    """settings.json lists the installed mods: each one's switch and the user's settings.
    The app's catalog adds and removes entries; a mod without one isn't installed."""
    settings = read_json(SETTINGS) if os.path.exists(SETTINGS) else {"mods": {}}
    # Before mods, Claude Colors kept its starting colors in config.json.
    legacy = os.path.join(HERE, "config.json")
    if os.path.exists(legacy) and "color-tabs" not in settings["mods"]:
        projects = read_json(legacy).get("projects", {})
        settings["mods"]["color-tabs"] = {"enabled": True, "settings": {"projects": projects}}
    save_settings(settings)
    return settings


def save_settings(settings):
    with open(SETTINGS, "w") as f:
        json.dump(settings, f, indent=2, ensure_ascii=False)
        f.write("\n")


def format_asset_js(content, reuse_large=False):
    """Break huge single-line JSON maps (like icons.json) into one entry per line so
    pasting into DevTools Console never stalls CodeMirror, or pass null to reuse cached assets."""
    if reuse_large and len(content) > 32_768:
        return "null"
    if len(content) > 32_768 and "\n" not in content:
        try:
            parsed = json.loads(content)
            if isinstance(parsed, dict):
                lines = [f"{json.dumps(k, ensure_ascii=False)}:{json.dumps(v, separators=(',', ':'), ensure_ascii=False)}"
                         for k, v in parsed.items()]
                return "{\n" + ",\n".join(lines) + "\n}"
        except ValueError:
            pass
    return content


def bundle_mod(folder, manifest, user_settings, reuse_large_assets=False):
    defaults = {spec["key"]: spec.get("default") for spec in manifest.get("settings", [])}
    assets = {name: read_text(os.path.join(folder, path)) for name, path in manifest.get("assets", {}).items()}
    assets_js = ", ".join(
        f"{json.dumps(name)}: {format_asset_js(content, reuse_large=reuse_large_assets)}"
        for name, content in assets.items()
    )
    # main.js defines activate(api); the wrapper hands that function to the runtime.
    return f"""{{
    id: {json.dumps(manifest["id"])},
    version: {json.dumps(manifest["version"])},
    settings: {json.dumps({**defaults, **user_settings}, ensure_ascii=False)},
    assets: {{ {assets_js} }},
    activate: (() => {{
{read_text(os.path.join(folder, manifest["main"]))}
return activate;
    }})(),
  }}"""


def compact_hot_js(code):
    """Strip blank lines, full-line // comments, and leading indentation for fast DevTools Console paste."""
    out = []
    for line in code.splitlines():
        s = line.strip()
        if not s or s.startswith("//"):
            continue
        out.append(s)
    return "\n".join(out) + "\n"


def build_runtime_only_bundle():
    ts = int(time.time() * 1000)
    body = f"({read_text(os.path.join(HERE, 'runtime', 'runtime.js'))})([], {ts});"
    compacted = compact_hot_js(body)
    target = os.path.join(HERE, "dist", "cdm-runtime.js")
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w") as f:
        f.write(compacted)
    return compacted, target


def build_single_mod_bundle(mod_id):
    installed = load_settings()["mods"]
    mod_map = {manifest["id"]: (folder, manifest) for folder, manifest in load_mods()}
    if mod_id not in mod_map:
        sys.exit(f"Unknown mod: {mod_id}")
    folder, manifest = mod_map[mod_id]
    entry = installed.get(mod_id, {})
    ts = int(time.time() * 1000)
    if entry.get("enabled"):
        mod_js = bundle_mod(folder, manifest, entry.get("settings", {}), reuse_large_assets=True)
        body = (
            "(() => {\n"
            "if (!window.__cdm?.upsertMod) return { ok: false, needFullReload: true };\n"
            f"return window.__cdm.upsertMod({mod_js}, {ts});\n"
            "})()"
        )
    else:
        body = (
            "(() => {\n"
            "if (!window.__cdm?.removeMod) return { ok: false, needFullReload: true };\n"
            f"return window.__cdm.removeMod({json.dumps(mod_id)});\n"
            "})()"
        )
    compacted = compact_hot_js(body)
    target = os.path.join(HERE, "dist", f"cdm-mod-{mod_id}.js")
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w") as f:
        f.write(compacted)
    return compacted, target


def build_bundle(reuse_large_assets=False, output_path=None):
    installed = load_settings()["mods"]
    enabled = [(folder, manifest) for folder, manifest in load_mods()
               if installed.get(manifest["id"], {}).get("enabled")]
    bundled = ",\n  ".join(
        bundle_mod(folder, manifest, installed[manifest["id"]].get("settings", {}),
                   reuse_large_assets=reuse_large_assets)
        for folder, manifest in enabled
    )
    bundle = f"""// Claude Desktop Mods: run in the DevTools of the Claude desktop app's claude.ai page.
// Mods: {", ".join(f'{m["id"]}@{m["version"]}' for _, m in enabled) or "none"}
({read_text(os.path.join(HERE, "runtime", "runtime.js"))})([
  {bundled}
], {int(time.time() * 1000)});
"""
    if reuse_large_assets:
        bundle = compact_hot_js(bundle)
    target = output_path or (HOT_BUNDLE if reuse_large_assets else BUNDLE)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    with open(target, "w") as f:
        f.write(bundle)
    if reuse_large_assets:
        large_assets = {}
        for folder, manifest in enabled:
            for name, path in manifest.get("assets", {}).items():
                raw = read_text(os.path.join(folder, path))
                if len(raw) > 32_768:
                    large_assets.setdefault(manifest["id"], {})[name] = json.loads(raw)
        with open(HOT_ASSETS, "w") as f:
            json.dump(large_assets, f, separators=(",", ":"), ensure_ascii=False)
    return bundle, [manifest["id"] for _, manifest in enabled]


def claude_is_running():
    processes = subprocess.run(["ps", "-axo", "comm="], capture_output=True, text=True).stdout
    return any(line.endswith("/Contents/MacOS/Claude") for line in processes.splitlines())


def update_json(path, change):
    data = {}
    if os.path.exists(path):
        with open(path) as f:
            data = json.load(f)
    change(data)
    with open(path, "w") as f:
        json.dump(data, f, separators=(",", ":"), ensure_ascii=False)


def installed_snippet_names():
    if not os.path.exists(PREFERENCES):
        return []
    preferences = read_json(PREFERENCES).get("electron", {}).get("devtools", {}).get("preferences", {})
    return [s.get("name") for s in json.loads(preferences.get("script-snippets", "[]"))]


def remember_developer_mode():
    """Notes once whether Developer Mode was on before CDM, so uninstall.py leaves it as
    it found it. With a CDM snippet already there, CDM is the one that turned it on."""
    settings = load_settings()
    if "developerModeWasOn" in settings:
        return
    was_on = os.path.exists(DEVELOPER_SETTINGS) and read_json(DEVELOPER_SETTINGS).get("allowDevTools") is True
    ours = {SNIPPET_NAME, *OLD_SNIPPET_NAMES}
    settings["developerModeWasOn"] = was_on and not ours.intersection(installed_snippet_names())
    save_settings(settings)


def install_snippet(data, bundle):
    preferences = data.setdefault("electron", {}).setdefault("devtools", {}).setdefault("preferences", {})
    replaced = {SNIPPET_NAME, *OLD_SNIPPET_NAMES}
    snippets = [s for s in json.loads(preferences.get("script-snippets", "[]")) if s.get("name") not in replaced]
    snippets.append({"name": SNIPPET_NAME, "content": bundle})
    preferences["script-snippets"] = json.dumps(snippets, separators=(",", ":"), ensure_ascii=False)
    preferences.setdefault("script-snippets-last-identifier", "1")
    # Allow hot-reload paste into DevTools Console without self-XSS warning blocks.
    preferences["disable-self-xss-warning"] = "true"
    # In its own window, DevTools can be closed without closing Claude's window.
    preferences["currentDockState"] = json.dumps("undocked")


def main():
    argv = sys.argv[1:]
    args = set(argv)
    if "--hot-runtime" in argv:
        compacted, target = build_runtime_only_bundle()
        print(f"Bundled runtime only ({len(compacted) // 1024} KB) -> {target}")
        return
    if "--hot-mod" in argv:
        idx = argv.index("--hot-mod")
        if idx + 1 >= len(argv):
            sys.exit("Usage: install.py --hot-mod <mod-id>")
        mod_id = argv[idx + 1]
        compacted, target = build_single_mod_bundle(mod_id)
        print(f"Bundled single mod {mod_id} ({len(compacted) // 1024} KB) -> {target}")
        return
    if "--bundle-only" in args or "--hot-bundle" in args:
        reuse = "--hot-bundle" in args
        bundle, enabled = build_bundle(reuse_large_assets=reuse)
        print(f"Bundled {len(enabled)} mod(s): {', '.join(enabled) or 'none'} ({len(bundle) // 1024} KB).")
        return

    bundle, enabled = build_bundle()
    print(f"Bundled {len(enabled)} mod(s): {', '.join(enabled) or 'none'} ({len(bundle) // 1024} KB).")

    if "--write-only" in args:
        if claude_is_running():
            sys.exit("Claude is running; skipping --write-only.")
        remember_developer_mode()
        update_json(DEVELOPER_SETTINGS, lambda data: data.update(allowDevTools=True))
        if os.path.exists(PREFERENCES) and not os.path.exists(PREFERENCES + ".cdm-backup"):
            shutil.copy(PREFERENCES, PREFERENCES + ".cdm-backup")
        update_json(PREFERENCES, lambda data: install_snippet(data, bundle))
        print("Saved updated mods snippet for next Claude launch.")
        return

    # Claude rewrites its preferences when it quits, so they can only change while it's closed.
    if claude_is_running():
        print("Quit Claude (⌘Q) to finish the setup. Waiting…")
        while claude_is_running():
            time.sleep(1)

    remember_developer_mode()
    update_json(DEVELOPER_SETTINGS, lambda data: data.update(allowDevTools=True))
    if os.path.exists(PREFERENCES):
        shutil.copy(PREFERENCES, PREFERENCES + ".cdm-backup")
    update_json(PREFERENCES, lambda data: install_snippet(data, bundle))
    print("Developer Mode is on and the mods are saved in Claude's DevTools.")

    subprocess.run(["open", "-b", "com.anthropic.claudefordesktop"], check=True)
    print("Claude is reopening. To run the mods: ⌥⌘I, then ⌘P, type !cdm, press Enter.")


if __name__ == "__main__":
    main()
