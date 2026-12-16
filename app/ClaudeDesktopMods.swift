// Claude Desktop Mods app: turns the mods on or off, restarts Claude, and runs the
// mods each time Claude opens by typing the DevTools shortcuts (⌥⌘I, ⌘P, !cdm,
// Enter) in a DevTools window tucked off-screen, then closing it.
// Typing into Claude and moving its windows needs the Accessibility permission.
// Built into ~/Applications/Claude Desktop Mods.app by app/build.py.
import AppKit
import ApplicationServices
import ServiceManagement
import SwiftUI

let claudeBundleID = "com.anthropic.claudefordesktop"
let repoPath = Bundle.main.object(forInfoDictionaryKey: "CDMRepo") as? String ?? ""
/// From app/VERSION, which build.py copies into Info.plist.
let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.0.0"
let claudeProfileName: String = {
    let fm = FileManager.default
    let home = fm.homeDirectoryForCurrentUser
    var bestName = "Claude"
    var bestDate = Date.distantPast
    for name in ["Claude-3p", "Claude"] {
        let logURL = home.appendingPathComponent("Library/Logs/\(name)/main.log")
        let prefURL = home.appendingPathComponent("Library/Application Support/\(name)/Preferences")
        let logDate = (try? fm.attributesOfItem(atPath: logURL.path)[.modificationDate] as? Date) ?? .distantPast
        let prefDate = (try? fm.attributesOfItem(atPath: prefURL.path)[.modificationDate] as? Date) ?? .distantPast
        let latest = max(logDate, prefDate)
        if latest > bestDate {
            bestDate = latest
            bestName = name
        }
    }
    return bestName
}()
let claudeData = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Application Support/\(claudeProfileName)")
/// Claude notes there each time it loads its UI page: at launch, and when it reloads the page,
/// say for a new version of claude.ai, which takes the mods with it.
let claudeLog = FileManager.default.homeDirectoryForCurrentUser
    .appendingPathComponent("Library/Logs/\(claudeProfileName)/main.log")
func isClaudePage(_ url: URL) -> Bool {
    url.host == "claude.ai" || (url.scheme == "app" && url.host == "localhost")
}
// Claude's page needs a moment after its window shows before DevTools can reach it.
let pageLoadDelay: Duration = .seconds(3)
let contributingGuide = URL(string: "https://github.com/thomasdqr/claude-desktop-mods/blob/main/CONTRIBUTING.md")!

// MARK: - Palette

extension Color {
    init(light: NSColor, dark: NSColor) {
        self.init(nsColor: NSColor(name: nil) { appearance in
            appearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua ? dark : light
        })
    }

    static let canvas = Color(light: NSColor(srgbRed: 0.980, green: 0.976, blue: 0.961, alpha: 1),
                              dark: NSColor(srgbRed: 0.098, green: 0.098, blue: 0.094, alpha: 1))
    static let card = Color(light: .white,
                            dark: NSColor(srgbRed: 0.165, green: 0.165, blue: 0.157, alpha: 1))
    static let hairline = Color(light: NSColor(white: 0, alpha: 0.10), dark: NSColor(white: 1, alpha: 0.12))
    /// Secondary text, brighter than the system's on the dark canvas.
    static let muted = Color(light: NSColor(white: 0, alpha: 0.6), dark: NSColor(white: 1, alpha: 0.7))
    static let outline = Color(light: NSColor(white: 0, alpha: 0.18), dark: NSColor(white: 1, alpha: 0.25))
    static let accent = Color(light: NSColor(srgbRed: 0.180, green: 0.420, blue: 0.820, alpha: 1),
                              dark: NSColor(srgbRed: 0.420, green: 0.640, blue: 0.930, alpha: 1))
    static let accentWash = Color(light: NSColor(srgbRed: 0.910, green: 0.940, blue: 0.990, alpha: 1),
                                  dark: NSColor(srgbRed: 0.035, green: 0.125, blue: 0.260, alpha: 1))
    static let knob = Color(light: .white, dark: NSColor(srgbRed: 0.098, green: 0.098, blue: 0.094, alpha: 1))
}

// MARK: - Keyboard and window automation

enum Automation {
    static var isAllowed: Bool { AXIsProcessTrusted() }

    static func askForPermission() {
        let prompt = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
        AXIsProcessTrustedWithOptions([prompt: true] as CFDictionary)
    }

    static func press(_ key: CGKeyCode, _ flags: CGEventFlags = [], to pid: pid_t) {
        let source = CGEventSource(stateID: .hidSystemState)
        for isDown in [true, false] {
            let event = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: isDown)
            event?.flags = flags
            event?.postToPid(pid)
        }
    }

    static func type(_ text: String, to pid: pid_t) {
        let source = CGEventSource(stateID: .hidSystemState)
        for var unit in text.utf16 {
            for isDown in [true, false] {
                let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: isDown)
                event?.keyboardSetUnicodeString(stringLength: 1, unicodeString: &unit)
                event?.postToPid(pid)
            }
        }
    }

    static func windowTitles(of pid: pid_t) -> [String] {
        windows(of: pid).map { string($0, kAXTitleAttribute) }
    }

    static func windows(of pid: pid_t) -> [AXUIElement] {
        var value: CFTypeRef?
        AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid), kAXWindowsAttribute as CFString, &value)
        return value as? [AXUIElement] ?? []
    }

    /// Whether the window shows DevTools' own page. Claude opens other windows, some hidden.
    /// Since Claude 5 its title says so too, which still works when its page doesn't show to
    /// Accessibility, so DevTools is never left open.
    static func isDevTools(_ window: AXUIElement) -> Bool {
        title(of: window).hasPrefix("Developer Tools") || webPage(in: window) { $0.scheme == "devtools" } != nil
    }

    /// Electron only shows its web pages to Accessibility while asked to.
    static func showWebPages(_ on: Bool, of pid: pid_t) {
        AXUIElementSetAttributeValue(AXUIElementCreateApplication(pid), "AXManualAccessibility" as CFString,
                                     on ? kCFBooleanTrue : kCFBooleanFalse)
    }

    /// The first web page under `element` whose address matches.
    static func webPage(in element: AXUIElement, depth: Int = 0, where matches: (URL) -> Bool) -> AXUIElement? {
        if string(element, kAXRoleAttribute) == "AXWebArea" {
            var url: CFTypeRef?
            AXUIElementCopyAttributeValue(element, "AXURL" as CFString, &url)
            if let url = url as? URL, matches(url) { return element }
        }
        guard depth < 12 else { return nil }
        var children: CFTypeRef?
        AXUIElementCopyAttributeValue(element, kAXChildrenAttribute as CFString, &children)
        for child in children as? [AXUIElement] ?? [] {
            if let page = webPage(in: child, depth: depth + 1, where: matches) { return page }
        }
        return nil
    }

    static func title(of window: AXUIElement) -> String {
        string(window, kAXTitleAttribute)
    }

    static func focusedRole(of pid: pid_t) -> String {
        var element: CFTypeRef?
        AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid), kAXFocusedUIElementAttribute as CFString, &element)
        guard let element else { return "" }
        return string(element as! AXUIElement, kAXRoleAttribute)
    }

    /// Since macOS 14, an app can't take the front back from another on its own; Accessibility
    /// can. Off the main thread, so this app can answer the request when it's about itself.
    static func bringToFront(_ pid: pid_t) {
        DispatchQueue.global().async {
            AXUIElementSetAttributeValue(AXUIElementCreateApplication(pid), kAXFrontmostAttribute as CFString, kCFBooleanTrue)
        }
    }

    // DevTools' command menu takes one line and its console several. Since Claude 5, DevTools
    // can open with the cursor already in its console, so just any text field won't do.
    static func isInCommandMenu(of pid: pid_t) -> Bool {
        focusedRole(of: pid) == "AXTextField"
    }

    static func isInConsole(of pid: pid_t) -> Bool {
        focusedRole(of: pid) == "AXTextArea"
    }

    static func isFocused(_ window: AXUIElement, of pid: pid_t) -> Bool {
        var value: CFTypeRef?
        AXUIElementCopyAttributeValue(AXUIElementCreateApplication(pid), kAXFocusedWindowAttribute as CFString, &value)
        guard let focused = value else { return false }
        return CFEqual(focused, window)
    }

    static func focusWindow(_ window: AXUIElement) {
        AXUIElementSetAttributeValue(window, kAXMainAttribute as CFString, kCFBooleanTrue)
        AXUIElementPerformAction(window, kAXRaiseAction as CFString)
    }

    static func clickMenuItem(path: [String], of pid: pid_t) -> Bool {
        guard !path.isEmpty else { return false }
        let axApp = AXUIElementCreateApplication(pid)
        var mbValue: CFTypeRef?
        guard AXUIElementCopyAttributeValue(axApp, kAXMenuBarAttribute as CFString, &mbValue) == .success,
              let menuBar = mbValue else { return false }
        var container = menuBar as! AXUIElement
        var target: AXUIElement?
        for (index, title) in path.enumerated() {
            var childrenRef: CFTypeRef?
            guard AXUIElementCopyAttributeValue(container, kAXChildrenAttribute as CFString, &childrenRef) == .success,
                  let children = childrenRef as? [AXUIElement] else { return false }
            guard let item = children.first(where: { string($0, kAXTitleAttribute) == title }) else { return false }
            if index == path.count - 1 {
                target = item
            } else {
                var subRef: CFTypeRef?
                guard AXUIElementCopyAttributeValue(item, kAXChildrenAttribute as CFString, &subRef) == .success,
                      let submenus = subRef as? [AXUIElement],
                      let submenu = submenus.first else { return false }
                container = submenu
            }
        }
        guard let target else { return false }
        var enabledRef: CFTypeRef?
        AXUIElementCopyAttributeValue(target, kAXEnabledAttribute as CFString, &enabledRef)
        if (enabledRef as? Bool) == false { return false }
        return AXUIElementPerformAction(target, kAXPressAction as CFString) == .success
    }

    /// Keeps a usable WebView viewport (400x240) so DevTools Console's CodeMirror never drops
    /// paste events, while tucking the window off the right edge of the main screen (4 px visible).
    static func tuckAway(_ window: AXUIElement) {
        guard let screen = NSScreen.screens.first?.frame else { return }
        var size = CGSize(width: 400, height: 240)
        // Accessibility positions start at the top-left of the main screen.
        var origin = CGPoint(x: screen.maxX - 4, y: max(40, screen.height - 260))
        if let value = AXValueCreate(.cgPoint, &origin) {
            AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, value)
        }
        if let value = AXValueCreate(.cgSize, &size) {
            AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, value)
        }
        if let value = AXValueCreate(.cgPoint, &origin) {
            AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, value)
        }
    }

    static func close(_ window: AXUIElement) {
        var button: CFTypeRef?
        AXUIElementCopyAttributeValue(window, kAXCloseButtonAttribute as CFString, &button)
        if let button {
            AXUIElementPerformAction(button as! AXUIElement, kAXPressAction as CFString)
        }
    }

    private static func string(_ element: AXUIElement, _ attribute: String) -> String {
        var value: CFTypeRef?
        AXUIElementCopyAttributeValue(element, attribute as CFString, &value)
        return value as? String ?? ""
    }
}

enum Key {
    static let a: CGKeyCode = 0
    static let v: CGKeyCode = 9
    static let i: CGKeyCode = 34
    static let p: CGKeyCode = 35
    static let enter: CGKeyCode = 36
    static let delete: CGKeyCode = 51
    static let escape: CGKeyCode = 53
}

private struct PasteboardSnapshot {
    let items: [[NSPasteboard.PasteboardType: Data]]

    static func capture() -> PasteboardSnapshot {
        let pb = NSPasteboard.general
        let saved: [[NSPasteboard.PasteboardType: Data]] = (pb.pasteboardItems ?? []).map { item in
            var dict: [NSPasteboard.PasteboardType: Data] = [:]
            for type in item.types {
                if let data = item.data(forType: type) { dict[type] = data }
            }
            return dict
        }
        return PasteboardSnapshot(items: saved)
    }

    func restore() {
        let pb = NSPasteboard.general
        pb.clearContents()
        guard !items.isEmpty else { return }
        let restored = items.map { dict -> NSPasteboardItem in
            let item = NSPasteboardItem()
            for (type, data) in dict { item.setData(data, forType: type) }
            return item
        }
        pb.writeObjects(restored)
    }
}

/// Notes a step of running mods, with the time, for when they don't show up.
func log(_ line: String) {
    let url = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Claude Desktop Mods.log")
    let time = Date().formatted(.dateTime.year().month().day().hour().minute().second().secondFraction(.fractional(3)))
    guard let data = "\(time)  \(line)\n".data(using: .utf8) else { return }
    if let file = try? FileHandle(forWritingTo: url) {
        file.seekToEndOfFile()
        file.write(data)
        try? file.close()
    } else {
        try? data.write(to: url)
    }
}

/// Polls `condition` every `interval` until it holds or `timeout` passes.
func waitUntil(timeout: Duration, interval: Duration = .milliseconds(200), _ condition: () -> Bool) async -> Bool {
    let deadline = ContinuousClock.now + timeout
    while ContinuousClock.now < deadline {
        if condition() { return true }
        try? await Task.sleep(for: interval)
    }
    return condition()
}

// MARK: - Mods

struct SettingOption: Hashable {
    let value: String
    let label: String
}

/// One entry of a manifest's "settings" list. "hidden" settings are edited elsewhere,
/// like color-tabs' projects, which its icon picker edits inside Claude.
struct SettingSpec: Identifiable {
    let key: String
    let type: String
    let label: String
    let detail: String
    let options: [SettingOption]
    let presets: [String]
    let defaultValue: Any?
    let range: ClosedRange<Int>
    let maxCount: Int
    var id: String { key }

    init(_ json: [String: Any]) {
        key = json["key"] as? String ?? ""
        type = json["type"] as? String ?? "hidden"
        label = json["label"] as? String ?? key
        detail = json["description"] as? String ?? ""
        options = (json["options"] as? [[String: String]] ?? []).map {
            SettingOption(value: $0["value"] ?? "", label: $0["label"] ?? $0["value"] ?? "")
        }
        presets = json["presets"] as? [String] ?? []
        defaultValue = json["default"]
        range = (json["min"] as? Int ?? 0)...(json["max"] as? Int ?? 99)
        maxCount = max(1, min(5, json["maxCount"] as? Int ?? 1))
    }
}

struct ModInfo: Identifiable {
    let id: String
    let name: String
    let version: String
    let description: String
    let author: String
    /// An SF Symbol and a hex color, from the manifest's "icon".
    let symbol: String
    let color: Color
    let settings: [SettingSpec]
    var visibleSettings: [SettingSpec] { settings.filter { $0.type != "hidden" } }

    init(_ json: [String: Any]) {
        id = json["id"] as? String ?? ""
        name = json["name"] as? String ?? id
        version = json["version"] as? String ?? ""
        description = json["description"] as? String ?? ""
        author = json["author"] as? String ?? ""
        let icon = json["icon"] as? [String: String] ?? [:]
        symbol = icon["symbol"] ?? "puzzlepiece.extension.fill"
        color = Color(hex: icon["color"] ?? "#9AA3AE")
        settings = (json["settings"] as? [[String: Any]] ?? []).map(SettingSpec.init)
    }
}

extension Color {
    init(hex: String) {
        let value = UInt64(hex.trimmingCharacters(in: CharacterSet(charactersIn: "#")), radix: 16) ?? 0
        self.init(red: Double((value >> 16) & 0xFF) / 255, green: Double((value >> 8) & 0xFF) / 255,
                  blue: Double(value & 0xFF) / 255)
    }

    var hexString: String {
        guard let rgb = NSColor(self).usingColorSpace(.sRGB) else { return "#8D96A5" }
        let r = Int((max(0, min(1, rgb.redComponent)) * 255).rounded())
        let g = Int((max(0, min(1, rgb.greenComponent)) * 255).rounded())
        let b = Int((max(0, min(1, rgb.blueComponent)) * 255).rounded())
        return String(format: "#%02X%02X%02X", r, g, b)
    }

    var isLightColor: Bool {
        guard let rgb = NSColor(self).usingColorSpace(.sRGB) else { return false }
        let lum = 0.2126 * rgb.redComponent + 0.7152 * rgb.greenComponent + 0.0722 * rgb.blueComponent
        return lum > 0.62
    }
}

enum Tab: String, CaseIterable, Identifiable {
    case installed = "Installed"
    case catalog = "Catalog"
    case settings = "Settings"
    var id: String { rawValue }
    var symbol: String {
        switch self {
        case .installed: "square.grid.2x2"
        case .catalog: "safari"
        case .settings: "gearshape"
        }
    }
}

// MARK: - Model

@MainActor
final class Model: ObservableObject {
    /// Every mod in the repository's mods/ folder: the catalog.
    @Published var mods: [ModInfo] = []
    /// The contents of settings.json: the installed mods, each with its switch and
    /// settings. install.py bundles them into the snippet, so changes apply when Claude restarts.
    @Published var modSettings: [String: Any] = [:]
    /// settings.json as Claude last loaded it, or empty while the mods are off.
    @Published private var appliedSettings: [String: Any] = [:]
    @Published var tab: Tab = .installed
    /// The installed mod whose settings are unfolded.
    @Published var openSettings: String?
    /// Re-read on each refresh: Claude updates itself while this app runs.
    @Published var claudeVersion: String?
    @Published var claudeRunning = false
    @Published var developerMode = false
    @Published var snippetInstalled = false
    /// Each mod's version in the snippet Claude has, from the bundle's "// Mods:" line.
    @Published var loadedVersions: [String: String] = [:]
    /// Mods with a higher version upstream, and that version.
    @Published var updates: [String: String] = [:]
    /// What each update changes: the subject of the commit that raised its version.
    @Published var updateNotes: [String: String] = [:]
    /// A higher version of this app, upstream or pulled but not built yet.
    @Published var appUpdate: String?
    /// Whether this app ran the mods in the Claude that's open: live settings need them running,
    /// from a snippet whose runtime takes them.
    @Published private var ranMods = false {
        didSet { if ranMods { needsApplyOnActivate = false } }
    }
    @Published private var snippetTakesLiveSettings = false
    /// Versions hot-reloaded into the running Claude (overrides Preferences' older snippet versions).
    @Published private var hotLoadedVersions: [String: String]?
    /// True once a full hot-reload bundle has primed window.__cdmAssets in this Claude process.
    private var hotAssetsPrimed = false
    /// True once DevTools Console paste warning is known to be unlocked for this Claude process.
    private var selfXssCleared = false
    /// When true, silently persist the latest bundle into Preferences once Claude terminates.
    @Published var needsPersistOnQuit = false
    /// Set when auto-apply fails during a background/stealth relaunch or locked screen, so mods
    /// automatically retry the moment the user activates Claude.
    private var needsApplyOnActivate = false
    /// Keeps Claude's pages visible to Accessibility while the launch watches its page.
    private var keepWebPagesShown = false
    /// Set while mods wait for Claude's page, at launch or after a reload.
    private var waitingForPage = false
    private var claudeLogRead = (try? FileManager.default.attributesOfItem(atPath: claudeLog.path)[.size] as? UInt64) ?? 0
    @Published var checkingForUpdates = false
    @Published var lastChecked: Date?
    @Published var autoCheck = UserDefaults.standard.object(forKey: "autoCheck") as? Bool ?? true {
        didSet { UserDefaults.standard.set(autoCheck, forKey: "autoCheck") }
    }
    @Published var accessibilityAllowed = Automation.isAllowed
    @Published var openAtLogin = SMAppService.mainApp.status == .enabled
    @Published var busy: String?
    // View state lives here rather than in SwiftUI's @State: on some Macs @State is a macro
    // whose plugin only ships with Xcode, and the launcher must build with the command line tools.
    /// The state the user asked for, waiting for them to confirm the Claude restart.
    @Published var pendingEnabled: Bool?
    @Published var confirmingUninstall = false
    @Published var skippedPermission = false
    @Published var message: String?
    @Published var autoApply = UserDefaults.standard.object(forKey: "autoApply") as? Bool ?? true {
        didSet { UserDefaults.standard.set(autoApply, forKey: "autoApply") }
    }

    var enabled: Bool { developerMode && snippetInstalled }
    private var claude: NSRunningApplication? {
        NSRunningApplication.runningApplications(withBundleIdentifier: claudeBundleID).first
    }

    init() {
        loadMods()
        refresh()
        appliedSettings = snippetInstalled ? modSettings : [:]
        // Opened while Claude runs, say after an update: it ran them at Claude's launch.
        ranMods = claudeRunning && snippetInstalled && autoApply
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in
            Task { @MainActor in
                self?.refresh()
                await self?.applyAfterReload()
            }
        }
        if autoCheck { Task { await checkForUpdates() } }
        Timer.scheduledTimer(withTimeInterval: 6 * 3600, repeats: true) { [weak self] _ in
            Task { @MainActor in
                if self?.autoCheck == true { await self?.checkForUpdates() }
            }
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didLaunchApplicationNotification, object: nil, queue: .main
        ) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            guard app?.bundleIdentifier == claudeBundleID else { return }
            Task { @MainActor in await self?.applyAfterLaunch() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main
        ) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            guard app?.bundleIdentifier == claudeBundleID else { return }
            Task { @MainActor in await self?.handleClaudeQuit() }
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main
        ) { [weak self] note in
            let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication
            guard app?.bundleIdentifier == claudeBundleID else { return }
            Task { @MainActor in await self?.applyIfPendingOnActivate() }
        }
        DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("local.claude-desktop-mods.hot-reload"), object: nil, queue: .main
        ) { [weak self] note in
            let modId = (note.object as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            Task { @MainActor in
                if let modId, !modId.isEmpty {
                    await self?.hotReloadSingleMod(modId)
                } else {
                    await self?.hotReloadMods()
                }
            }
        }
        DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("local.claude-desktop-mods.verify"), object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in await self?.verifyLiveState() }
        }
        DistributedNotificationCenter.default().addObserver(
            forName: Notification.Name("local.claude-desktop-mods.import-topics"), object: nil, queue: .main
        ) { [weak self] _ in
            Task { @MainActor in await self?.importTopicsFromTempFile() }
        }
    }

    private func handleClaudeQuit() async {
        hotAssetsPrimed = false
        selfXssCleared = false
        hotLoadedVersions = nil
        ranMods = false
        needsApplyOnActivate = false
        guard needsPersistOnQuit else { return }
        // Give Electron a moment to finish flushing its own Preferences file before writing.
        try? await Task.sleep(for: .milliseconds(700))
        guard claude == nil else { return }
        let result = await runScript("install.py", arguments: ["--write-only"])
        needsPersistOnQuit = false
        log("Persisted hot-reloaded mods on Claude quit: \(result)")
        refresh()
    }

    func refresh() {
        claudeRunning = claude != nil
        claudeVersion = NSWorkspace.shared.urlForApplication(withBundleIdentifier: claudeBundleID).flatMap {
            NSDictionary(contentsOf: $0.appendingPathComponent("Contents/Info.plist"))?["CFBundleShortVersionString"] as? String
        }
        if !claudeRunning { ranMods = false }
        accessibilityAllowed = Automation.isAllowed
        openAtLogin = SMAppService.mainApp.status == .enabled
        let developerSettings = readJSON(claudeData.appendingPathComponent("developer_settings.json"))
        developerMode = developerSettings?["allowDevTools"] as? Bool ?? false
        let snippet = installedSnippets().first { $0["name"] as? String == "cdm" }
        snippetInstalled = snippet != nil
        let bundle = snippet?["content"] as? String ?? ""
        if hotLoadedVersions == nil {
            snippetTakesLiveSettings = bundle.contains("__cdm.configure")
            let modsLine = bundle.split(separator: "\n").first { $0.hasPrefix("// Mods: ") } ?? ""
            loadedVersions = Dictionary(modsLine.dropFirst(9).split(separator: ", ").compactMap { item in
                let parts = item.split(separator: "@")
                return parts.count == 2 ? (String(parts[0]), String(parts[1])) : nil
            }, uniquingKeysWith: { first, _ in first })
        }
        if !selfXssCleared {
            let preferences = readJSON(claudeData.appendingPathComponent("Preferences"))
            let devtools = (preferences?["electron"] as? [String: Any])?["devtools"] as? [String: Any]
            let dtPrefs = devtools?["preferences"] as? [String: Any]
            if (dtPrefs?["disable-self-xss-warning"] as? String) == "true" { selfXssCleared = true }
        }
    }

    private func readJSON(_ url: URL) -> [String: Any]? {
        guard let data = try? Data(contentsOf: url) else { return nil }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
    }

    private func installedSnippets() -> [[String: Any]] {
        let preferences = readJSON(claudeData.appendingPathComponent("Preferences"))
        let devtools = (preferences?["electron"] as? [String: Any])?["devtools"] as? [String: Any]
        let snippets = (devtools?["preferences"] as? [String: Any])?["script-snippets"] as? String ?? "[]"
        return (try? JSONSerialization.jsonObject(with: Data(snippets.utf8))) as? [[String: Any]] ?? []
    }

    // MARK: Mods and their settings

    private var settingsURL: URL { URL(fileURLWithPath: repoPath).appendingPathComponent("settings.json") }

    func loadMods() {
        let folder = URL(fileURLWithPath: repoPath).appendingPathComponent("mods")
        let ids = (try? FileManager.default.contentsOfDirectory(atPath: folder.path)) ?? []
        mods = ids.sorted().compactMap { id in
            readJSON(folder.appendingPathComponent(id).appendingPathComponent("manifest.json")).map(ModInfo.init)
        }
        modSettings = readJSON(settingsURL) ?? ["mods": [String: Any]()]
    }

    private func entry(_ mod: ModInfo) -> [String: Any] {
        (modSettings["mods"] as? [String: Any])?[mod.id] as? [String: Any] ?? [:]
    }

    var installed: [ModInfo] { mods.filter(isInstalled) }

    func isInstalled(_ mod: ModInfo) -> Bool { (modSettings["mods"] as? [String: Any])?[mod.id] != nil }

    func isOn(_ mod: ModInfo) -> Bool { entry(mod)["enabled"] as? Bool ?? true }

    func install(_ mod: ModInfo) {
        update(mod) { $0["enabled"] = true }
        tab = .installed
    }

    func remove(_ mod: ModInfo) {
        var all = modSettings["mods"] as? [String: Any] ?? [:]
        all[mod.id] = nil
        modSettings["mods"] = all
        save()
    }

    func value(_ mod: ModInfo, _ spec: SettingSpec) -> Any? {
        (entry(mod)["settings"] as? [String: Any])?[spec.key] ?? spec.defaultValue
    }

    func setOn(_ mod: ModInfo, _ on: Bool) {
        update(mod) { $0["enabled"] = on }
    }

    func setValue(_ mod: ModInfo, _ spec: SettingSpec, _ value: Any) {
        update(mod) { entry in
            var settings = entry["settings"] as? [String: Any] ?? [:]
            settings[spec.key] = value
            entry["settings"] = settings
        }
    }

    /// The changed settings of mods running in Claude, which can restart with them there.
    private var liveChanges: [String: [String: Any]] {
        let now = running(modSettings), before = running(appliedSettings)
        var changes: [String: [String: Any]] = [:]
        for (id, new) in now {
            // A mod whose code in Claude is older waits for the restart, settings included.
            guard let old = before[id], loadedVersions[id] == mods.first(where: { $0.id == id })?.version else { continue }
            let changed = new.filter { !($0.value as AnyObject).isEqual(old[$0.key]) }
            if !changed.isEmpty { changes[id] = changed }
        }
        return changes
    }

    /// Whether every waiting change is a setting that applies without restarting Claude.
    var changesApplyLive: Bool {
        ranMods && snippetTakesLiveSettings && claudeRunning
            && liveChanges.values.reduce(0) { $0 + $1.count } == pendingChanges
    }

    /// Sends the changed settings to the mods running in Claude, which restart with them.
    /// Uses clipboard paste (immune to IME & CodeMirror auto-closing brackets) plus copy() ack.
    func applyLiveSettings() async {
        let changes = liveChanges
        guard !changes.isEmpty,
              let json = try? JSONSerialization.data(withJSONObject: changes, options: [.sortedKeys, .withoutEscapingSlashes])
        else { return }
        let payload = String(decoding: json, as: UTF8.self)
        let command = "copy(JSON.stringify((() => { try { window.__cdm?.configure(\(payload)); return { ok: true }; } catch (e) { return { ok: false, error: String(e) }; } })()))"

        let pasteSnapshot = PasteboardSnapshot.capture()
        defer { pasteSnapshot.restore() }

        let sentinel = "__CDM_APPLY_SENTINEL__"
        var acked = false
        var stepLog = "start"

        let sent = await inDevTools("Applying settings…") { pid, devTools in
            let console = await focusDevToolsConsole(pid: pid, devTools: devTools)
            stepLog = console.detail
            guard console.ok else { return false }

            let pb = NSPasteboard.general
            func sendOnce() async -> String? {
                guard Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid) else { return nil }
                pb.clearContents()
                pb.setString(command, forType: .string)
                Automation.press(Key.v, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(220))
                guard Automation.isFocused(devTools, of: pid) else { return nil }
                pb.clearContents()
                pb.setString(sentinel, forType: .string)
                Automation.press(Key.enter, to: pid)
                var got: String?
                _ = await waitUntil(timeout: .milliseconds(3000), interval: .milliseconds(30)) {
                    guard let cur = pb.string(forType: .string), cur != sentinel, cur.hasPrefix("{") else { return false }
                    got = cur
                    return true
                }
                return got
            }

            try? await Task.sleep(for: .milliseconds(120))
            var ack = await sendOnce()
            if ack == nil && !selfXssCleared {
                // Unlock Chromium's one-time allow-pasting gate and retry once.
                guard Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid) else { return false }
                pb.clearContents()
                pb.setString("void 0", forType: .string)
                Automation.press(Key.v, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(160))
                Automation.press(Key.a, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(40))
                Automation.press(Key.delete, [], to: pid)
                try? await Task.sleep(for: .milliseconds(60))
                Automation.type("allow pasting", to: pid)
                try? await Task.sleep(for: .milliseconds(100))
                Automation.press(Key.enter, to: pid)
                try? await Task.sleep(for: .milliseconds(200))
                Automation.press(Key.a, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(40))
                Automation.press(Key.delete, [], to: pid)
                try? await Task.sleep(for: .milliseconds(80))
                ack = await sendOnce()
            }
            stepLog += " -> ack=\(ack ?? "nil")"
            if let ack, ack.contains("\"ok\":true") {
                acked = true
                return true
            }
            return false
        }

        // Claude came to the front for DevTools: give the window back to the user's next change.
        Automation.bringToFront(ProcessInfo.processInfo.processIdentifier)
        guard sent, acked else {
            log("Apply live settings failed [\(stepLog)]")
            message = "Couldn't apply settings. Try Hot reload."
            return
        }
        selfXssCleared = true
        needsPersistOnQuit = true
        var applied = appliedSettings["mods"] as? [String: Any] ?? [:]
        let current = modSettings["mods"] as? [String: Any] ?? [:]
        for id in changes.keys { applied[id] = current[id] }
        appliedSettings["mods"] = applied
        log("Applied live settings: \(changes.keys.sorted().joined(separator: ", "))")
        message = "Applied in Claude."
    }

    /// Whether hot reload can inject the latest bundle directly into the running Claude window.
    var canHotReload: Bool {
        developerMode && claudeRunning && Automation.isAllowed
    }

    /// Ensures DevTools' Console input has keyboard focus, strictly verifying focus stays on devTools
    /// so keystrokes can never leak into a Claude chat box.
    private func focusDevToolsConsole(pid: pid_t, devTools: AXUIElement) async -> (ok: Bool, detail: String) {
        for attempt in 1...3 {
            Automation.focusWindow(devTools)
            try? await Task.sleep(for: .milliseconds(attempt == 1 ? 260 : 350))
            guard Automation.isFocused(devTools, of: pid) else { continue }
            if Automation.isInConsole(of: pid) {
                return (true, "alreadyInConsole(attempt=\(attempt))")
            }
            if attempt > 1 && Automation.isInCommandMenu(of: pid) {
                Automation.press(Key.escape, [], to: pid)
                try? await Task.sleep(for: .milliseconds(120))
                guard Automation.isFocused(devTools, of: pid) else { continue }
            }
            Automation.press(Key.p, [.maskCommand, .maskShift], to: pid)
            let menuReady = await waitUntil(timeout: .milliseconds(1500), interval: .milliseconds(40)) {
                Automation.isFocused(devTools, of: pid) && Automation.isInCommandMenu(of: pid)
            }
            if !menuReady { continue }
            Automation.type("Show Console", to: pid)
            try? await Task.sleep(for: .milliseconds(220))
            guard Automation.isFocused(devTools, of: pid) else { continue }
            Automation.press(Key.enter, to: pid)
            let consoleReady = await waitUntil(timeout: .milliseconds(1800), interval: .milliseconds(40)) {
                Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid)
            }
            if consoleReady {
                return (true, "viaCommandMenu(attempt=\(attempt))")
            }
        }
        return (false, "consoleTimeout(focused=\(Automation.isFocused(devTools, of: pid)), role=\(Automation.focusedRole(of: pid)))")
    }

    /// Reclaims focus back to `devTools` Console when Claude's own main window steals focus
    /// (for example right after a DevTools Console `copy(...)` call), while never pulling
    /// focus back if the user switched to a different application.
    private func ensureDevToolsConsoleFocus(pid: pid_t, devTools: AXUIElement) async -> Bool {
        if Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid) {
            return true
        }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
            return false
        }
        Automation.focusWindow(devTools)
        let ready = await waitUntil(timeout: .milliseconds(500), interval: .milliseconds(30)) {
            Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid)
        }
        if ready { return true }
        return await focusDevToolsConsole(pid: pid, devTools: devTools).ok
    }

    /// Rebuilds the latest runtime + enabled mods bundle from disk and injects it directly into
    /// the running Claude Desktop window without restarting Claude or interrupting active sessions.
    func hotReloadMods() async {
        guard developerMode else {
            message = "Turn on Developer Mode once (Restart Claude) before hot reloading."
            return
        }
        guard claudeRunning else {
            message = "Open Claude first."
            return
        }
        loadMods()
        save()

        let enabledMods = installed.filter(isOn)
        var bundleText: String?
        var assetsText: String?
        let needPrimeAssets = !hotAssetsPrimed && !enabledMods.isEmpty
        if !enabledMods.isEmpty {
            // When assets are already primed and multiple mods are enabled, upgrade via small
            // O(1) payloads (10 KB runtime + one mod at a time, <=50 KB each) so CodeMirror paste
            // stays under ~260ms even with dozens of mods installed.
            if !needPrimeAssets {
                let ok = await hotReloadIncrementalAll(enabledMods)
                if ok { return }
            }
            busy = "Bundling mods…"
            // Always use the compact JS bundle (~68 KB) for top-level DevTools Console execution
            // (zero eval -> bypasses page CSP), and prime large JSON assets once via JSON.parse.
            let buildOutput = await runScript("install.py", arguments: ["--hot-bundle"])
            let bundleURL = URL(fileURLWithPath: repoPath).appendingPathComponent("dist/cdm-hot.js")
            guard buildOutput == "Done.",
                  let text = try? String(contentsOf: bundleURL, encoding: .utf8),
                  !text.isEmpty else {
                busy = nil
                message = buildOutput == "Done." ? "Couldn't read built bundle." : buildOutput
                return
            }
            bundleText = text
            if needPrimeAssets {
                let assetsURL = URL(fileURLWithPath: repoPath).appendingPathComponent("dist/cdm-assets.json")
                if let a = try? String(contentsOf: assetsURL, encoding: .utf8), a.count > 2 {
                    assetsText = a
                }
            }
        }

        let pasteSnapshot = PasteboardSnapshot.capture()
        defer { pasteSnapshot.restore() }

        let needUnlock = !selfXssCleared && bundleText != nil
        var stepLog = "start"
        var verifiedMods: [String]?
        var execError: String?
        let sentinel = "__CDM_RELOAD_SENTINEL__"

        let sent = await inDevTools("Hot-reloading mods…") { pid, devTools in
            let console = await focusDevToolsConsole(pid: pid, devTools: devTools)
            stepLog = console.detail
            guard console.ok else { return false }
            stepLog += " -> inConsole(unlock=\(needUnlock))"

            let pb = NSPasteboard.general

            func runSnippet(_ js: String, pasteDelayMs: Int = 240, expectPrefix: String? = nil, waitTimeoutMs: Int = 4000) async -> String? {
                for attempt in 1...2 {
                    guard await ensureDevToolsConsoleFocus(pid: pid, devTools: devTools) else { return nil }
                    if attempt > 1 {
                        Automation.press(Key.a, .maskCommand, to: pid)
                        try? await Task.sleep(for: .milliseconds(40))
                        Automation.press(Key.delete, [], to: pid)
                        try? await Task.sleep(for: .milliseconds(60))
                        guard await ensureDevToolsConsoleFocus(pid: pid, devTools: devTools) else { return nil }
                    }
                    pb.clearContents()
                    pb.setString(js, forType: .string)
                    Automation.press(Key.v, .maskCommand, to: pid)
                    try? await Task.sleep(for: .milliseconds(pasteDelayMs))
                    if !Automation.isFocused(devTools, of: pid) {
                        guard await ensureDevToolsConsoleFocus(pid: pid, devTools: devTools) else { return nil }
                    }
                    guard Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid) else { continue }
                    if expectPrefix != nil {
                        pb.clearContents()
                        pb.setString(sentinel, forType: .string)
                    }
                    Automation.press(Key.enter, to: pid)
                    if let prefix = expectPrefix {
                        var result: String?
                        _ = await waitUntil(timeout: .milliseconds(waitTimeoutMs), interval: .milliseconds(30)) {
                            guard let cur = pb.string(forType: .string), cur != sentinel, cur.hasPrefix(prefix) else { return false }
                            result = cur
                            return true
                        }
                        if result != nil { return result }
                        continue
                    }
                    try? await Task.sleep(for: .milliseconds(80))
                    return nil
                }
                return nil
            }

            func unlockSelfXss() async {
                guard await ensureDevToolsConsoleFocus(pid: pid, devTools: devTools) else { return }
                pb.clearContents()
                pb.setString("void 0", forType: .string)
                Automation.press(Key.v, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(180))
                guard Automation.isFocused(devTools, of: pid) else { return }
                Automation.press(Key.a, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(40))
                Automation.press(Key.delete, [], to: pid)
                try? await Task.sleep(for: .milliseconds(60))
                guard Automation.isFocused(devTools, of: pid) else { return }
                Automation.type("allow pasting", to: pid)
                try? await Task.sleep(for: .milliseconds(120))
                guard Automation.isFocused(devTools, of: pid) else { return }
                Automation.press(Key.enter, to: pid)
                try? await Task.sleep(for: .milliseconds(220))
                guard Automation.isFocused(devTools, of: pid) else { return }
                Automation.press(Key.a, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(40))
                Automation.press(Key.delete, [], to: pid)
                try? await Task.sleep(for: .milliseconds(80))
            }

            try? await Task.sleep(for: .milliseconds(150))
            if needUnlock {
                await unlockSelfXss()
            }

            if let code = bundleText {
                // Step 1 (only if window.__cdmAssets isn't already populated in the live page):
                // prime large JSON assets via lock-step Base64 chunks + JSON.parse (zero eval).
                if let assetsJson = assetsText {
                    let probeExpr = "copy(window.__cdmAssets&&Object.values(window.__cdmAssets).some(m=>m&&Object.keys(m).length)?\"cdm:cached\":\"cdm:need\")"
                    var cacheProbe = await runSnippet(probeExpr, pasteDelayMs: 220, expectPrefix: "cdm:", waitTimeoutMs: 2500)
                    if cacheProbe == nil {
                        await unlockSelfXss()
                        cacheProbe = await runSnippet(probeExpr, pasteDelayMs: 240, expectPrefix: "cdm:", waitTimeoutMs: 2500)
                    }
                    if cacheProbe == "cdm:cached" {
                        stepLog += " -> assetsReused"
                    } else {
                        let b64 = Data(assetsJson.utf8).base64EncodedString()
                        let chunkSize = 120_000
                        var chunks: [String] = []
                        var idx = b64.startIndex
                        while idx < b64.endIndex {
                            let end = b64.index(idx, offsetBy: chunkSize, limitedBy: b64.endIndex) ?? b64.endIndex
                            chunks.append(String(b64[idx..<end]))
                            idx = end
                        }
                        var initAck = await runSnippet("copy((window.__cdmB64=[],clear(),\"c0\"))", pasteDelayMs: 240, expectPrefix: "c0")
                        if initAck == nil {
                            await unlockSelfXss()
                            initAck = await runSnippet("copy((window.__cdmB64=[],clear(),\"c0\"))", pasteDelayMs: 260, expectPrefix: "c0")
                        }
                        guard initAck != nil else {
                            stepLog += " -> initFailed(focused=\(Automation.isFocused(devTools, of: pid)), role=\(Automation.focusedRole(of: pid)), pb=\(pb.string(forType: .string)?.prefix(24) ?? "nil"))"
                            return false
                        }
                        for (i, chunk) in chunks.enumerated() {
                            let want = "c\(i + 1)"
                            let got = await runSnippet("copy((window.__cdmB64[\(i)]=\"\(chunk)\",clear(),\"\(want)\"))", pasteDelayMs: 320, expectPrefix: want, waitTimeoutMs: 6000)
                            guard got != nil else {
                                stepLog += " -> assetChunkFailed(\(i + 1)/\(chunks.count))"
                                return false
                            }
                        }
                        let parseAssetsJs = """
                        copy(JSON.stringify((() => {
                          try {
                            const bin = atob(window.__cdmB64.join(""));
                            const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
                            const parsed = JSON.parse(new TextDecoder().decode(bytes));
                            delete window.__cdmB64;
                            window.__cdmAssets = Object.assign(window.__cdmAssets || {}, parsed);
                            clear();
                            return { ok: true, keys: Object.keys(parsed) };
                          } catch (e) {
                            delete window.__cdmB64;
                            return { ok: false, error: String(e && e.stack || e) };
                          }
                        })()))
                        """.replacingOccurrences(of: "\n", with: " ")
                        let assetAck = await runSnippet(parseAssetsJs, pasteDelayMs: 240, expectPrefix: "{", waitTimeoutMs: 5000)
                        guard let assetAck, assetAck.contains("\"ok\":true") else {
                            stepLog += " -> assetParseFailed(\(assetAck ?? "nil"))"
                            return false
                        }
                        stepLog += " -> assetsPrimed(\(chunks.count))"
                    }
                }

                // Step 2: paste the compact JS bundle directly at Console top level (bypasses CSP).
                let wrapped = "copy(JSON.stringify((() => { try {\n\(code)\nreturn { ok: true, mods: window.__cdm?.mods ?? [] }; } catch (e) { return { ok: false, error: String(e && e.stack || e) }; } })()))"
                var ack = await runSnippet(wrapped, pasteDelayMs: 950, expectPrefix: "{", waitTimeoutMs: 8000)
                if ack == nil && assetsText == nil {
                    await unlockSelfXss()
                    ack = await runSnippet(wrapped, pasteDelayMs: 450, expectPrefix: "{", waitTimeoutMs: 6000)
                }
                stepLog += " -> bundleAck=\(ack != nil)"
                if let ack, let data = ack.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    if obj["ok"] as? Bool == true {
                        verifiedMods = obj["mods"] as? [String] ?? []
                        return true
                    } else {
                        execError = obj["error"] as? String ?? "unknown error"
                        stepLog += " -> execError(\(execError ?? ""))"
                        return false
                    }
                }
                return false
            } else {
                let ack = await runSnippet(
                    "copy(JSON.stringify((() => { window.__cdm?.destroy(); return { ok: true, mods: [] }; })()))",
                    pasteDelayMs: 120, expectPrefix: "{", waitTimeoutMs: 3000
                )
                stepLog += " -> destroyed ack=\(ack != nil)"
                if ack != nil {
                    verifiedMods = []
                    return true
                }
                return false
            }
        }

        Automation.bringToFront(ProcessInfo.processInfo.processIdentifier)
        guard sent, let confirmed = verifiedMods else {
            if let execError { message = "Hot reload error: \(execError.prefix(120))" }
            log("Hot reload failed: \(message ?? "unknown") [\(stepLog)]")
            return
        }

        if bundleText != nil {
            selfXssCleared = true
            hotAssetsPrimed = true
            ranMods = true
            snippetTakesLiveSettings = true
        } else {
            ranMods = false
        }
        let versions = Dictionary(uniqueKeysWithValues: enabledMods.map { ($0.id, $0.version) })
        hotLoadedVersions = versions
        loadedVersions = versions
        appliedSettings = modSettings
        needsPersistOnQuit = true
        let mode = bundleText == nil ? "cleared" : (assetsText != nil ? "primed+hot" : "fast")
        let kb = (bundleText?.utf8.count ?? 0) / 1024
        log("Hot-reloaded mods (\(mode), \(kb) KB): \(confirmed.joined(separator: ", "))")
        message = bundleText == nil
            ? "Mods stopped in Claude (no restart)."
            : "Hot-reloaded in Claude (\(kb) KB, no restart)."
    }

    /// Re-initializes runtime v2 (~20 KB) and loads each enabled mod individually (~12-130 KB each)
    /// inside a single DevTools session so full hot reload stays fast without giant monolithic pastes.
    private func hotReloadIncrementalAll(_ enabledMods: [ModInfo]) async -> Bool {
        busy = "Bundling runtime & mods…"
        let rtBuild = await runScript("install.py", arguments: ["--hot-runtime"])
        let rtURL = URL(fileURLWithPath: repoPath).appendingPathComponent("dist/cdm-runtime.js")
        guard rtBuild == "Done.",
              let rtCode = try? String(contentsOf: rtURL, encoding: .utf8),
              !rtCode.isEmpty else {
            return false
        }

        var modPayloads: [(mod: ModInfo, code: String)] = []
        var totalBytes = rtCode.utf8.count
        for mod in enabledMods {
            let buildOutput = await runScript("install.py", arguments: ["--hot-mod", mod.id])
            let bundleURL = URL(fileURLWithPath: repoPath).appendingPathComponent("dist/cdm-mod-\(mod.id).js")
            guard buildOutput == "Done.",
                  let code = try? String(contentsOf: bundleURL, encoding: .utf8),
                  !code.isEmpty else {
                return false
            }
            totalBytes += code.utf8.count
            modPayloads.append((mod, code))
        }

        let pasteSnapshot = PasteboardSnapshot.capture()
        defer { pasteSnapshot.restore() }

        var rtOk = false
        var loaded: [String] = []
        let sentinel = "__CDM_INC_SENTINEL__"

        let sent = await inDevTools("Hot-reloading mods…") { pid, devTools in
            let console = await focusDevToolsConsole(pid: pid, devTools: devTools)
            guard console.ok else { return false }

            let pb = NSPasteboard.general
            func pasteAndAck(_ js: String, pasteDelayMs: Int, timeoutMs: Int) async -> String? {
                guard await ensureDevToolsConsoleFocus(pid: pid, devTools: devTools) else { return nil }
                pb.clearContents()
                pb.setString(js, forType: .string)
                Automation.press(Key.v, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(pasteDelayMs))
                if !Automation.isFocused(devTools, of: pid) {
                    guard await ensureDevToolsConsoleFocus(pid: pid, devTools: devTools) else { return nil }
                }
                guard Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid) else { return nil }
                pb.clearContents()
                pb.setString(sentinel, forType: .string)
                Automation.press(Key.enter, to: pid)
                var ack: String?
                _ = await waitUntil(timeout: .milliseconds(timeoutMs), interval: .milliseconds(30)) {
                    guard let cur = pb.string(forType: .string), cur != sentinel, cur.hasPrefix("{") else { return false }
                    ack = cur
                    return true
                }
                return ack
            }

            try? await Task.sleep(for: .milliseconds(120))
            let rtWrapped = "copy(JSON.stringify((() => { try {\n\(rtCode)\nclear();\nreturn { ok: true, rv: window.__cdm?.runtimeVersion ?? 0 }; } catch (e) { return { ok: false, error: String(e && e.stack || e) }; } })()))"
            guard let rtAck = await pasteAndAck(rtWrapped, pasteDelayMs: 260, timeoutMs: 4000),
                  rtAck.contains("\"ok\":true") else {
                return false
            }
            rtOk = true

            for item in modPayloads {
                let delayMs = item.code.utf8.count > 80_000 ? 420 : (item.code.utf8.count > 35_000 ? 320 : 220)
                let wrapped = "copy(JSON.stringify((() => { try { const r = \(item.code); clear(); return r; } catch (e) { return { ok: false, error: String(e && e.stack || e) }; } })()))"
                var ack = await pasteAndAck(wrapped, pasteDelayMs: delayMs, timeoutMs: 4500)
                if ack == nil || !(ack?.contains("\"ok\":true") ?? false) {
                    try? await Task.sleep(for: .milliseconds(160))
                    ack = await pasteAndAck(wrapped, pasteDelayMs: delayMs + 100, timeoutMs: 4500)
                }
                if let ack, ack.contains("\"ok\":true") {
                    loaded.append("\(item.mod.id)@\(item.mod.version)")
                }
            }
            return loaded.count == modPayloads.count
        }

        Automation.bringToFront(ProcessInfo.processInfo.processIdentifier)
        guard sent, rtOk else {
            log("Incremental runtime reload failed; falling back to monolithic bundle.")
            return false
        }
        guard loaded.count == enabledMods.count else {
            log("Incremental reload loaded \(loaded.count)/\(enabledMods.count) mods; falling back to monolithic bundle.")
            return false
        }
        selfXssCleared = true
        hotAssetsPrimed = true
        ranMods = true
        snippetTakesLiveSettings = true
        let versions = Dictionary(uniqueKeysWithValues: enabledMods.map { ($0.id, $0.version) })
        hotLoadedVersions = versions
        loadedVersions = versions
        appliedSettings = modSettings
        needsPersistOnQuit = true
        let kb = max(1, totalBytes / 1024)
        log("Hot-reloaded mods (incremental, \(kb) KB): \(loaded.joined(separator: ", "))")
        message = "Hot-reloaded \(loaded.count) mods (incremental, no restart)."
        return true
    }

    /// Incrementally hot-reloads a single mod (O(1) payload, ~10-60 KB) via runtime v2's
    /// window.__cdm.upsertMod / removeMod without restarting other running mods.
    func hotReloadSingleMod(_ modId: String) async {
        guard developerMode else {
            message = "Turn on Developer Mode once (Restart Claude) before hot reloading."
            return
        }
        guard claudeRunning else {
            message = "Open Claude first."
            return
        }
        loadMods()
        save()

        busy = "Bundling \(modId)…"
        let buildOutput = await runScript("install.py", arguments: ["--hot-mod", modId])
        let bundleURL = URL(fileURLWithPath: repoPath).appendingPathComponent("dist/cdm-mod-\(modId).js")
        guard buildOutput == "Done.",
              let code = try? String(contentsOf: bundleURL, encoding: .utf8),
              !code.isEmpty else {
            busy = nil
            message = buildOutput == "Done." ? "Couldn't read single-mod bundle." : buildOutput
            log("Hot reload failed: \(message ?? "unknown") [single-build:\(modId)]")
            return
        }

        let pasteSnapshot = PasteboardSnapshot.capture()
        var needFullReload = false
        var verifiedMods: [String]?
        var execError: String?
        var stepLog = "single(\(modId))"
        let sentinel = "__CDM_SINGLE_SENTINEL__"

        let sent = await inDevTools("Hot-reloading \(modId)…") { pid, devTools in
            let console = await focusDevToolsConsole(pid: pid, devTools: devTools)
            stepLog += " -> \(console.detail)"
            guard console.ok else { return false }

            let pb = NSPasteboard.general
            guard await ensureDevToolsConsoleFocus(pid: pid, devTools: devTools) else { return false }
            let wrapped = "copy(JSON.stringify((() => { try { return \(code); } catch (e) { return { ok: false, error: String(e && e.stack || e) }; } })()))"
            pb.clearContents()
            pb.setString(wrapped, forType: .string)
            Automation.press(Key.v, .maskCommand, to: pid)
            try? await Task.sleep(for: .milliseconds(260))
            if !Automation.isFocused(devTools, of: pid) {
                guard await ensureDevToolsConsoleFocus(pid: pid, devTools: devTools) else { return false }
            }
            guard Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid) else { return false }
            pb.clearContents()
            pb.setString(sentinel, forType: .string)
            Automation.press(Key.enter, to: pid)

            var ack: String?
            _ = await waitUntil(timeout: .milliseconds(4000), interval: .milliseconds(30)) {
                guard let cur = pb.string(forType: .string), cur != sentinel, cur.hasPrefix("{") else { return false }
                ack = cur
                return true
            }
            stepLog += " -> ack=\(ack != nil)"
            guard let ack, let data = ack.data(using: .utf8),
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                return false
            }
            if obj["needFullReload"] as? Bool == true {
                needFullReload = true
                return true
            }
            if obj["ok"] as? Bool == true {
                verifiedMods = obj["mods"] as? [String] ?? []
                return true
            }
            execError = obj["error"] as? String ?? "unknown error"
            stepLog += " -> execError(\(execError ?? ""))"
            return false
        }
        pasteSnapshot.restore()

        if sent && needFullReload {
            log("Single-mod reload (\(modId)) requires runtime v2; falling back to full hot reload.")
            await hotReloadMods()
            return
        }

        Automation.bringToFront(ProcessInfo.processInfo.processIdentifier)
        guard sent, let confirmed = verifiedMods else {
            if let execError { message = "Hot reload error: \(execError.prefix(120))" }
            log("Hot reload failed: \(message ?? "unknown") [\(stepLog)]")
            return
        }

        selfXssCleared = true
        ranMods = true
        snippetTakesLiveSettings = true
        let enabledMods = installed.filter(isOn)
        let versions = Dictionary(uniqueKeysWithValues: enabledMods.map { ($0.id, $0.version) })
        hotLoadedVersions = versions
        loadedVersions = versions
        appliedSettings = modSettings
        needsPersistOnQuit = true
        let kb = max(1, code.utf8.count / 1024)
        log("Hot-reloaded mod \(modId) (\(kb) KB): \(confirmed.joined(separator: ", "))")
        message = "Hot-reloaded \(modId) (\(kb) KB, no restart)."
    }

    /// Reads live runtime/mod DOM state out of Claude's DevTools Console into /tmp/cdm-verify.json
    /// using DevTools' built-in copy(...) helper while preserving the user's clipboard.
    func verifyLiveState() async {
        let outURL = URL(fileURLWithPath: "/tmp/cdm-verify.json")
        try? FileManager.default.removeItem(at: outURL)
        guard canHotReload else {
            let err = "{\"ok\":false,\"error\":\"canHotReload=false (developerMode=\(developerMode), claudeRunning=\(claudeRunning), a11y=\(Automation.isAllowed))\"}\n"
            try? err.write(to: outURL, atomically: true, encoding: .utf8)
            log("Verify skipped: canHotReload=false")
            return
        }

        let probe = """
        copy(JSON.stringify((() => {
          const summary = document.querySelector('[data-ssg-summary]');
          const nextBtn = summary?.querySelector('[data-ssg-next-btn]')?.textContent?.trim() || null;
          const pills = summary ? [...summary.querySelectorAll('[data-ssg-pill]')].map(b => ({
            state: b.getAttribute('data-ssg-pill'),
            text: b.textContent?.trim()
          })) : [];
          const focusTest = typeof window.__cdmFocusCurrent === 'function' ? window.__cdmFocusCurrent('unread') : null;
          const shortcuts = typeof window.__cdmShortcuts === 'function' ? window.__cdmShortcuts() : null;
          const topicBoard = typeof window.__cdmTopicBoard?.state === 'function' ? window.__cdmTopicBoard.state() : null;
          const rows = typeof window.__cdmStatusDebug === 'function' ? window.__cdmStatusDebug() : [];
          const styledRows = [...document.querySelectorAll('[data-ssg-state]')].map(el => {
            const r = el.getBoundingClientRect();
            const meta = el.querySelector(':scope > [data-ssg-meta]');
            const mr = meta?.getBoundingClientRect();
            const dec = el.querySelector('[data-row-decoration]');
            const dr = dec?.getBoundingClientRect();
            const dot = el.querySelector('.df-tab-dot-running, [data-attention], [role="status"], [data-cds="Pulse"]');
            const dotR = dot?.getBoundingClientRect();
            return {
              state: el.getAttribute('data-ssg-state'),
              timer: el.querySelector('[data-ssg-timer]')?.textContent || null,
              stale: el.querySelector('[data-ssg-timer]')?.getAttribute('data-ssg-stale') || null,
              hasOrbit: Boolean(el.querySelector(':scope > [data-ssg-orbit]')),
              hasBgDot: Boolean(el.querySelector('[data-ssg-bg-dot]')),
              rowRect: { x: Math.round(r.x), w: Math.round(r.width), right: Math.round(r.right) },
              metaRect: mr ? { x: Math.round(mr.x), w: Math.round(mr.width), right: Math.round(mr.right) } : null,
              decRect: dr ? { x: Math.round(dr.x), w: Math.round(dr.width), right: Math.round(dr.right) } : null,
              dotRect: dotR ? { x: Math.round(dotR.x), w: Math.round(dotR.width), right: Math.round(dotR.right) } : null,
              children: [...el.children].map(c => ({
                tag: c.tagName,
                attrs: [...c.attributes].map(a => a.name).filter(n => n.startsWith('data-') || n === 'role'),
                rect: (() => { const b = c.getBoundingClientRect(); return { x: Math.round(b.x), w: Math.round(b.width), right: Math.round(b.right) }; })()
              })),
              title: el.querySelector('[data-row-main-button]')?.textContent?.trim()?.slice(0, 40) || ''
            };
          });
          const tRows = [...document.querySelectorAll('[data-transcript-row]')].slice(-12).map(el => ({
            turnKey: el.querySelector('[data-turn-key]')?.getAttribute('data-turn-key') || null,
            cds: [...el.querySelectorAll('[data-cds]')].map(c => c.getAttribute('data-cds')).slice(0, 6),
            testids: [...el.querySelectorAll('[data-testid]')].map(c => c.getAttribute('data-testid')).slice(0, 6),
            isFocused: el.hasAttribute('data-ssg-focus-block') || Boolean(el.querySelector('[data-ssg-focus-block]')),
            h: Math.round(el.getBoundingClientRect().height),
            text: (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 70)
          }));
          return {
            ok: true,
            at: new Date().toISOString(),
            url: location.href,
            runtimeVersion: window.__cdm?.runtimeVersion ?? 1,
            faulted: window.__cdm?.faulted ?? {},
            mods: window.__cdm?.mods ?? null,
            hasAssetsCache: Boolean(window.__cdmAssets && Object.values(window.__cdmAssets).some(m => m && Object.keys(m).length)),
            colorTabBlocks: document.querySelectorAll('[data-ct-section]').length,
            colorTabs: window.__cdmColorTabsDebug?.() ?? null,
            summaryMounted: Boolean(summary),
            summaryHidden: summary ? summary.hidden : null,
            summaryParentClass: summary?.parentElement?.className?.slice?.(0, 80) || null,
            nextBtn,
            shortcuts,
            focusTest,
            topicBoard,
            recentSessions: window.__cdmRecentDebug?.() ?? null,
            tabZhCn: window.__cdmTabZhDebug?.() ?? null,
            perfStats: window.__cdm?.stats?.() ?? null,
            pills,
            styledRowCount: styledRows.length,
            styledRows,
            transcriptTail: tRows,
            totalRows: rows.length,
            rows: rows.slice(0, 30)
          };
        })()))
        """.replacingOccurrences(of: "\n", with: " ")

        let pasteSnapshot = PasteboardSnapshot.capture()
        var captured: String?
        let sentinel = "__CDM_VERIFY_SENTINEL__"
        let prevFront = NSWorkspace.shared.frontmostApplication
        let needUnlock = !selfXssCleared

        let sent = await inDevTools("Verifying live mods…") { pid, devTools in
            let console = await focusDevToolsConsole(pid: pid, devTools: devTools)
            guard console.ok else { return false }

            let pb = NSPasteboard.general
            if needUnlock {
                pb.clearContents()
                pb.setString("void 0", forType: .string)
                Automation.press(Key.v, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(160))
                Automation.press(Key.a, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(40))
                Automation.press(Key.delete, [], to: pid)
                try? await Task.sleep(for: .milliseconds(60))
                Automation.type("allow pasting", to: pid)
                try? await Task.sleep(for: .milliseconds(100))
                Automation.press(Key.enter, to: pid)
                try? await Task.sleep(for: .milliseconds(180))
                Automation.press(Key.a, .maskCommand, to: pid)
                try? await Task.sleep(for: .milliseconds(40))
                Automation.press(Key.delete, [], to: pid)
                try? await Task.sleep(for: .milliseconds(80))
            }

            pb.clearContents()
            pb.setString(probe, forType: .string)
            Automation.press(Key.v, .maskCommand, to: pid)
            try? await Task.sleep(for: .milliseconds(220))
            // Replace clipboard with sentinel right before Enter so we can detect DevTools copy() completion.
            pb.clearContents()
            pb.setString(sentinel, forType: .string)
            Automation.press(Key.enter, to: pid)

            _ = await waitUntil(timeout: .milliseconds(2500), interval: .milliseconds(50)) {
                guard let cur = pb.string(forType: .string), cur != sentinel, cur.hasPrefix("{") else { return false }
                captured = cur
                return true
            }
            return true
        }

        pasteSnapshot.restore()
        if let prevFront, prevFront.bundleIdentifier != Bundle.main.bundleIdentifier {
            prevFront.activate()
            Automation.bringToFront(prevFront.processIdentifier)
        }

        if sent, let json = captured {
            selfXssCleared = true
            try? (json + "\n").write(to: outURL, atomically: true, encoding: .utf8)
            log("Verified live state (\(json.utf8.count) B)")
        } else {
            let err = "{\"ok\":false,\"sent\":\(sent),\"captured\":\(captured != nil),\"message\":\"\(message ?? "")\"}\n"
            try? err.write(to: outURL, atomically: true, encoding: .utf8)
            log("Verify failed: sent=\(sent), captured=\(captured != nil)")
        }
    }

    /// Imports a local JSON payload from /tmp/cdm-topic-import.json into window.__cdmTopicBoard.
    func importTopicsFromTempFile() async {
        let inURL = URL(fileURLWithPath: "/tmp/cdm-topic-import.json")
        let outURL = URL(fileURLWithPath: "/tmp/cdm-topic-import-ack.json")
        try? FileManager.default.removeItem(at: outURL)
        guard canHotReload,
              let raw = try? String(contentsOf: inURL, encoding: .utf8),
              !raw.isEmpty else {
            try? "{\"ok\":false,\"error\":\"missing input or canHotReload=false\"}\n".write(to: outURL, atomically: true, encoding: .utf8)
            return
        }
        let b64 = Data(raw.utf8).base64EncodedString()
        let cmd = """
        copy(JSON.stringify((() => {
          try {
            const bin = atob("\(b64)");
            const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
            const payload = JSON.parse(new TextDecoder().decode(bytes));
            return window.__cdmTopicBoard?.importBoard(payload, { openAfter: true }) ?? { ok: false, error: "topic-board not loaded" };
          } catch (e) {
            return { ok: false, error: String(e) };
          }
        })()))
        """.replacingOccurrences(of: "\n", with: " ")

        let pasteSnapshot = PasteboardSnapshot.capture()
        var captured: String?
        let sentinel = "__CDM_IMPORT_SENTINEL__"
        let sent = await inDevTools("Importing Topics…") { pid, devTools in
            let console = await focusDevToolsConsole(pid: pid, devTools: devTools)
            guard console.ok else { return false }
            let pb = NSPasteboard.general
            guard Automation.isFocused(devTools, of: pid) && Automation.isInConsole(of: pid) else { return false }
            pb.clearContents()
            pb.setString(cmd, forType: .string)
            Automation.press(Key.v, .maskCommand, to: pid)
            try? await Task.sleep(for: .milliseconds(260))
            guard Automation.isFocused(devTools, of: pid) else { return false }
            pb.clearContents()
            pb.setString(sentinel, forType: .string)
            Automation.press(Key.enter, to: pid)
            _ = await waitUntil(timeout: .milliseconds(3000), interval: .milliseconds(40)) {
                guard let cur = pb.string(forType: .string), cur != sentinel, cur.hasPrefix("{") else { return false }
                captured = cur
                return true
            }
            return true
        }
        pasteSnapshot.restore()
        if sent, let json = captured {
            try? (json + "\n").write(to: outURL, atomically: true, encoding: .utf8)
            log("Imported Topic Board data: \(json)")
        } else {
            try? "{\"ok\":false,\"sent\":\(sent)}\n".write(to: outURL, atomically: true, encoding: .utf8)
            log("Import Topic Board failed")
        }
    }

    private func update(_ mod: ModInfo, _ change: (inout [String: Any]) -> Void) {
        var all = modSettings["mods"] as? [String: Any] ?? [:]
        var modEntry = all[mod.id] as? [String: Any] ?? ["enabled": true, "settings": [String: Any]()]
        change(&modEntry)
        all[mod.id] = modEntry
        modSettings["mods"] = all
        save()
    }

    private func save() {
        let options: JSONSerialization.WritingOptions = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
        if let data = try? JSONSerialization.data(withJSONObject: modSettings, options: options) {
            try? data.write(to: settingsURL)
        }
    }

    /// The installed mods that are on, with every setting resolved: what Claude runs.
    private func running(_ settings: [String: Any]) -> [String: [String: Any]] {
        var result: [String: [String: Any]] = [:]
        for mod in mods {
            guard let entry = (settings["mods"] as? [String: Any])?[mod.id] as? [String: Any],
                  entry["enabled"] as? Bool ?? true else { continue }
            let values = entry["settings"] as? [String: Any] ?? [:]
            result[mod.id] = Dictionary(uniqueKeysWithValues: mod.settings.map {
                ($0.key, values[$0.key] ?? $0.defaultValue ?? NSNull())
            })
        }
        return result
    }

    /// How many mods and settings differ from what Claude runs: a mod turned on or off
    /// counts once, and so does each changed setting or new version of a mod that's on.
    var pendingChanges: Int {
        let now = running(modSettings), before = running(appliedSettings)
        return Set(now.keys).union(before.keys).reduce(0) { count, id in
            guard let new = now[id], let old = before[id] else { return count + 1 }
            let loaded = loadedVersions[id], version = mods.first { $0.id == id }?.version
            let newVersion = loaded != nil && loaded != version ? 1 : 0
            return count + newVersion + new.keys.filter { !(new[$0]! as AnyObject).isEqual(old[$0]) }.count
        }
    }

    // MARK: Updates

    /// Compares each mod's version with the one on the repository's upstream branch.
    /// Only looks: updating is always the user's click.
    func checkForUpdates() async {
        checkingForUpdates = true
        defer { checkingForUpdates = false }
        guard await git("fetch", "--quiet") != nil else {
            message = "Couldn't check for updates. Are you online?"
            return
        }
        var found: [String: String] = [:], notes: [String: String] = [:]
        for mod in mods {
            let manifest = "mods/\(mod.id)/manifest.json"
            guard let text = await git("show", "@{u}:\(manifest)"),
                  let json = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
                  let version = json["version"] as? String,
                  version.compare(mod.version, options: .numeric) == .orderedDescending else { continue }
            found[mod.id] = version
            // Optional: a commit titled "color-tabs 1.2.0: longer light (#1)" gives "longer light";
            // any other title gives no note.
            let subject = await git("log", "-1", "--format=%s", "@{u}", "--", manifest) ?? ""
            let prefix = "\(mod.id) \(version): "
            if subject.hasPrefix(prefix) {
                notes[mod.id] = String(subject.dropFirst(prefix.count))
                    .replacingOccurrences(of: #"\s*\(#\d+\)$"#, with: "", options: .regularExpression)
            }
        }
        updates = found
        updateNotes = notes
        let pulled = try? String(contentsOfFile: (repoPath as NSString).appendingPathComponent("app/VERSION"))
        let upstream = await git("show", "@{u}:app/VERSION")
        appUpdate = [pulled, upstream].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { $0.compare(appVersion, options: .numeric) == .orderedDescending }
            .max { $0.compare($1, options: .numeric) == .orderedAscending }
        lastChecked = Date()
    }

    var updateCount: Int { updates.count + (appUpdate == nil ? 0 : 1) }

    /// Pulls the repository: every mod's update and the catalog's new mods at once.
    func update() async {
        busy = "Updating…"
        message = nil
        let pulled = await git("pull", "--ff-only", "--quiet") != nil
        busy = nil
        guard pulled else {
            message = "Couldn't update: the folder has changes of its own. Run git pull in Terminal."
            return
        }
        loadMods()
        updates = [:]
        updateNotes = [:]
    }

    func updateAll() async {
        if !updates.isEmpty { await update() }
        if appUpdate != nil, message == nil { await updateApp() }
    }

    /// Pulls, then rebuilds this app with app/build.py and reopens it.
    func updateApp() async {
        busy = "Updating the app…"
        message = nil
        guard await git("pull", "--ff-only", "--quiet") != nil else {
            busy = nil
            message = "Couldn't update: the folder has changes of its own. Run git pull in Terminal."
            return
        }
        guard let python else {
            busy = nil
            message = "Python 3 wasn't found."
            return
        }
        // build.py won't replace a running app, so a shell waits for this one to quit first.
        // It reopens the app even if the build fails: the old version is still in place then.
        let log = FileManager.default.homeDirectoryForCurrentUser
            .appendingPathComponent("Library/Logs/Claude Desktop Mods update.log").path
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/sh")
        process.arguments = [
            "-c", #"while kill -0 "$1" 2>/dev/null; do sleep 0.2; done; "$2" "$3" > "$4" 2>&1; open "$5""#, "sh",
            String(ProcessInfo.processInfo.processIdentifier), python,
            (repoPath as NSString).appendingPathComponent("app/build.py"), log, Bundle.main.bundlePath,
        ]
        do {
            try process.run()
            NSApp.terminate(nil)
        } catch {
            busy = nil
            message = "Couldn't update the app: \(error.localizedDescription)"
        }
    }

    var hasModsOn: Bool { installed.contains(where: isOn) }

    /// Restarts Claude with the installed mods that are on, or without mods if none are.
    func applyChanges() async {
        await setEnabled(hasModsOn)
    }

    // MARK: Actions

    func setEnabled(_ on: Bool) async {
        busy = on ? "Turning on mods…" : "Turning off mods…"
        message = nil
        needsPersistOnQuit = false
        hotLoadedVersions = nil
        hotAssetsPrimed = false
        await quitClaude()
        // The scripts write Claude's settings while it's closed, then reopen it.
        let output = await runScript(on ? "install.py" : "uninstall.py")
        if busy?.hasPrefix("Turning") == true { busy = nil }
        loadMods()
        refresh()
        appliedSettings = on ? modSettings : [:]
        if busy == nil, message == nil { message = output }
    }

    /// Removes Claude Desktop Mods and nothing of Claude's own: uninstall.py takes the
    /// snippet out and gives Developer Mode back, then the login item and this app go.
    func uninstall() async {
        await setEnabled(false)
        try? await SMAppService.mainApp.unregister()
        try? FileManager.default.trashItem(at: Bundle.main.bundleURL, resultingItemURL: nil)
        NSApp.terminate(nil)
    }

    func setOpenAtLogin(_ on: Bool) {
        do {
            if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
        } catch {
            message = "Couldn't change Open at login: \(error.localizedDescription)"
        }
        refresh()
    }

    func allowAccessibility() {
        Automation.askForPermission()
        NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")!)
    }

    func relaunch() {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.createsNewApplicationInstance = true
        NSWorkspace.shared.openApplication(at: Bundle.main.bundleURL, configuration: configuration) { _, _ in
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
    }

    func openConfigFolder() {
        NSWorkspace.shared.open(URL(fileURLWithPath: repoPath))
    }

    private func applyAfterLaunch() async {
        // install.py reopens Claude before it exits, so the snippet it just saved isn't
        // in the last refresh yet.
        refresh()
        log("Claude launched")
        guard autoApply, enabled, Automation.isAllowed else {
            log("Not running mods: autoApply \(autoApply), enabled \(enabled), accessibility \(Automation.isAllowed)")
            return
        }
        guard let pid = claude?.processIdentifier else { return }
        waitingForPage = true
        defer { waitingForPage = false }
        busy = "Waiting for Claude to open…"
        let windowShown = await waitUntil(timeout: .seconds(30)) { !Automation.windowTitles(of: pid).isEmpty }
        log(windowShown ? "Claude's window is up" : "No Claude window after 30 s")
        // On all through the launch: a page keeps one Accessibility element, so a new element
        // means Claude replaced the page.
        keepWebPagesShown = true
        Automation.showWebPages(true, of: pid)
        defer {
            keepWebPagesShown = false
            Automation.showWebPages(false, of: pid)
        }
        // Claude's page loads a few seconds after its window: run before, and the mods would go
        // to Claude's own frame instead. Re-assert AXManualAccessibility periodically because
        // Electron drops the flag when set before mainView finishes initializing.
        var page: AXUIElement?
        var pagePolls = 0
        let pageFound = await waitUntil(timeout: .seconds(30), interval: .milliseconds(300)) {
            if pagePolls % 3 == 0 { Automation.showWebPages(true, of: pid) }
            pagePolls += 1
            page = claudePage(of: pid)
            return page != nil
        }
        log(pageFound ? "Page: \(address(of: page))" : "No claude.ai page after 30 s")
        try? await Task.sleep(for: pageLoadDelay)
        busy = nil
        let prevFront = NSWorkspace.shared.frontmostApplication
        // Should Claude replace its page soon after launch, the mods would go with it: watch a
        // while, and run them again on a new page.
        for run in 1...3 {
            page = claudePage(of: pid)
            await applyMods()
            log("Ran mods: \(message ?? "no message")")
            if !ranMods {
                needsApplyOnActivate = true
                log("Will retry mods automatically when Claude is activated")
                break
            }
            if run == 1, let prevFront,
               prevFront.bundleIdentifier != claudeBundleID,
               prevFront.bundleIdentifier != Bundle.main.bundleIdentifier {
                prevFront.activate()
                Automation.bringToFront(prevFront.processIdentifier)
            }
            var newPage: AXUIElement?
            let replaced = await waitUntil(timeout: .seconds(20), interval: .milliseconds(500)) {
                newPage = claudePage(of: pid)
                guard let newPage else { return false }
                return page.map { !CFEqual($0, newPage) } ?? true
            }
            guard replaced, run < 3 else { break }
            log("Claude replaced the page with \(address(of: newPage)), running mods again")
            try? await Task.sleep(for: pageLoadDelay)
        }
    }

    private func applyIfPendingOnActivate() async {
        guard needsApplyOnActivate, !ranMods, !waitingForPage, busy == nil, autoApply, enabled, Automation.isAllowed
        else { return }
        needsApplyOnActivate = false
        log("Claude activated with pending mods; retrying auto-apply")
        try? await Task.sleep(for: .milliseconds(350))
        await applyMods()
        log("Retry on activate: \(message ?? "no message")")
        if !ranMods {
            needsApplyOnActivate = true
        }
    }

    private func applyAfterReload() async {
        guard claudeLoadedPage(), !waitingForPage, busy == nil, autoApply, enabled, Automation.isAllowed,
              let pid = claude?.processIdentifier
        else { return }
        log("Claude reloaded its page")
        waitingForPage = true
        defer { waitingForPage = false }
        Automation.showWebPages(true, of: pid)
        var pagePolls = 0
        guard await waitUntil(timeout: .seconds(30), interval: .milliseconds(300), {
            if pagePolls % 3 == 0 { Automation.showWebPages(true, of: pid) }
            pagePolls += 1
            return claudePage(of: pid) != nil
        }) else {
            Automation.showWebPages(false, of: pid)
            log("No claude.ai page after 30 s, in \(Automation.windows(of: pid).count) window(s). Restarting this app may help.")
            needsApplyOnActivate = true
            return
        }
        try? await Task.sleep(for: pageLoadDelay)
        let prevFront = NSWorkspace.shared.frontmostApplication
        await applyMods()
        log("Ran mods: \(message ?? "no message")")
        if !ranMods {
            needsApplyOnActivate = true
        } else if let prevFront,
                  prevFront.bundleIdentifier != claudeBundleID,
                  prevFront.bundleIdentifier != Bundle.main.bundleIdentifier {
            prevFront.activate()
            Automation.bringToFront(prevFront.processIdentifier)
        }
    }

    /// Whether Claude's log noted a claude.ai page load since the last look.
    private func claudeLoadedPage() -> Bool {
        guard let file = try? FileHandle(forReadingFrom: claudeLog) else { return false }
        defer { try? file.close() }
        let size = (try? file.seekToEnd()) ?? 0
        // Claude starts a new log once this one is big enough.
        if size < claudeLogRead { claudeLogRead = 0 }
        guard size > claudeLogRead else { return false }
        try? file.seek(toOffset: claudeLogRead)
        let added = file.readDataToEndOfFile()
        claudeLogRead = size
        let text = String(decoding: added, as: UTF8.self)
        return text.contains("Loaded https://claude.ai") || text.contains("Loaded app://localhost")
    }

    private func claudePage(of pid: pid_t) -> AXUIElement? {
        for window in Automation.windows(of: pid) {
            if let page = Automation.webPage(in: window, where: { isClaudePage($0) }) { return page }
        }
        return nil
    }

    private func address(of page: AXUIElement?) -> String {
        var url: CFTypeRef?
        if let page { AXUIElementCopyAttributeValue(page, "AXURL" as CFString, &url) }
        return (url as? URL)?.absoluteString ?? "unknown"
    }

    func applyMods() async {
        ranMods = await inDevTools("Running mods…") { pid, devTools in
            for attempt in 1...2 {
                if attempt > 1 || !Automation.isFocused(devTools, of: pid) {
                    Automation.focusWindow(devTools)
                    try? await Task.sleep(for: .milliseconds(150))
                }
                guard Automation.isFocused(devTools, of: pid) else { continue }
                Automation.press(Key.p, .maskCommand, to: pid)
                // Types into Claude only while the cursor is in DevTools, never in a chat.
                let inMenu = await waitUntil(timeout: .milliseconds(1500), interval: .milliseconds(30)) {
                    Automation.isFocused(devTools, of: pid) && Automation.isInCommandMenu(of: pid)
                }
                guard inMenu else { continue }
                Automation.type("!cdm", to: pid)
                try? await Task.sleep(for: .milliseconds(150))
                guard Automation.isFocused(devTools, of: pid) && Automation.isInCommandMenu(of: pid) else { continue }
                Automation.press(Key.enter, to: pid)
                return true
            }
            return false
        }
        if ranMods {
            hotAssetsPrimed = true
            message = "Mods running."
        }
    }

    /// Opens Claude's DevTools tucked off-screen, runs `steps` in it, then closes it.
    private func inDevTools(_ status: String, _ steps: (pid_t, AXUIElement) async -> Bool) async -> Bool {
        guard Automation.isAllowed else {
            message = "Allow Claude Desktop Mods in Accessibility first."
            return false
        }
        guard let claude else {
            message = "Open Claude first."
            return false
        }
        let pid = claude.processIdentifier
        busy = status
        message = nil
        defer { busy = nil }

        if NSWorkspace.shared.frontmostApplication != claude {
            claude.activate()
            Automation.bringToFront(pid)
            _ = await waitUntil(timeout: .seconds(2), interval: .milliseconds(30)) {
                NSWorkspace.shared.frontmostApplication == claude
            }
        }

        Automation.showWebPages(true, of: pid)
        defer { if !keepWebPagesShown { Automation.showWebPages(false, of: pid) } }
        // ⌥⌘I would close a DevTools left open, by the user or by a run that failed.
        let existingDT = Automation.windows(of: pid).filter(Automation.isDevTools)
        if !existingDT.isEmpty {
            for window in existingDT { Automation.close(window) }
            _ = await waitUntil(timeout: .seconds(2), interval: .milliseconds(50)) {
                Automation.windows(of: pid).allSatisfy { !Automation.isDevTools($0) }
            }
        }
        let known = Automation.windows(of: pid)
        // Focus Claude's main window before querying AXWebArea so Electron has an active
        // BrowserWindow even after a background stealth-relaunch.
        if let mainWin = known.first(where: { !Automation.isDevTools($0) }) {
            Automation.focusWindow(mainWin)
        }
        var claudePageEl: AXUIElement?
        _ = await waitUntil(timeout: .milliseconds(600), interval: .milliseconds(50)) {
            claudePageEl = Automation.windows(of: pid).lazy.compactMap {
                Automation.webPage(in: $0) { isClaudePage($0) }
            }.first
            return claudePageEl != nil
        }

        func focusClaudePageAndToggleDevTools(useMenuFallback: Bool) async {
            if NSWorkspace.shared.frontmostApplication != claude {
                claude.activate()
                Automation.bringToFront(pid)
                _ = await waitUntil(timeout: .milliseconds(600), interval: .milliseconds(30)) {
                    NSWorkspace.shared.frontmostApplication == claude
                }
            }
            let currentWindows = Automation.windows(of: pid)
            if let mainWin = currentWindows.first(where: { !Automation.isDevTools($0) }) {
                Automation.focusWindow(mainWin)
            }
            if let page = claudePageEl ?? currentWindows.lazy.compactMap({ Automation.webPage(in: $0) { isClaudePage($0) } }).first {
                AXUIElementSetAttributeValue(page, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            }
            try? await Task.sleep(for: .milliseconds(80))
            if useMenuFallback && Automation.clickMenuItem(path: ["Developer", "Show Dev Tools"], of: pid) {
                return
            }
            Automation.press(Key.i, [.maskCommand, .maskAlternate], to: pid)
        }

        func waitForNewDevTools(timeout: Duration) async -> AXUIElement? {
            var opened: AXUIElement?
            _ = await waitUntil(timeout: timeout, interval: .milliseconds(50)) {
                opened = Automation.windows(of: pid).first { window in
                    !known.contains { CFEqual($0, window) } && Automation.isDevTools(window)
                }
                return opened != nil
            }
            return opened
        }

        await focusClaudePageAndToggleDevTools(useMenuFallback: false)
        var found = await waitForNewDevTools(timeout: .seconds(3))
        if found == nil {
            Automation.showWebPages(true, of: pid)
            await focusClaudePageAndToggleDevTools(useMenuFallback: true)
            found = await waitForNewDevTools(timeout: .seconds(6))
        }
        if found == nil {
            await focusClaudePageAndToggleDevTools(useMenuFallback: false)
            found = await waitForNewDevTools(timeout: .seconds(6))
        }
        guard let devTools = found else {
            let frontID = NSWorkspace.shared.frontmostApplication?.bundleIdentifier ?? "nil"
            log("inDevTools failed: frontmost=\(frontID), windows=\(Automation.windowTitles(of: pid)), pageFound=\(claudePageEl != nil), devMode=\(developerMode)")
            message = developerMode
                ? "DevTools didn't open (Claude window wasn't focused). Bring Claude to front and retry."
                : "DevTools didn't open. Are mods turned on?"
            return false
        }
        Automation.tuckAway(devTools)
        if NSWorkspace.shared.frontmostApplication != claude {
            claude.activate()
            Automation.bringToFront(pid)
            _ = await waitUntil(timeout: .milliseconds(500), interval: .milliseconds(30)) {
                NSWorkspace.shared.frontmostApplication == claude
            }
        }
        Automation.focusWindow(devTools)
        try? await Task.sleep(for: .milliseconds(80))

        let done = await steps(pid, devTools)
        // Lets DevTools hand the code to the page before its window goes.
        try? await Task.sleep(for: .milliseconds(300))
        Automation.close(devTools)
        if !done { message = "DevTools didn't respond. Try again." }
        return done
    }

    private func quitClaude() async {
        guard let claude else { return }
        claude.terminate()
        if !(await waitUntil(timeout: .seconds(20)) { claude.isTerminated }) {
            busy = "Quit Claude to continue…"
            _ = await waitUntil(timeout: .seconds(600)) { claude.isTerminated }
        }
    }

    private func git(_ arguments: String...) async -> String? {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/bin/git")
        process.arguments = ["-C", repoPath] + arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        return await withCheckedContinuation { continuation in
            process.terminationHandler = { _ in
                let output = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
                continuation.resume(returning: process.terminationStatus == 0
                    ? output.trimmingCharacters(in: .whitespacesAndNewlines) : nil)
            }
            do { try process.run() } catch { continuation.resume(returning: nil) }
        }
    }

    private var python: String? {
        ["/opt/homebrew/bin/python3", "/usr/local/bin/python3", "/usr/bin/python3"]
            .first(where: FileManager.default.isExecutableFile(atPath:))
    }

    private func runScript(_ name: String, arguments: [String] = []) async -> String {
        guard let python else { return "Python 3 wasn't found." }
        let process = Process()
        process.executableURL = URL(fileURLWithPath: python)
        process.arguments = [(repoPath as NSString).appendingPathComponent(name)] + arguments
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = pipe
        return await withCheckedContinuation { continuation in
            process.terminationHandler = { _ in
                let output = String(decoding: pipe.fileHandleForReading.readDataToEndOfFile(), as: UTF8.self)
                let lastLine = output.split(separator: "\n").last.map(String.init) ?? ""
                continuation.resume(returning: process.terminationStatus == 0 ? "Done." : "Failed: \(lastLine)")
            }
            do { try process.run() } catch { continuation.resume(returning: "Failed: \(error.localizedDescription)") }
        }
    }
}

// MARK: - Views

struct Card<Content: View>: View {
    @ViewBuilder var content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 0) { content }
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Color.card, in: RoundedRectangle(cornerRadius: 12))
            .overlay(RoundedRectangle(cornerRadius: 12).strokeBorder(Color.hairline))
    }
}

// macOS draws its own switch in the system accent color, so this one always draws the app's blue.
struct Switch: View {
    @Binding var isOn: Bool
    @Environment(\.isEnabled) private var isEnabled

    var body: some View {
        ZStack(alignment: isOn ? .trailing : .leading) {
            Capsule()
                .fill(isOn ? Color.accent : Color.secondary.opacity(0.3))
                .frame(width: 38, height: 22)
            Circle()
                .fill(Color.knob)
                .frame(width: 16, height: 16)
                .padding(3)
        }
        .animation(.easeOut(duration: 0.15), value: isOn)
        .contentShape(Capsule())
        .onTapGesture { isOn.toggle() }
        .opacity(isEnabled ? 1 : 0.5)
    }
}

struct SwitchStyle: ToggleStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 12) {
            configuration.label
            Spacer(minLength: 8)
            Switch(isOn: configuration.$isOn)
        }
        .contentShape(Rectangle())
        .onTapGesture { configuration.isOn.toggle() }
    }
}

struct AppButtonStyle: ButtonStyle {
    var prominent = false
    var destructive = false
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12.5, weight: .medium))
            .padding(.horizontal, 12)
            .padding(.vertical, 6)
            .foregroundStyle(prominent ? Color.knob : destructive ? Color.red : Color.primary)
            .background(prominent ? Color.accent : Color.clear, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(prominent ? Color.clear : Color.outline))
            .contentShape(RoundedRectangle(cornerRadius: 8))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

struct Badge: View {
    let text: String
    let color: Color
    var body: some View {
        Text(text)
            .font(.system(size: 11.5, weight: .medium))
            .foregroundStyle(color)
            .padding(.horizontal, 8)
            .padding(.vertical, 3)
            .background(color.opacity(0.14), in: RoundedRectangle(cornerRadius: 6))
    }
}

struct ModIcon: View {
    let mod: ModInfo

    var body: some View {
        Image(systemName: mod.symbol)
            .font(.system(size: 15))
            .foregroundStyle(mod.color)
            .frame(width: 34, height: 34)
            .background(mod.color.opacity(0.2), in: RoundedRectangle(cornerRadius: 9))
    }
}

/// A mod's icon, name, version and description: the start of its row in every list.
struct ModTitle: View {
    let mod: ModInfo
    /// A newer version, shown after the current one.
    var update: String?
    var body: some View {
        HStack(spacing: 12) {
            ModIcon(mod: mod)
            VStack(alignment: .leading, spacing: 2) {
                HStack(spacing: 5) {
                    Text(mod.name).font(.system(size: 13.5, weight: .semibold))
                    Text(mod.version).font(.system(size: 12)).foregroundStyle(Color.muted)
                    if let update {
                        Text("→ \(update)").font(.system(size: 12, weight: .medium)).foregroundStyle(Color.accent)
                    }
                }
                Text(mod.description).font(.system(size: 12)).foregroundStyle(Color.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

/// One line of a page's list, padded like the page header and followed by a hairline.
struct ListRow<Content: View>: View {
    var vertical: CGFloat = 12
    @ViewBuilder var content: Content
    var body: some View {
        VStack(spacing: 0) {
            content
                .padding(.horizontal, 20)
                .padding(.vertical, vertical)
            Divider().overlay(Color.hairline)
        }
    }
}

struct ToggleRow: View {
    let title: String
    let detail: String
    @Binding var isOn: Bool

    var body: some View {
        ListRow {
            Toggle(isOn: $isOn) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(.system(size: 13, weight: .medium))
                    Text(detail).font(.system(size: 12)).foregroundStyle(Color.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .toggleStyle(SwitchStyle())
        }
    }
}

/// An installed mod: its switch, and behind the sliders button its settings and Remove.
struct InstalledRow: View {
    @EnvironmentObject var model: Model
    let mod: ModInfo

    var body: some View {
        let isOpen = model.openSettings == mod.id
        VStack(spacing: 0) {
            ListRow {
                HStack(spacing: 12) {
                    ModTitle(mod: mod, update: model.updates[mod.id])
                    Spacer(minLength: 8)
                    if model.updates[mod.id] != nil {
                        Button("Update") { Task { await model.update() } }
                            .buttonStyle(AppButtonStyle())
                            .disabled(model.busy != nil)
                    }
                    if !mod.visibleSettings.isEmpty {
                        Button {
                            model.openSettings = isOpen ? nil : mod.id
                        } label: {
                            Image(systemName: "slider.horizontal.3")
                                .font(.system(size: 14, weight: .medium))
                                .foregroundStyle(isOpen ? Color.accent : Color.primary.opacity(0.75))
                                .frame(width: 26, height: 26)
                                .background(isOpen ? Color.accent.opacity(0.14) : .clear, in: RoundedRectangle(cornerRadius: 6))
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .help("Settings")
                    }
                    Switch(isOn: Binding(get: { model.isOn(mod) }, set: { model.setOn(mod, $0) }))
                }
            }
            if isOpen {
                VStack(spacing: 0) {
                    ModPreviewCard(mod: mod)
                    ForEach(mod.visibleSettings) { spec in
                        SettingRow(mod: mod, spec: spec)
                    }
                    HStack {
                        Text("By \(mod.author)").font(.system(size: 12)).foregroundStyle(Color.muted)
                        Spacer()
                        Button {
                            model.openSettings = nil
                            model.remove(mod)
                        } label: {
                            Label("Remove", systemImage: "trash")
                        }
                        .buttonStyle(AppButtonStyle(destructive: true))
                    }
                    .padding(.horizontal, 20)
                    .padding(.vertical, 10)
                }
                .padding(.leading, 46)
                .background(Color.primary.opacity(0.025))
                Divider().overlay(Color.hairline)
            }
        }
    }
}

struct SettingRow: View {
    @EnvironmentObject var model: Model
    let mod: ModInfo
    let spec: SettingSpec

    var body: some View {
        switch spec.type {
        case "toggle":
            ToggleRow(
                title: spec.label,
                detail: spec.detail,
                isOn: Binding(get: { model.value(mod, spec) as? Bool ?? false }, set: { model.setValue(mod, spec, $0) })
            )
        case "choice":
            row {
                Picker("", selection: Binding(
                    get: { model.value(mod, spec) as? String ?? "" },
                    set: { model.setValue(mod, spec, $0) }
                )) {
                    ForEach(spec.options, id: \.self) { Text($0.label).tag($0.value) }
                }
                .labelsHidden()
                .pickerStyle(.menu)
                .fixedSize()
            }
        case "number":
            let number = (model.value(mod, spec) as? NSNumber)?.intValue ?? spec.range.lowerBound
            row {
                Stepper(value: Binding(get: { number }, set: { model.setValue(mod, spec, $0) }), in: spec.range) {
                    Text("\(number)").font(.system(size: 12.5)).monospacedDigit()
                }
                .fixedSize()
            }
        case "shortcut":
            let binding = Binding(
                get: { model.value(mod, spec) as? String ?? (spec.defaultValue as? String ?? "") },
                set: { model.setValue(mod, spec, $0) }
            )
            let defVal = spec.defaultValue as? String ?? ""
            if spec.maxCount > 1 {
                row(alignment: .top) {
                    MultiShortcutRecorder(value: binding, defaultValue: defVal, maxCount: spec.maxCount)
                }
            } else {
                row {
                    ShortcutRecorder(value: binding, defaultValue: defVal)
                }
            }
        case "color":
            let binding = Binding(
                get: { model.value(mod, spec) as? String ?? (spec.defaultValue as? String ?? "") },
                set: { model.setValue(mod, spec, $0) }
            )
            let defVal = spec.defaultValue as? String ?? ""
            let fallbackHex: String = {
                if !defVal.isEmpty { return defVal }
                if mod.id == "session-status-glow" && spec.key == "backgroundColor",
                   let palSpec = mod.settings.first(where: { $0.key == "palette" }) {
                    let palKey = model.value(mod, palSpec) as? String ?? "traffic"
                    switch palKey {
                    case "claude": return "#B48EAD"
                    case "neon": return "#C084FC"
                    case "soft": return "#C4B5FD"
                    default: return "#9E8FB8"
                    }
                }
                return spec.presets.first ?? "#8D96A5"
            }()
            row(alignment: .center) {
                ColorSettingControl(
                    value: binding,
                    defaultValue: defVal,
                    fallbackHex: fallbackHex,
                    presets: spec.presets
                )
            }
        default:
            EmptyView()
        }
    }

    private func row<Control: View>(alignment: VerticalAlignment = .center, @ViewBuilder _ control: () -> Control) -> some View {
        ListRow {
            HStack(alignment: alignment, spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(spec.label).font(.system(size: 13, weight: .medium))
                    Text(spec.detail).font(.system(size: 12)).foregroundStyle(Color.muted)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 8)
                control()
            }
        }
    }
}

private struct ColorSettingControl: View {
    @Binding var value: String
    let defaultValue: String
    let fallbackHex: String
    let presets: [String]

    private var effectiveHex: String {
        value.isEmpty ? fallbackHex : value
    }

    private var colorBinding: Binding<Color> {
        Binding(
            get: { Color(hex: effectiveHex) },
            set: { newColor in
                let hex = newColor.hexString
                if hex.caseInsensitiveCompare(value) != .orderedSame {
                    value = hex
                }
            }
        )
    }

    var body: some View {
        HStack(spacing: 6) {
            if !presets.isEmpty {
                HStack(spacing: 4.5) {
                    ForEach(presets, id: \.self) { hex in
                        let selected = effectiveHex.caseInsensitiveCompare(hex) == .orderedSame
                        Button {
                            value = hex
                        } label: {
                            Circle()
                                .fill(Color(hex: hex))
                                .frame(width: 14, height: 14)
                                .overlay(
                                    Circle().strokeBorder(
                                        selected ? Color.primary : Color.primary.opacity(0.22),
                                        lineWidth: selected ? 1.8 : 0.8
                                    )
                                )
                                .padding(1.5)
                                .overlay(
                                    Circle().strokeBorder(
                                        selected ? Color(hex: hex).opacity(0.65) : .clear,
                                        lineWidth: 1.2
                                    )
                                )
                        }
                        .buttonStyle(.plain)
                        .help(hex)
                    }
                }
            }

            ColorPicker("", selection: colorBinding, supportsOpacity: false)
                .labelsHidden()
                .frame(width: 28, height: 22)
                .help("Pick any custom color")

            Text(value.isEmpty ? "跟随配色" : value.uppercased())
                .font(.system(size: 10.5, weight: .medium, design: .monospaced))
                .foregroundStyle(Color.muted)
                .frame(minWidth: 56, alignment: .trailing)

            if value.caseInsensitiveCompare(defaultValue) != .orderedSame {
                Button {
                    value = defaultValue
                } label: {
                    Image(systemName: "arrow.counterclockwise")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(Color.muted)
                        .frame(width: 20, height: 20)
                        .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 5))
                }
                .buttonStyle(.plain)
                .help(defaultValue.isEmpty ? "Reset to palette default" : "Reset to \(defaultValue)")
            }
        }
    }
}

enum ShortcutCodec {
    private static let keyCodeToWebCode: [UInt16: String] = [
        0: "KeyA", 1: "KeyS", 2: "KeyD", 3: "KeyF", 4: "KeyH", 5: "KeyG", 6: "KeyZ", 7: "KeyX",
        8: "KeyC", 9: "KeyV", 11: "KeyB", 12: "KeyQ", 13: "KeyW", 14: "KeyE", 15: "KeyR",
        16: "KeyY", 17: "KeyT", 18: "Digit1", 19: "Digit2", 20: "Digit3", 21: "Digit4",
        22: "Digit6", 23: "Digit5", 24: "Equal", 25: "Digit9", 26: "Digit7", 27: "Minus",
        28: "Digit8", 29: "Digit0", 30: "BracketRight", 31: "KeyO", 32: "KeyU", 33: "BracketLeft",
        34: "KeyI", 35: "KeyP", 37: "KeyL", 38: "KeyJ", 39: "Quote", 40: "KeyK", 41: "Semicolon",
        42: "Backslash", 43: "Comma", 44: "Slash", 45: "KeyN", 46: "KeyM", 47: "Period",
        48: "Tab", 49: "Space", 50: "Backquote",
        123: "ArrowLeft", 124: "ArrowRight", 125: "ArrowDown", 126: "ArrowUp",
    ]

    static let modifierKeyCodeToWebCode: [UInt16: (code: String, flag: NSEvent.ModifierFlags)] = [
        58: ("AltLeft", .option),
        61: ("AltRight", .option),
        55: ("MetaLeft", .command),
        54: ("MetaRight", .command),
        59: ("ControlLeft", .control),
        62: ("ControlRight", .control),
        56: ("ShiftLeft", .shift),
        60: ("ShiftRight", .shift),
    ]

    private static let webCodeLabels: [String: String] = [
        "Backquote": "`", "Tab": "Tab", "Space": "Space", "Minus": "-", "Equal": "=",
        "BracketLeft": "[", "BracketRight": "]", "Backslash": "\\", "Semicolon": ";",
        "Quote": "'", "Comma": ",", "Period": ".", "Slash": "/",
        "ArrowUp": "↑", "ArrowDown": "↓", "ArrowLeft": "←", "ArrowRight": "→",
        "AltLeft": "左⌥", "AltRight": "右⌥", "MetaLeft": "左⌘", "MetaRight": "右⌘",
        "ControlLeft": "左⌃", "ControlRight": "右⌃", "ShiftLeft": "左⇧", "ShiftRight": "右⇧",
    ]

    private static let legacyMap: [String: String] = [
        "alt+backquote": "Alt+Backquote",
        "alt+tab": "Alt+Tab",
        "alt+bracket": "Alt+BracketRight",
        "cmd+shift+j": "Meta+Shift+KeyJ",
        "ctrl+period": "Control+Period",
        "alt+shift+j": "Alt+Shift+KeyJ",
    ]

    static func encode(event: NSEvent) -> String? {
        guard let code = keyCodeToWebCode[event.keyCode] else { return nil }
        let flags = event.modifierFlags.intersection([.control, .option, .shift, .command])
        // Require at least one non-Shift modifier so plain typing is never hijacked.
        let hasPrimaryMod = flags.contains(.control) || flags.contains(.option) || flags.contains(.command)
        guard hasPrimaryMod else { return nil }
        var parts: [String] = []
        if flags.contains(.control) { parts.append("Control") }
        if flags.contains(.option) { parts.append("Alt") }
        if flags.contains(.shift) { parts.append("Shift") }
        if flags.contains(.command) { parts.append("Meta") }
        parts.append(code)
        return parts.joined(separator: "+")
    }

    static func split(_ raw: String, maxCount: Int = 3) -> [String] {
        var result: [String] = []
        var seen = Set<String>()
        for part in raw.split(separator: ",").map({ $0.trimmingCharacters(in: .whitespacesAndNewlines) }) {
            guard !part.isEmpty, part != "none" else { continue }
            let norm = legacyMap[part] ?? part
            if seen.insert(norm).inserted {
                result.append(norm)
                if result.count >= maxCount { break }
            }
        }
        return result
    }

    static func join(_ items: [String], maxCount: Int = 3) -> String {
        let cleaned = split(items.joined(separator: ","), maxCount: maxCount)
        return cleaned.isEmpty ? "none" : cleaned.joined(separator: ",")
    }

    private static func singleDisplayLabel(_ raw: String) -> String {
        if raw.isEmpty || raw == "none" { return "" }
        if raw.hasPrefix("Solo:") {
            let code = String(raw.dropFirst(5))
            return webCodeLabels[code] ?? code
        }
        if raw.hasPrefix("Double:") {
            let code = String(raw.dropFirst(7))
            return "双击\(webCodeLabels[code] ?? code)"
        }
        let norm = legacyMap[raw] ?? raw
        let parts = norm.split(separator: "+").map(String.init)
        guard let code = parts.last else { return "" }
        let mods = Set(parts.dropLast().map { $0.lowercased() })
        var sym = ""
        if mods.contains("control") || mods.contains("ctrl") { sym += "⌃" }
        if mods.contains("alt") || mods.contains("option") { sym += "⌥" }
        if mods.contains("shift") { sym += "⇧" }
        if mods.contains("meta") || mods.contains("cmd") || mods.contains("command") { sym += "⌘" }
        let key: String
        if let mapped = webCodeLabels[code] {
            key = mapped
        } else if code.hasPrefix("Key") {
            key = String(code.dropFirst(3))
        } else if code.hasPrefix("Digit") {
            key = String(code.dropFirst(5))
        } else {
            key = code
        }
        return sym + key
    }

    static func displayLabel(_ raw: String) -> String {
        let items = split(raw, maxCount: 5)
        if items.isEmpty { return "" }
        return items.map(singleDisplayLabel).filter { !$0.isEmpty }.joined(separator: " / ")
    }

    static func compactDisplayLabel(_ raw: String) -> String {
        let labels = split(raw, maxCount: 5).map(singleDisplayLabel).filter { !$0.isEmpty }
        guard let first = labels.first else { return "" }
        if labels.count == 1 { return first }
        let joined = labels.joined(separator: " / ")
        return joined.count <= 10 ? joined : "\(first) +\(labels.count - 1)"
    }
}

struct MultiShortcutRecorder: View {
    @Binding var value: String
    let defaultValue: String
    let maxCount: Int
    @State private var addingSlot = false

    private var slots: [String] { ShortcutCodec.split(value, maxCount: maxCount) }

    var body: some View {
        let current = slots
        VStack(alignment: .trailing, spacing: 6) {
            if current.isEmpty && !addingSlot {
                ShortcutRecorder(value: $value, defaultValue: defaultValue)
            } else {
                ForEach(Array(current.enumerated()), id: \.offset) { idx, item in
                    ShortcutRecorder(
                        value: Binding(
                            get: { item },
                            set: { newVal in
                                var next = slots
                                guard idx < next.count else { return }
                                if newVal.isEmpty || newVal == "none" {
                                    next.remove(at: idx)
                                } else {
                                    next[idx] = newVal
                                }
                                value = ShortcutCodec.join(next, maxCount: maxCount)
                            }
                        ),
                        defaultValue: idx == 0 && current.count == 1 ? defaultValue : "",
                        onRemove: current.count > 1 ? {
                            var next = slots
                            if idx < next.count { next.remove(at: idx) }
                            value = ShortcutCodec.join(next, maxCount: maxCount)
                        } : nil
                    )
                }
                if addingSlot && current.count < maxCount {
                    ShortcutRecorder(
                        value: Binding(
                            get: { "" },
                            set: { newVal in
                                addingSlot = false
                                if !newVal.isEmpty && newVal != "none" {
                                    var next = slots
                                    next.append(newVal)
                                    value = ShortcutCodec.join(next, maxCount: maxCount)
                                }
                            }
                        ),
                        defaultValue: "",
                        autoStart: true,
                        onRemove: { addingSlot = false },
                        onCancelEmpty: { addingSlot = false }
                    )
                }
                HStack(spacing: 8) {
                    if current.count > 1 && value != defaultValue && !defaultValue.isEmpty && !addingSlot {
                        Button {
                            value = defaultValue
                        } label: {
                            HStack(spacing: 3) {
                                Image(systemName: "arrow.uturn.backward")
                                    .font(.system(size: 10, weight: .medium))
                                Text("恢复默认")
                                    .font(.system(size: 11))
                            }
                            .foregroundStyle(Color.muted)
                        }
                        .buttonStyle(.plain)
                        .help("恢复为单个默认快捷键 (\(ShortcutCodec.displayLabel(defaultValue)))")
                    }
                    if !addingSlot && current.count < maxCount {
                        Button {
                            addingSlot = true
                        } label: {
                            HStack(spacing: 4) {
                                Image(systemName: "plus")
                                    .font(.system(size: 10, weight: .semibold))
                                Text("添加快捷键 (\(current.count)/\(maxCount))")
                                    .font(.system(size: 11, weight: .medium))
                            }
                            .foregroundStyle(Color.accent)
                            .padding(.horizontal, 8)
                            .padding(.vertical, 3.5)
                            .background(Color.accent.opacity(0.10), in: RoundedRectangle(cornerRadius: 6))
                        }
                        .buttonStyle(.plain)
                        .help("再添加一个同时生效的快捷键（最多 \(maxCount) 个）")
                    }
                }
            }
        }
    }
}

struct ShortcutRecorder: View {
    @Binding var value: String
    let defaultValue: String
    var autoStart: Bool = false
    var onRemove: (() -> Void)? = nil
    var onCancelEmpty: (() -> Void)? = nil
    @State private var recording = false
    @State private var promptText = "Press shortcut…"
    @State private var monitor: Any?
    @State private var pendingModDown: (keyCode: UInt16, webCode: String, dirty: Bool)?
    @State private var waitingDoubleCode: String?
    @State private var soloCommitWork: DispatchWorkItem?

    private var label: String { ShortcutCodec.displayLabel(value) }

    var body: some View {
        HStack(spacing: 6) {
            Button {
                if recording {
                    stopRecording()
                    if label.isEmpty { onCancelEmpty?() }
                } else {
                    startRecording()
                }
            } label: {
                Text(recording ? promptText : (label.isEmpty ? "Off · 点击录制" : label))
                    .font(.system(size: 12, weight: .medium, design: recording ? .default : .monospaced))
                    .foregroundStyle(recording ? Color.accent : (label.isEmpty ? Color.muted : Color.primary))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 5)
                    .frame(minWidth: 108)
                    .background(recording ? Color.accentWash : Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 7))
                    .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(recording ? Color.accent : Color.outline, lineWidth: recording ? 1.4 : 1))
            }
            .buttonStyle(.plain)
            .help("点击后按任意组合键，或轻点/双击单个修饰键（如左 ⌥ / 右 ⌘）；按 Esc 取消")

            if (!label.isEmpty || onRemove != nil) && !recording {
                Button {
                    if let onRemove { onRemove() } else { value = "none" }
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(.system(size: 13))
                        .foregroundStyle(Color.muted)
                }
                .buttonStyle(.plain)
                .help(onRemove != nil ? "移除此快捷键" : "关闭快捷键")
            }

            if value != defaultValue && !defaultValue.isEmpty && !recording {
                Button {
                    value = defaultValue
                } label: {
                    Image(systemName: "arrow.uturn.backward")
                        .font(.system(size: 11, weight: .medium))
                        .foregroundStyle(Color.muted)
                }
                .buttonStyle(.plain)
                .help("恢复默认 (\(ShortcutCodec.displayLabel(defaultValue)))")
            }
        }
        .onAppear {
            if autoStart && !recording { startRecording() }
        }
        .onDisappear { stopRecording() }
    }

    private func startRecording() {
        stopRecording()
        recording = true
        promptText = "Press shortcut…"
        monitor = NSEvent.addLocalMonitorForEvents(matching: [.keyDown, .flagsChanged]) { event in
            if event.type == .keyDown {
                cancelPendingSolo()
                pendingModDown = nil
                // Escape cancels recording without changing value
                if event.keyCode == 53 {
                    stopRecording()
                    if label.isEmpty { onCancelEmpty?() }
                    return nil
                }
                // Delete/Backspace clears the shortcut
                if (event.keyCode == 51 || event.keyCode == 117)
                    && event.modifierFlags.intersection([.control, .option, .command]).isEmpty {
                    value = "none"
                    stopRecording()
                    return nil
                }
                if let encoded = ShortcutCodec.encode(event: event) {
                    value = encoded
                    stopRecording()
                    return nil
                }
                return nil
            }

            // Handle standalone modifier tap / double-tap via .flagsChanged
            guard let modInfo = ShortcutCodec.modifierKeyCodeToWebCode[event.keyCode] else { return event }
            let activeMods = event.modifierFlags.intersection([.control, .option, .shift, .command])
            let isDown = activeMods.contains(modInfo.flag)
            if isDown {
                let onlyThisMod = activeMods == modInfo.flag
                pendingModDown = (event.keyCode, modInfo.code, !onlyThisMod)
                if !onlyThisMod { cancelPendingSolo() }
            } else if let down = pendingModDown, down.keyCode == event.keyCode {
                pendingModDown = nil
                if down.dirty { return nil }
                // Second clean tap on the same modifier within 340ms -> Double-tap shortcut
                if waitingDoubleCode == down.webCode {
                    cancelPendingSolo()
                    value = "Double:\(down.webCode)"
                    stopRecording()
                    return nil
                }
                // First clean tap -> wait 340ms for a possible second tap, otherwise commit Solo tap
                cancelPendingSolo()
                waitingDoubleCode = down.webCode
                let shortName = ShortcutCodec.displayLabel("Solo:\(down.webCode)")
                promptText = "\(shortName)（再按=双击）"
                let work = DispatchWorkItem {
                    value = "Solo:\(down.webCode)"
                    stopRecording()
                }
                soloCommitWork = work
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.34, execute: work)
            }
            return nil
        }
    }

    private func cancelPendingSolo() {
        soloCommitWork?.cancel()
        soloCommitWork = nil
        waitingDoubleCode = nil
    }

    private func stopRecording() {
        cancelPendingSolo()
        pendingModDown = nil
        recording = false
        promptText = "Press shortcut…"
        if let m = monitor {
            NSEvent.removeMonitor(m)
            monitor = nil
        }
    }
}

struct StatusRow: View {
    let title: String
    let value: String
    let ok: Bool

    var body: some View {
        ListRow(vertical: 9) {
            HStack {
                Text(title).font(.system(size: 13))
                Spacer()
                Badge(text: value, color: ok ? .green : Color.muted)
            }
        }
    }
}

// MARK: - Live previews

private extension Color {
    /// Blends two colors in sRGB (macOS 14 compatible, avoids macOS 15-only Color.mix).
    func blended(with other: Color, fraction: CGFloat) -> Color {
        let a = NSColor(self).usingColorSpace(.sRGB) ?? NSColor.labelColor
        let b = NSColor(other).usingColorSpace(.sRGB) ?? NSColor.labelColor
        let f = max(0, min(1, fraction))
        return Color(nsColor: NSColor(
            srgbRed: a.redComponent * (1 - f) + b.redComponent * f,
            green: a.greenComponent * (1 - f) + b.greenComponent * f,
            blue: a.blueComponent * (1 - f) + b.blueComponent * f,
            alpha: a.alphaComponent * (1 - f) + b.alphaComponent * f
        ))
    }
}

/// Seamless moving-light stroke around a rounded rectangle, wrapping across the seam.
private struct OrbitOverlay: View {
    let color: Color
    let radius: CGFloat
    let phase: Double // 0...1
    var dashFraction: Double = 0.24
    var lineWidth: CGFloat = 1.5

    var body: some View {
        let start = phase.truncatingRemainder(dividingBy: 1.0)
        let end = start + dashFraction
        ZStack {
            RoundedRectangle(cornerRadius: radius)
                .trim(from: start, to: min(end, 1.0))
                .stroke(color, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
            if end > 1.0 {
                RoundedRectangle(cornerRadius: radius)
                    .trim(from: 0, to: end - 1.0)
                    .stroke(color, style: StrokeStyle(lineWidth: lineWidth, lineCap: .round))
            }
        }
        .shadow(color: color.opacity(0.85), radius: 3)
        .allowsHitTesting(false)
    }
}

/// Deterministic rising ember particles for the "sparks" animation.
private struct SparksOverlay: View {
    let color: Color
    let time: Double
    let count: Int
    let radius: CGFloat

    var body: some View {
        Canvas { ctx, size in
            guard size.width > 0, size.height > 0 else { return }
            for i in 0..<count {
                let seed = Double(i + 1)
                let duration = 1.5 + fmod(seed * 0.6180339, 1.4)
                let offset = fmod(seed * 1.37, duration)
                let progress = fmod(time + offset, duration) / duration // 0...1
                let xFrac = 0.05 + fmod(seed * 0.381966, 0.90)
                let drift = sin(seed * 2.7) * 10.0 * progress
                let x = size.width * xFrac + drift
                let y = size.height * (1.05 - progress * 1.1)
                let baseSize = 2.0 + fmod(seed * 0.73, 1.8)
                let r = baseSize * (1.0 - 0.65 * progress)
                let alpha = progress < 0.2 ? (progress / 0.2) * 0.9 : (1.0 - progress) * 0.95
                let rect = CGRect(x: x - r / 2, y: y - r / 2, width: r, height: r)
                ctx.opacity = max(0, min(1, alpha))
                ctx.fill(Path(ellipseIn: rect), with: .color(color))
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: radius))
        .allowsHitTesting(false)
    }
}

struct ModPreviewCard: View {
    @EnvironmentObject var model: Model
    @Environment(\.colorScheme) private var systemScheme
    @State private var darkSurfaceOverride: Bool?
    let mod: ModInfo

    private var isDarkSurface: Bool { darkSurfaceOverride ?? (systemScheme == .dark) }

    @ViewBuilder var body: some View {
        if mod.id == "session-status-glow" {
            previewWrapper(title: "Live preview · 实时状态预览") {
                SessionStatusGlowPreview(mod: mod, isDark: isDarkSurface)
            }
        } else if mod.id == "color-tabs" {
            previewWrapper(title: "Live preview · 项目块动效预览") {
                ColorTabsPreview(mod: mod, isDark: isDarkSurface)
            }
        } else if mod.id == "topic-board" {
            previewWrapper(title: "Live preview · Topic 关注面板预览") {
                TopicBoardPreview(mod: mod, isDark: isDarkSurface)
            }
        }
    }

    private func previewWrapper<Content: View>(title: String, @ViewBuilder content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(title)
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(Color.muted)
                Spacer()
                Button {
                    darkSurfaceOverride = !isDarkSurface
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: isDarkSurface ? "moon.fill" : "sun.max.fill")
                            .font(.system(size: 10.5))
                        Text(isDarkSurface ? "深色底" : "浅色底")
                            .font(.system(size: 11, weight: .medium))
                    }
                    .foregroundStyle(Color.muted)
                    .padding(.horizontal, 7)
                    .padding(.vertical, 3)
                    .background(Color.primary.opacity(0.06), in: RoundedRectangle(cornerRadius: 6))
                }
                .buttonStyle(.plain)
                .help("Toggle preview sidebar background")
            }
            content()
        }
        .padding(.horizontal, 20)
        .padding(.top, 12)
        .padding(.bottom, 10)
        .overlay(alignment: .bottom) { Divider().overlay(Color.hairline) }
    }
}

private struct SessionStatusGlowPreview: View {
    @EnvironmentObject var model: Model
    let mod: ModInfo
    let isDark: Bool

    private func setting(_ key: String, fallback: String) -> String {
        guard let spec = mod.settings.first(where: { $0.key == key }) else { return fallback }
        return model.value(mod, spec) as? String ?? fallback
    }

    private func boolSetting(_ key: String, fallback: Bool) -> Bool {
        guard let spec = mod.settings.first(where: { $0.key == key }) else { return fallback }
        return model.value(mod, spec) as? Bool ?? fallback
    }

    private struct PaletteColors {
        let running: Color
        let background: Color
        let waiting: Color
        let unread: Color
        let failed: Color
    }

    private struct IntensityLevels {
        let bg: Double
        let bgBreathe: Double
        let border: Double
        let glow: Double
        let shimmer: Double
        let text: CGFloat
        let barAlpha: Double
    }

    private struct CurrentIntensityLevels {
        let bg: Double
        let gradStart: Double
        let gradEnd: Double
        let barW: CGFloat
        let barAlpha: Double
        let ring: Double
        let ringW: CGFloat
        let shadow: Double
        let solidBadge: Bool
        let badgeAlpha: Double
    }

    private func paletteColors(_ key: String) -> PaletteColors {
        switch key {
        case "claude":
            return PaletteColors(running: Color(hex: "#D97757"), background: Color(hex: "#B48EAD"),
                                 waiting: Color(hex: "#EAB308"), unread: Color(hex: "#4ADE80"), failed: Color(hex: "#E05252"))
        case "neon":
            return PaletteColors(running: Color(hex: "#00D4FF"), background: Color(hex: "#C084FC"),
                                 waiting: Color(hex: "#FFD60A"), unread: Color(hex: "#00E676"), failed: Color(hex: "#FF3B6B"))
        case "soft":
            return PaletteColors(running: Color(hex: "#60A5FA"), background: Color(hex: "#C4B5FD"),
                                 waiting: Color(hex: "#FBBF24"), unread: Color(hex: "#6EE7B7"), failed: Color(hex: "#F87171"))
        default:
            return PaletteColors(running: Color(hex: "#38BDF8"), background: Color(hex: "#9E8FB8"),
                                 waiting: Color(hex: "#F59E0B"), unread: Color(hex: "#22C55E"), failed: Color(hex: "#EF4444"))
        }
    }

    private func intensityLevels(_ key: String) -> IntensityLevels {
        switch key {
        case "subtle":
            return IntensityLevels(bg: 0.10, bgBreathe: 0.20, border: 0.28, glow: 0.22, shimmer: 0.22, text: 0.22, barAlpha: 1.0)
        case "vivid":
            return IntensityLevels(bg: 0.22, bgBreathe: 0.40, border: 0.56, glow: 0.48, shimmer: 0.44, text: 0.44, barAlpha: 1.0)
        default:
            return IntensityLevels(bg: 0.16, bgBreathe: 0.30, border: 0.40, glow: 0.36, shimmer: 0.32, text: 0.32, barAlpha: 1.0)
        }
    }

    private func backgroundIntensityLevels(_ key: String, global: IntensityLevels) -> IntensityLevels {
        switch key {
        case "subtle":
            return IntensityLevels(bg: 0.05, bgBreathe: 0.10, border: 0.16, glow: 0.10, shimmer: 0.14, text: 0.14, barAlpha: 0.48)
        case "follow":
            return global
        default:
            return IntensityLevels(bg: 0.08, bgBreathe: 0.15, border: 0.24, glow: 0.16, shimmer: 0.20, text: 0.20, barAlpha: 0.66)
        }
    }

    private func currentIntensityLevels(_ key: String) -> CurrentIntensityLevels {
        switch key {
        case "subtle":
            return CurrentIntensityLevels(bg: 0.07, gradStart: 0.09, gradEnd: 0.03, barW: 2.5, barAlpha: 0.60,
                                          ring: 0.22, ringW: 1.0, shadow: 0.0, solidBadge: false, badgeAlpha: 0.16)
        case "medium":
            return CurrentIntensityLevels(bg: 0.17, gradStart: 0.21, gradEnd: 0.10, barW: 3.5, barAlpha: 0.90,
                                          ring: 0.50, ringW: 1.25, shadow: 0.22, solidBadge: true, badgeAlpha: 0.86)
        case "vivid":
            return CurrentIntensityLevels(bg: 0.25, gradStart: 0.30, gradEnd: 0.14, barW: 4.0, barAlpha: 1.0,
                                          ring: 0.68, ringW: 1.5, shadow: 0.34, solidBadge: true, badgeAlpha: 1.0)
        default:
            return CurrentIntensityLevels(bg: 0.11, gradStart: 0.14, gradEnd: 0.06, barW: 3.0, barAlpha: 0.78,
                                          ring: 0.34, ringW: 1.0, shadow: 0.14, solidBadge: false, badgeAlpha: 0.20)
        }
    }

    var body: some View {
        let animation = setting("runningAnimation", fallback: "orbit")
        let bgAnimation = setting("backgroundAnimation", fallback: "breathe")
        let rowStyle = setting("rowStyle", fallback: "tint-bar")
        let palette = paletteColors(setting("palette", fallback: "traffic"))
        let level = intensityLevels(setting("intensity", fallback: "medium"))
        let customBgHex = setting("backgroundColor", fallback: "")
        let bgColor = customBgHex.isEmpty ? palette.background : Color(hex: customBgHex)
        let bgLevel = backgroundIntensityLevels(setting("backgroundIntensity", fallback: "soft"), global: level)
        let curColorHex = setting("currentSessionColor", fallback: "#8D96A5")
        let curColor = Color(hex: curColorHex.isEmpty ? "#8D96A5" : curColorHex)
        let curLevel = currentIntensityLevels(setting("currentSessionIntensity", fallback: "soft"))
        let showSummaryBar = boolSetting("showSummaryBar", fallback: true)
        let showElapsed = boolSetting("showElapsed", fallback: true)
        let focusHighlight = boolSetting("focusHighlight", fallback: true)
        let shortcutKey = setting("triageShortcut", fallback: "Alt+Backquote")
        let shortcutLabel = ShortcutCodec.compactDisplayLabel(shortcutKey)
        let staleMinutes = Int(setting("staleMinutes", fallback: "15")) ?? 15
        let waitingPulse = boolSetting("waitingPulse", fallback: true)
        let tintTitle = boolSetting("tintTitle", fallback: true)

        let surface = isDark ? Color(hex: "#191918") : Color(hex: "#F4F3EE")
        let surfaceBorder = isDark ? Color.white.opacity(0.10) : Color.black.opacity(0.08)
        let baseText = isDark ? Color(hex: "#E6E4DD") : Color(hex: "#262522")
        let mutedText = isDark ? Color(hex: "#9B988F") : Color(hex: "#737068")

        TimelineView(.animation(minimumInterval: 1.0 / 60.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            let pillWave = 0.5 - 0.5 * cos(t * 2.0 * .pi / 1.8)
            VStack(alignment: .leading, spacing: 5) {
                if showSummaryBar {
                    HStack(spacing: 4) {
                        HStack(spacing: 3) {
                            Text(shortcutLabel.isEmpty ? "⚡ 下一条" : "⚡ \(shortcutLabel)")
                                .font(.system(size: 10, weight: .semibold))
                                .foregroundStyle(baseText.blended(with: palette.failed, fraction: 0.75))
                        }
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2.5)
                        .background(palette.failed.opacity(0.20), in: Capsule())
                        .overlay(Capsule().strokeBorder(palette.failed.opacity(0.45), lineWidth: 0.8))

                        summaryPill(count: 1, label: "出错", color: palette.failed, baseText: baseText, pulse: nil)
                        summaryPill(count: 1, label: "等你", color: palette.waiting, baseText: baseText, pulse: nil)
                        summaryPill(count: 1, label: "运行", color: palette.running, baseText: baseText, pulse: pillWave)
                        summaryPill(count: 1, label: "后台", color: bgColor, baseText: baseText, pulse: pillWave)
                        summaryPill(count: 1, label: "未读", color: palette.unread, baseText: baseText, pulse: nil)
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 6)
                    .padding(.vertical, 5)
                    .background((isDark ? Color.white.opacity(0.04) : Color.black.opacity(0.035)),
                                in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(surfaceBorder))
                }

                HStack(spacing: 6) {
                    Image(systemName: "folder")
                        .font(.system(size: 10.5, weight: .semibold))
                        .foregroundStyle(mutedText)
                    Text("workspace")
                        .font(.system(size: 11, weight: .semibold))
                        .foregroundStyle(mutedText)
                    Spacer()
                    Text("\(animation) · bg:\(bgAnimation)")
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(mutedText.opacity(0.8))
                }
                .padding(.horizontal, 6)
                .padding(.top, showSummaryBar ? 2 : 0)

                currentSessionPreviewRow(
                    title: "当前激活会话（正在查看）",
                    color: curColor,
                    curLevel: curLevel,
                    baseText: baseText
                )
                previewRow(
                    title: "重构侧边栏状态动效",
                    tag: "运行中",
                    elapsed: showElapsed ? "2m" : nil,
                    stale: staleMinutes > 0 && 2 >= staleMinutes,
                    state: "running",
                    color: palette.running,
                    dotColor: palette.running,
                    animation: animation,
                    rowStyle: rowStyle,
                    level: level,
                    waitingPulse: waitingPulse,
                    tintTitle: tintTitle,
                    baseText: baseText,
                    mutedText: mutedText,
                    time: t
                )
                previewRow(
                    title: "低峰期跑批（后台命令）",
                    tag: "后台",
                    elapsed: showElapsed ? (staleMinutes > 0 && 18 >= staleMinutes ? "18m!" : "18m") : nil,
                    stale: staleMinutes > 0 && 18 >= staleMinutes,
                    state: "background",
                    color: bgColor,
                    dotColor: bgColor,
                    animation: bgAnimation,
                    rowStyle: rowStyle,
                    level: bgLevel,
                    waitingPulse: waitingPulse,
                    tintTitle: tintTitle,
                    baseText: baseText,
                    mutedText: mutedText,
                    time: t
                )
                previewRow(
                    title: "等待确认权限与变更",
                    tag: "等你",
                    elapsed: showElapsed ? "4m" : nil,
                    stale: false,
                    state: "waiting",
                    color: palette.waiting,
                    dotColor: palette.waiting,
                    animation: "none",
                    rowStyle: rowStyle,
                    level: level,
                    waitingPulse: waitingPulse,
                    tintTitle: tintTitle,
                    baseText: baseText,
                    mutedText: mutedText,
                    time: t
                )
                previewRow(
                    title: "已完成 · 未读回复",
                    tag: "未读",
                    elapsed: nil,
                    stale: false,
                    state: "unread",
                    color: palette.unread,
                    dotColor: palette.unread,
                    animation: "none",
                    rowStyle: rowStyle,
                    level: level,
                    waitingPulse: waitingPulse,
                    tintTitle: tintTitle,
                    baseText: baseText,
                    mutedText: mutedText,
                    time: t
                )
                previewRow(
                    title: "构建脚本执行失败",
                    tag: "出错",
                    elapsed: nil,
                    stale: false,
                    state: "failed",
                    color: palette.failed,
                    dotColor: palette.failed,
                    animation: "none",
                    rowStyle: rowStyle,
                    level: level,
                    waitingPulse: waitingPulse,
                    tintTitle: tintTitle,
                    baseText: baseText,
                    mutedText: mutedText,
                    time: t
                )
                previewRow(
                    title: "普通空闲会话（参照）",
                    tag: "空闲",
                    elapsed: nil,
                    stale: false,
                    state: "idle",
                    color: nil,
                    dotColor: mutedText.opacity(0.35),
                    animation: "none",
                    rowStyle: rowStyle,
                    level: level,
                    waitingPulse: waitingPulse,
                    tintTitle: tintTitle,
                    baseText: baseText,
                    mutedText: mutedText,
                    time: t
                )
                if focusHighlight {
                    let liftWave = 0.5 - 0.5 * cos(t * 2.0 * .pi / 2.6)
                    HStack(spacing: 8) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(palette.unread)
                            .frame(width: 3, height: 18)
                        VStack(alignment: .leading, spacing: 1) {
                            Text("切入后自动定位到待读区块（浮动 + 底色高亮）")
                                .font(.system(size: 10.5, weight: .medium))
                                .foregroundStyle(baseText.blended(with: palette.unread, fraction: 0.35))
                            Text("报错 → 待输入 → 未读 · 跳过工具调用直达正文开头")
                                .font(.system(size: 9.5))
                                .foregroundStyle(mutedText)
                        }
                        Spacer(minLength: 0)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 6)
                    .background(palette.unread.opacity(0.06 + 0.14 * liftWave), in: RoundedRectangle(cornerRadius: 8))
                    .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(palette.unread.opacity(0.18 + 0.32 * liftWave), lineWidth: 1))
                    .offset(y: CGFloat(-2.5 * liftWave))
                    .shadow(color: palette.unread.opacity(0.24 * liftWave), radius: CGFloat(6 * liftWave), y: CGFloat(3 * liftWave))
                    .padding(.top, 4)
                }
            }
            .padding(8)
            .background(surface, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(surfaceBorder))
        }
    }

    private func summaryPill(count: Int, label: String, color: Color, baseText: Color, pulse: Double?) -> some View {
        HStack(spacing: 4) {
            Circle()
                .fill(color)
                .frame(width: 5.5, height: 5.5)
                .opacity(pulse.map { 0.45 + 0.55 * $0 } ?? 1.0)
            Text("\(count) \(label)")
                .font(.system(size: 10, weight: .medium))
                .foregroundStyle(baseText.blended(with: color, fraction: 0.72))
        }
        .padding(.horizontal, 6)
        .padding(.vertical, 2.5)
        .background(color.opacity(0.14), in: Capsule())
        .overlay(Capsule().strokeBorder(color.opacity(0.28), lineWidth: 0.8))
    }

    @ViewBuilder
    private func currentSessionPreviewRow(
        title: String,
        color: Color,
        curLevel: CurrentIntensityLevels,
        baseText: Color
    ) -> some View {
        let radius: CGFloat = 8
        let badgeFg: Color = curLevel.solidBadge
            ? (color.isLightColor ? Color(hex: "#18181B") : .white)
            : baseText.blended(with: color, fraction: 0.72)

        ZStack {
            RoundedRectangle(cornerRadius: radius)
                .fill(color.opacity(curLevel.bg))
            RoundedRectangle(cornerRadius: radius)
                .fill(LinearGradient(
                    colors: [color.opacity(curLevel.gradStart), color.opacity(curLevel.gradEnd)],
                    startPoint: .leading,
                    endPoint: .trailing
                ))
            HStack(spacing: 0) {
                Rectangle()
                    .fill(color.opacity(curLevel.barAlpha))
                    .frame(width: curLevel.barW)
                Spacer(minLength: 0)
            }
            .clipShape(RoundedRectangle(cornerRadius: radius))
            .allowsHitTesting(false)

            RoundedRectangle(cornerRadius: radius)
                .strokeBorder(color.opacity(curLevel.ring), lineWidth: curLevel.ringW)

            HStack(spacing: 8) {
                Image(systemName: "play.fill")
                    .font(.system(size: 7))
                    .foregroundStyle(color.opacity(curLevel.barAlpha))
                    .frame(width: 6, height: 6)
                Text(title)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(baseText)
                    .lineLimit(1)
                Spacer(minLength: 4)
                Text("在看")
                    .font(.system(size: 9.5, weight: .bold))
                    .foregroundStyle(badgeFg)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1.5)
                    .background(color.opacity(curLevel.badgeAlpha), in: RoundedRectangle(cornerRadius: 4.5))
                    .overlay(
                        RoundedRectangle(cornerRadius: 4.5)
                            .strokeBorder(curLevel.solidBadge ? .clear : color.opacity(curLevel.ring), lineWidth: 0.8)
                    )
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
        }
        .frame(height: 28)
        .shadow(color: curLevel.shadow > 0 ? color.opacity(curLevel.shadow) : .clear, radius: curLevel.shadow > 0 ? 5 : 0, y: 1.5)
    }

    @ViewBuilder
    private func previewRow(
        title: String,
        tag: String,
        elapsed: String?,
        stale: Bool,
        state: String,
        color: Color?,
        dotColor: Color,
        animation: String,
        rowStyle: String,
        level: IntensityLevels,
        waitingPulse: Bool,
        tintTitle: Bool,
        baseText: Color,
        mutedText: Color,
        time: Double
    ) -> some View {
        let radius: CGFloat = 8
        let isRunning = state == "running"
        let isBackground = state == "background"
        let isActiveAnim = isRunning || isBackground
        let isWaiting = state == "waiting"
        let period: Double = isBackground ? 3.2 : (isRunning ? 2.2 : 2.6)
        let wave = 0.5 - 0.5 * cos(time * 2.0 * .pi / period) // 0...1 smooth pulse

        let bgOpacity: Double = {
            guard color != nil else { return 0 }
            if rowStyle == "bar" { return 0 }
            let base = rowStyle == "outline" ? level.bg * 0.5 : level.bg
            if isActiveAnim && animation == "breathe" {
                return base + (level.bgBreathe - base) * wave
            }
            return base
        }()

        let borderOpacity: Double = {
            guard color != nil else { return 0 }
            if isActiveAnim && animation == "pulse" { return 0.25 + 0.65 * wave }
            if isWaiting && waitingPulse { return 0.22 + 0.55 * wave }
            switch rowStyle {
            case "outline": return level.border
            case "tint-bar": return level.border * 0.6
            case "tint": return level.border * 0.55
            default: return 0
            }
        }()

        let showBar = color != nil && (rowStyle == "tint-bar" || rowStyle == "bar")
        let glowRadius: CGFloat = {
            guard color != nil else { return 0 }
            if isActiveAnim && (animation == "pulse" || animation == "breathe") { return CGFloat(8 * wave) }
            if isWaiting && waitingPulse { return CGFloat(6 * wave) }
            return 0
        }()
        let titleColor: Color = {
            guard let color, tintTitle else { return baseText }
            return baseText.blended(with: color, fraction: level.text)
        }()
        let titleWeight: Font.Weight = (tintTitle && (isRunning || isBackground || isWaiting || state == "failed")) ? .medium : .regular

        ZStack {
            if let color {
                RoundedRectangle(cornerRadius: radius)
                    .fill(color.opacity(bgOpacity))

                if isActiveAnim && animation == "shimmer" {
                    GeometryReader { geo in
                        let sweep = fmod(time / (isBackground ? 2.8 : 2.1), 1.0)
                        let bandW = max(geo.size.width * 0.45, 40)
                        let x = -bandW + (geo.size.width + bandW * 2) * sweep
                        LinearGradient(
                            colors: [.clear, color.opacity(level.shimmer), .clear],
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                        .frame(width: bandW)
                        .offset(x: x)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: radius))
                    .allowsHitTesting(false)
                }

                if isActiveAnim && animation == "bar" {
                    GeometryReader { geo in
                        let sweep = fmod(time / (isBackground ? 2.2 : 1.5), 1.0)
                        let barW = geo.size.width * 0.42
                        let x = -barW + (geo.size.width + barW) * sweep
                        LinearGradient(
                            colors: [.clear, color, .clear],
                            startPoint: .leading,
                            endPoint: .trailing
                        )
                        .frame(width: barW, height: 2)
                        .position(x: x + barW / 2, y: geo.size.height - 1)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: radius))
                    .allowsHitTesting(false)
                }

                if isRunning && animation == "sparks" {
                    SparksOverlay(color: color, time: time, count: 10, radius: radius)
                }

                if showBar {
                    HStack(spacing: 0) {
                        Rectangle()
                            .fill(color.opacity(level.barAlpha))
                            .frame(width: 3)
                        Spacer(minLength: 0)
                    }
                    .clipShape(RoundedRectangle(cornerRadius: radius))
                    .allowsHitTesting(false)
                }

                if borderOpacity > 0 {
                    RoundedRectangle(cornerRadius: radius)
                        .strokeBorder(color.opacity(borderOpacity), lineWidth: (isActiveAnim && animation == "pulse") ? 1.5 : 1)
                }

                if isActiveAnim && animation == "orbit" {
                    OrbitOverlay(color: color, radius: radius, phase: time / (isBackground ? 3.8 : 2.6), dashFraction: 0.24, lineWidth: 1.5)
                }
            }

            HStack(spacing: 8) {
                Circle()
                    .fill(dotColor)
                    .frame(width: 6, height: 6)
                    .opacity(isActiveAnim ? (0.45 + 0.55 * wave) : 1.0)
                Text(title)
                    .font(.system(size: 12, weight: titleWeight))
                    .foregroundStyle(titleColor)
                    .lineLimit(1)
                Spacer(minLength: 4)
                if let elapsed {
                    let timerColor = stale ? Color(hex: "#F59E0B") : (color ?? mutedText)
                    Text(elapsed)
                        .font(.system(size: 9.5, weight: .medium, design: .monospaced))
                        .foregroundStyle(timerColor)
                        .padding(.horizontal, 4.5)
                        .padding(.vertical, 1.5)
                        .background(timerColor.opacity(stale ? 0.22 : 0.14), in: RoundedRectangle(cornerRadius: 4))
                        .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(timerColor.opacity(stale ? 0.55 : 0.25), lineWidth: 0.7))
                        .opacity(stale ? (0.55 + 0.45 * wave) : 1.0)
                }
                Text(tag)
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(color ?? mutedText)
                    .padding(.horizontal, 5)
                    .padding(.vertical, 1.5)
                    .background((color ?? mutedText).opacity(color != nil ? 0.14 : 0.08),
                                in: RoundedRectangle(cornerRadius: 4))
            }
            .padding(.horizontal, 10)
            .padding(.vertical, 6)
        }
        .frame(height: 28)
        .shadow(color: (color ?? .clear).opacity(glowRadius > 0 ? level.glow * wave : 0), radius: glowRadius)
    }
}

private struct ColorTabsPreview: View {
    @EnvironmentObject var model: Model
    let mod: ModInfo
    let isDark: Bool

    private func strSetting(_ key: String, fallback: String) -> String {
        guard let spec = mod.settings.first(where: { $0.key == key }) else { return fallback }
        let v = model.value(mod, spec) as? String ?? ""
        return v.isEmpty ? fallback : v
    }

    private func boolSetting(_ key: String, fallback: Bool) -> Bool {
        guard let spec = mod.settings.first(where: { $0.key == key }) else { return fallback }
        return model.value(mod, spec) as? Bool ?? fallback
    }

    var body: some View {
        let animation = strSetting("runningAnimation", fallback: "orbit")
        let recentsOn = boolSetting("recentsBlock", fallback: true)
        let recentsHex = strSetting("recentsColor", fallback: "#6CC49B")
        let recentsSoft = strSetting("recentsStyle", fallback: "soft") != "standard"
        let projectHex = strSetting("defaultProjectColor", fallback: "#9AA3AE")

        let accent = Color(hex: projectHex)
        let recentsAccent = Color(hex: recentsHex)
        let surface = isDark ? Color(hex: "#191918") : Color(hex: "#F4F3EE")
        let surfaceBorder = isDark ? Color.white.opacity(0.10) : Color.black.opacity(0.08)
        let baseText = isDark ? Color(hex: "#E6E4DD") : Color(hex: "#262522")
        let titleColor = baseText.blended(with: accent, fraction: 0.65)
        let softText = baseText.blended(with: accent, fraction: 0.25)
        let recentsTitleColor = baseText.blended(with: recentsAccent, fraction: 0.65)
        let recentsSoftText = baseText.blended(with: recentsAccent, fraction: 0.25)

        TimelineView(.animation(minimumInterval: 1.0 / 60.0)) { context in
            let t = context.date.timeIntervalSinceReferenceDate
            let wave = 0.5 - 0.5 * cos(t * 2.0 * .pi / 2.4)
            let radius: CGFloat = 12
            let bgAlpha = animation == "breathe" ? (0.11 + 0.13 * wave) : 0.11

            VStack(alignment: .leading, spacing: 6) {
                if recentsOn {
                    VStack(alignment: .leading, spacing: 4) {
                        HStack(spacing: 8) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 6)
                                    .fill(recentsAccent.opacity(recentsSoft ? 0.20 : 0.26))
                                    .frame(width: 22, height: 22)
                                Image(systemName: "clock")
                                    .font(.system(size: 11, weight: .semibold))
                                    .foregroundStyle(recentsTitleColor)
                            }
                            Text("Recents · 最近")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(recentsTitleColor)
                            Spacer()
                            HStack(spacing: 4) {
                                Circle().fill(recentsAccent).frame(width: 7, height: 7)
                                Text("配色")
                                    .font(.system(size: 10.5, weight: .medium))
                                    .foregroundStyle(recentsTitleColor)
                            }
                            .padding(.horizontal, 6)
                            .padding(.vertical, 2)
                            .background(recentsAccent.opacity(0.18), in: Capsule())
                        }
                        HStack(spacing: 6) {
                            Circle().fill(recentsSoftText.opacity(0.35)).frame(width: 5, height: 5)
                            Text("最近的未分组对话")
                                .font(.system(size: 11.5))
                                .foregroundStyle(recentsSoftText.opacity(0.85))
                        }
                        .padding(.leading, 6)
                    }
                    .padding(9)
                    .background(recentsAccent.opacity(recentsSoft ? 0.07 : 0.11), in: RoundedRectangle(cornerRadius: radius))
                    .overlay(
                        RoundedRectangle(cornerRadius: radius)
                            .strokeBorder(recentsAccent.opacity(recentsSoft ? 0.18 : 0.14), lineWidth: 1)
                    )
                }

                ZStack {
                    RoundedRectangle(cornerRadius: radius)
                        .fill(accent.opacity(bgAlpha))

                    if animation == "shimmer" {
                        GeometryReader { geo in
                            let sweep = fmod(t / 2.2, 1.0)
                            let bandW = max(geo.size.width * 0.45, 50)
                            let x = -bandW + (geo.size.width + bandW * 2) * sweep
                            LinearGradient(colors: [.clear, accent.opacity(0.24), .clear], startPoint: .leading, endPoint: .trailing)
                                .frame(width: bandW)
                                .offset(x: x)
                        }
                        .clipShape(RoundedRectangle(cornerRadius: radius))
                    }

                    if animation == "bar" {
                        GeometryReader { geo in
                            let sweep = fmod(t / 1.6, 1.0)
                            let barW = geo.size.width * 0.40
                            let x = -barW + (geo.size.width + barW) * sweep
                            LinearGradient(colors: [.clear, accent, .clear], startPoint: .leading, endPoint: .trailing)
                                .frame(width: barW, height: 2)
                                .position(x: x + barW / 2, y: geo.size.height - 1)
                        }
                        .clipShape(RoundedRectangle(cornerRadius: radius))
                    }

                    if animation == "sparks" {
                        SparksOverlay(color: accent, time: t, count: 16, radius: radius)
                    }

                    RoundedRectangle(cornerRadius: radius)
                        .strokeBorder(
                            accent.opacity(animation == "pulse" ? (0.20 + 0.60 * wave) : 0.18),
                            lineWidth: animation == "pulse" ? 1.5 : 1
                        )

                    if animation == "orbit" {
                        OrbitOverlay(color: accent, radius: radius, phase: t / 3.0, dashFraction: 0.22, lineWidth: 1.5)
                    }

                    VStack(alignment: .leading, spacing: 5) {
                        HStack(spacing: 8) {
                            ZStack {
                                RoundedRectangle(cornerRadius: 6)
                                    .fill(accent.opacity(0.26))
                                    .frame(width: 22, height: 22)
                                Image(systemName: "folder.fill")
                                    .font(.system(size: 11))
                                    .foregroundStyle(titleColor)
                                if animation == "spinner" {
                                    OrbitOverlay(color: accent, radius: 7, phase: t / 1.1, dashFraction: 0.35, lineWidth: 1.5)
                                        .frame(width: 26, height: 26)
                                }
                                if animation == "dot" {
                                    Circle()
                                        .fill(accent)
                                        .frame(width: 6, height: 6)
                                        .shadow(color: accent.opacity(0.7 * (1 - wave)), radius: CGFloat(4 * wave))
                                        .offset(x: 10, y: -10)
                                }
                            }
                            Text("my-project")
                                .font(.system(size: 12.5, weight: .semibold))
                                .foregroundStyle(titleColor)
                            Spacer()
                            Text(animation)
                                .font(.system(size: 10, weight: .medium, design: .monospaced))
                                .foregroundStyle(softText.opacity(0.7))
                        }
                        HStack(spacing: 6) {
                            Circle().fill(accent).frame(width: 5, height: 5).opacity(0.4 + 0.6 * wave)
                            Text("正在运行的示例会话")
                                .font(.system(size: 11.5))
                                .foregroundStyle(softText)
                        }
                        .padding(.leading, 6)
                        HStack(spacing: 6) {
                            Circle().fill(softText.opacity(0.3)).frame(width: 5, height: 5)
                            Text("空闲的示例会话")
                                .font(.system(size: 11.5))
                                .foregroundStyle(softText.opacity(0.75))
                        }
                        .padding(.leading, 6)
                    }
                    .padding(10)
                }
                .shadow(color: accent.opacity(animation == "pulse" ? 0.30 * wave : 0), radius: CGFloat(10 * wave))

                Text("提示：在 Claude 侧边栏点击工作区图标或悬停标题「配色」，可单独或批量配置所有工作区颜色。")
                    .font(.system(size: 10.5))
                    .foregroundStyle(baseText.opacity(0.55))
                    .padding(.horizontal, 2)
            }
            .padding(8)
            .background(surface, in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(surfaceBorder))
        }
    }
}

private struct TopicBoardPreview: View {
    @EnvironmentObject var model: Model
    let mod: ModInfo
    let isDark: Bool

    private func setting(_ key: String, fallback: String) -> String {
        guard let spec = mod.settings.first(where: { $0.key == key }) else { return fallback }
        return model.value(mod, spec) as? String ?? fallback
    }

    var body: some View {
        let layout = setting("defaultLayout", fallback: "bubble")
        let appearance = setting("appearance", fallback: "auto")
        let shortcut = ShortcutCodec.displayLabel(setting("toggleShortcut", fallback: "Alt+KeyT"))
        let dark = appearance == "night" ? true : (appearance == "herbarium" ? false : isDark)

        let bg = dark ? Color(hex: "#151C21") : Color(hex: "#F4F1E6")
        let surface = dark ? Color(hex: "#1C252C") : Color(hex: "#FBF9F1")
        let border = dark ? Color.white.opacity(0.11) : Color(hex: "#445646").opacity(0.16)
        let ink = dark ? Color(hex: "#EAEFE9") : Color(hex: "#2E3A32")
        let muted = dark ? Color(hex: "#98A9AE") : Color(hex: "#666F63")
        let workC = dark ? Color(hex: "#283E4D") : Color(hex: "#B4C3CC")
        let createC = dark ? Color(hex: "#4A3226") : Color(hex: "#DFB899")
        let toolC = dark ? Color(hex: "#24404A") : Color(hex: "#A3C4CE")
        let exploreC = dark ? Color(hex: "#223F38") : Color(hex: "#A5C9BE")

        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Text("Topics · 关注空间")
                    .font(.system(size: 11.5, weight: .semibold))
                    .foregroundStyle(ink)
                Spacer()
                if !shortcut.isEmpty {
                    Text(shortcut)
                        .font(.system(size: 10, weight: .medium, design: .monospaced))
                        .foregroundStyle(muted)
                        .padding(.horizontal, 5)
                        .padding(.vertical, 2)
                        .background(surface, in: RoundedRectangle(cornerRadius: 4))
                }
                Text(layout == "bubble" ? "Bubble 面积" : "规整网格")
                    .font(.system(size: 10, weight: .medium))
                    .foregroundStyle(muted)
            }

            if layout == "bubble" {
                HStack(spacing: 6) {
                    topicMiniTile(name: "核心工作", share: "42%", color: workC, ink: ink, muted: muted,
                                  sessions: [("重构权限模块", Color(hex: "#38BDF8")), ("低峰跑批监控", Color(hex: "#A855F7"))])
                        .frame(maxWidth: .infinity)
                    VStack(spacing: 6) {
                        topicMiniTile(name: "产品与创作", share: "32%", color: createC, ink: ink, muted: muted,
                                      sessions: [("新版交互打磨", Color(hex: "#F59E0B"))])
                        HStack(spacing: 6) {
                            topicMiniTile(name: "工具", share: "14%", color: toolC, ink: ink, muted: muted, sessions: [])
                            topicMiniTile(name: "探索", share: "12%", color: exploreC, ink: ink, muted: muted, sessions: [])
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
                .frame(height: 112)
            } else {
                LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 6) {
                    topicMiniTile(name: "核心工作", share: "2", color: workC, ink: ink, muted: muted,
                                  sessions: [("重构权限模块", Color(hex: "#38BDF8"))])
                    topicMiniTile(name: "产品与创作", share: "1", color: createC, ink: ink, muted: muted,
                                  sessions: [("新版交互打磨", Color(hex: "#F59E0B"))])
                    topicMiniTile(name: "工具", share: "0", color: toolC, ink: ink, muted: muted, sessions: [])
                    topicMiniTile(name: "探索", share: "0", color: exploreC, ink: ink, muted: muted, sessions: [])
                }
            }

            HStack(spacing: 6) {
                Text("未归类会话")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundStyle(muted)
                Spacer()
                Text("拖拽归入上方 Topic ↗")
                    .font(.system(size: 9.5))
                    .foregroundStyle(muted.opacity(0.8))
            }
            HStack(spacing: 6) {
                ForEach(["接口压测报告", "文档整理记录"], id: \.self) { label in
                    HStack(spacing: 5) {
                        Circle().fill(Color(hex: "#22C55E")).frame(width: 5, height: 5)
                        Text(label).font(.system(size: 10.5)).foregroundStyle(ink).lineLimit(1)
                    }
                    .padding(.horizontal, 8)
                    .padding(.vertical, 5)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(surface, in: RoundedRectangle(cornerRadius: 7))
                    .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(border))
                }
            }
        }
        .padding(10)
        .background(bg, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(border))
    }

    private func topicMiniTile(
        name: String,
        share: String,
        color: Color,
        ink: Color,
        muted: Color,
        sessions: [(String, Color)]
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                Text(name).font(.system(size: 11, weight: .semibold)).foregroundStyle(ink).lineLimit(1)
                Spacer(minLength: 2)
                Text(share).font(.system(size: 9.5, design: .monospaced)).foregroundStyle(muted)
            }
            ForEach(sessions, id: \.0) { s in
                HStack(spacing: 4) {
                    Circle().fill(s.1).frame(width: 4.5, height: 4.5)
                    Text(s.0).font(.system(size: 9.5)).foregroundStyle(ink.opacity(0.9)).lineLimit(1)
                }
                .padding(.horizontal, 5)
                .padding(.vertical, 2.5)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(Color.white.opacity(0.18), in: RoundedRectangle(cornerRadius: 5))
            }
            Spacer(minLength: 0)
        }
        .padding(7)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(color, in: RoundedRectangle(cornerRadius: 9))
        .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(Color.white.opacity(0.22), lineWidth: 0.8))
    }
}

struct ContentView: View {
    @EnvironmentObject var model: Model

    var body: some View {
        Group {
            if model.accessibilityAllowed || model.skippedPermission {
                HStack(spacing: 0) {
                    sidebar
                    Divider().overlay(Color.hairline)
                    VStack(alignment: .leading, spacing: 0) {
                        pageHeader
                        Divider().overlay(Color.hairline)
                        ScrollView { page }
                        banner
                    }
                    .frame(minWidth: 440, maxWidth: .infinity)
                }
                .frame(minHeight: 420, maxHeight: .infinity)
            } else {
                // Fixed size: with .contentSize the window fits it, then grows for the main screen.
                VStack(alignment: .leading, spacing: 16) {
                    header
                    permissionStep
                }
                .padding(.horizontal, 24)
                .padding(.bottom, 24)
                // Clears the traffic lights of the hidden title bar.
                .padding(.top, 30)
                .frame(width: 430)
                .fixedSize(horizontal: false, vertical: true)
            }
        }
        .background(Color.canvas)
        .alert(
            "Turn off Claude Desktop Mods?",
            isPresented: Binding(get: { model.pendingEnabled == false }, set: { if !$0 { model.pendingEnabled = nil } })
        ) {
            Button("Restart Claude") {
                model.pendingEnabled = nil
                Task { await model.setEnabled(false) }
            }
            Button("Cancel", role: .cancel) { model.pendingEnabled = nil }
        } message: {
            Text("Claude quits and reopens without mods. Your installed mods and their settings are kept.")
        }
    }

    // MARK: Sidebar

    private var sidebar: some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 8) {
                Image(nsImage: NSApp.applicationIconImage)
                    .resizable()
                    .frame(width: 28, height: 28)
                Text("Claude Desktop Mods")
                    .font(.system(size: 17, weight: .semibold, design: .serif))
                    .lineLimit(1)
                    .minimumScaleFactor(0.9)
            }
            // Same height and top as the page header, so both titles sit on one line.
            .frame(height: 30)
            .padding(.horizontal, 4)
            .padding(.bottom, 24)
            ForEach(Tab.allCases) { tab in
                Button {
                    model.tab = tab
                } label: {
                    HStack(spacing: 9) {
                        Image(systemName: tab.symbol).frame(width: 16)
                        Text(tab.rawValue)
                        Spacer()
                        if tab == .installed, model.updateCount > 0 {
                            Badge(text: model.updateCount == 1 ? "1 update" : "\(model.updateCount) updates",
                                  color: .accent)
                        } else if tab == .installed, !model.installed.isEmpty {
                            Text("\(model.installed.count)").foregroundStyle(Color.muted)
                        }
                    }
                    .font(.system(size: 13.5))
                    .padding(.horizontal, 10)
                    .padding(.vertical, 7)
                    .background(model.tab == tab ? Color.primary.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 8))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .foregroundStyle(model.tab == tab ? Color.primary : Color.muted)
            }
            Spacer()
            status
        }
        .padding(.horizontal, 10)
        .padding(.top, 30)
        .padding(.bottom, 14)
        .frame(width: 230, alignment: .leading)
    }

    private var status: some View {
        let (symbol, color, text): (String, Color, String) =
            !model.claudeRunning ? ("circle", .gray, "Claude isn't open")
            : model.enabled ? ("checkmark.circle", .green, "Mods are on")
            : ("exclamationmark.circle", .orange, "Mods are off")
        return VStack(alignment: .leading, spacing: 3) {
            HStack(spacing: 5) {
                Image(systemName: symbol).foregroundStyle(color)
                Text(model.claudeVersion.map { "Claude \($0)" } ?? "Claude")
            }
            Text(text).foregroundStyle(Color.muted)
        }
        .font(.system(size: 12))
        .padding(.horizontal, 10)
    }

    // MARK: Pages

    private var pageHeader: some View {
        HStack {
            Text(model.tab.rawValue).font(.system(size: 15, weight: .semibold))
            Spacer()
            if model.tab == .installed, !model.installed.isEmpty {
                Text(checkedText).font(.system(size: 12)).foregroundStyle(Color.muted)
                Button {
                    Task { await model.checkForUpdates() }
                } label: {
                    Label("Check for updates", systemImage: "arrow.clockwise")
                }
                .buttonStyle(AppButtonStyle())
                .disabled(model.checkingForUpdates || model.busy != nil)
            }
        }
        .frame(height: 30)
        .padding(.horizontal, 20)
        .padding(.top, 30)
        .padding(.bottom, 12)
    }

    private var checkedText: String {
        if model.checkingForUpdates { return "Checking…" }
        guard let lastChecked = model.lastChecked else { return "" }
        let ago = Date().timeIntervalSince(lastChecked) < 60 ? "just now"
            : RelativeDateTimeFormatter().localizedString(for: lastChecked, relativeTo: Date())
        return "Checked \(ago)"
    }

    private var versionDetail: String {
        if model.appUpdate != nil { return "A new version is out. The app restarts to update." }
        if model.checkingForUpdates { return "Checking…" }
        return model.lastChecked == nil ? "Not checked yet" : "Up to date. \(checkedText)."
    }

    @ViewBuilder private var page: some View {
        switch model.tab {
        case .installed: installedPage
        case .catalog: catalogPage
        case .settings: settingsPage
        }
    }

    @ViewBuilder private var installedPage: some View {
        if model.installed.isEmpty {
            VStack(spacing: 10) {
                Image(systemName: "puzzlepiece.extension.fill").font(.system(size: 28)).foregroundStyle(Color.muted)
                Text("No mods yet").font(.system(size: 14, weight: .semibold))
                Text("Add mods to Claude Desktop from the catalog.")
                    .font(.system(size: 12.5)).foregroundStyle(Color.muted)
                Button("Browse catalog") { model.tab = .catalog }
                    .buttonStyle(AppButtonStyle(prominent: true))
                    .padding(.top, 4)
            }
            .frame(maxWidth: .infinity)
            .padding(.top, 70)
        } else {
            VStack(spacing: 0) {
                if model.updateCount > 0 { updatesBanner }
                ForEach(model.installed) { InstalledRow(mod: $0) }
            }
        }
    }

    private var updatesBanner: some View {
        let updated = model.mods.filter { model.updates[$0.id] != nil }
        return VStack(spacing: 0) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "sparkles").font(.system(size: 15)).padding(.top, 1)
                VStack(alignment: .leading, spacing: 3) {
                    Text(model.updateCount == 1 ? "1 update available" : "\(model.updateCount) updates available")
                        .font(.system(size: 13, weight: .semibold))
                    ForEach(updated) { mod in
                        let note = model.updateNotes[mod.id].map { ": \($0)" } ?? ""
                        Text("\(mod.name) \(model.updates[mod.id] ?? "")\(note)")
                            .font(.system(size: 12))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if let appUpdate = model.appUpdate {
                        Text("Claude Desktop Mods \(appUpdate): the app restarts to update").font(.system(size: 12))
                    }
                }
                Spacer(minLength: 8)
                Button("Update all") { Task { await model.updateAll() } }
                    .buttonStyle(AppButtonStyle(prominent: true))
                    .disabled(model.busy != nil)
            }
            .foregroundStyle(Color.accent)
            .padding(12)
            .background(Color.accentWash, in: RoundedRectangle(cornerRadius: 10))
            .padding(.horizontal, 12)
            .padding(.vertical, 12)
            Divider().overlay(Color.hairline)
        }
    }

    private var catalogPage: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(model.mods) { mod in
                ListRow {
                    HStack(spacing: 10) {
                        ModTitle(mod: mod)
                        Spacer(minLength: 8)
                        if model.isInstalled(mod) {
                            Badge(text: "Installed", color: .green)
                        } else {
                            Button("Install") { model.install(mod) }
                                .buttonStyle(AppButtonStyle())
                        }
                    }
                }
            }
            HStack(spacing: 4) {
                Text("Want to add your own mod?").foregroundStyle(Color.muted)
                Link("Read the guide ↗", destination: contributingGuide).foregroundStyle(Color.accent)
            }
            .font(.system(size: 12))
            .padding(.horizontal, 20)
            .padding(.vertical, 14)
        }
    }

    private var settingsPage: some View {
        VStack(alignment: .leading, spacing: 0) {
            ListRow {
                HStack(spacing: 10) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Version \(appVersion)").font(.system(size: 13, weight: .medium))
                        Text(versionDetail).font(.system(size: 12)).foregroundStyle(Color.muted)
                    }
                    Spacer(minLength: 8)
                    if let appUpdate = model.appUpdate {
                        Button("Update to \(appUpdate)") { Task { await model.updateApp() } }
                            .buttonStyle(AppButtonStyle(prominent: true))
                            .disabled(model.busy != nil)
                    } else {
                        Button {
                            Task { await model.checkForUpdates() }
                        } label: {
                            Label("Check for updates", systemImage: "arrow.clockwise")
                        }
                        .buttonStyle(AppButtonStyle())
                        .disabled(model.checkingForUpdates || model.busy != nil)
                    }
                }
            }
            ToggleRow(
                title: "Run mods when Claude opens",
                detail: "Runs them a few seconds after Claude starts.",
                isOn: $model.autoApply
            )
            ToggleRow(
                title: "Check for updates automatically",
                detail: "At launch, then every 6 hours. Updating is always your click.",
                isOn: $model.autoCheck
            )
            ToggleRow(
                title: "Open at login",
                detail: "Stays in the menu bar, ready for each launch.",
                isOn: Binding(get: { model.openAtLogin }, set: { model.setOpenAtLogin($0) })
            )
            if !model.accessibilityAllowed {
                ListRow {
                    HStack(spacing: 10) {
                        Image(systemName: "hand.raised.fill").foregroundStyle(Color.accent)
                        Text("Allow Accessibility so it can type the shortcuts.")
                            .font(.system(size: 12.5))
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer()
                        Button("Allow…") { model.allowAccessibility() }
                            .buttonStyle(AppButtonStyle(prominent: true))
                    }
                }
            }
            StatusRow(title: "Developer Mode", value: model.developerMode ? "On" : "Off", ok: model.developerMode)
            ListRow(vertical: 9) {
                HStack {
                    Text("Mods in Claude").font(.system(size: 13))
                    Spacer()
                    // Running again needs no restart: it recovers mods Claude dropped, say after an update.
                    if model.enabled {
                        Button("Hot reload") { Task { await model.hotReloadMods() } }
                            .buttonStyle(AppButtonStyle(prominent: true))
                            .disabled(model.busy != nil || !model.canHotReload)
                            .help("Rebuild and reload latest mod code without restarting Claude")
                        Button("Run now") { Task { await model.applyMods() } }
                            .buttonStyle(AppButtonStyle())
                            .disabled(model.busy != nil || !model.claudeRunning)
                    } else if model.hasModsOn {
                        Button("Turn on") { Task { await model.applyChanges() } }
                            .buttonStyle(AppButtonStyle(prominent: true))
                            .disabled(model.busy != nil)
                    }
                    Badge(text: model.enabled ? "On" : "Off", color: model.enabled ? .green : Color.muted)
                }
            }
            StatusRow(title: "Accessibility", value: model.accessibilityAllowed ? "Allowed" : "Not allowed",
                      ok: model.accessibilityAllowed)
            HStack {
                Button {
                    model.openConfigFolder()
                } label: {
                    Label("Open folder", systemImage: "folder")
                }
                .buttonStyle(AppButtonStyle())
                Spacer()
                if model.enabled {
                    Button("Turn off mods") { model.pendingEnabled = false }
                        .buttonStyle(AppButtonStyle())
                        .disabled(model.busy != nil)
                }
                Button("Uninstall…") { model.confirmingUninstall = true }
                    .buttonStyle(AppButtonStyle(destructive: true))
                    .disabled(model.busy != nil)
            }
            .padding(20)
        }
        .alert("Uninstall Claude Desktop Mods?", isPresented: $model.confirmingUninstall) {
            Button("Uninstall", role: .destructive) { Task { await model.uninstall() } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("Claude restarts without mods, Developer Mode goes back to how it was, and this app moves to the Trash. Claude, your conversations and its settings stay as they are. The repository folder stays too.")
        }
    }

    /// The one place that applies changes: shown only while some are waiting for a restart.
    @ViewBuilder private var banner: some View {
        if model.busy != nil || model.pendingChanges > 0 || model.message != nil {
            HStack(spacing: 10) {
                if let busy = model.busy {
                    ProgressView().controlSize(.small)
                    Text(busy)
                } else if model.pendingChanges > 0, model.changesApplyLive {
                    Image(systemName: "checkmark.circle")
                    Text(model.pendingChanges == 1 ? "1 change, no restart needed"
                         : "\(model.pendingChanges) changes, no restart needed")
                    Spacer(minLength: 8)
                    Button("Apply") { Task { await model.applyLiveSettings() } }
                        .buttonStyle(AppButtonStyle())
                } else if model.pendingChanges > 0, model.canHotReload {
                    Image(systemName: "bolt.fill")
                    Text(model.pendingChanges == 1 ? "1 change ready (no restart needed)"
                         : "\(model.pendingChanges) changes ready (no restart needed)")
                    Spacer(minLength: 8)
                    Button("Hot reload") { Task { await model.hotReloadMods() } }
                        .buttonStyle(AppButtonStyle(prominent: true))
                    Button("Restart Claude") { Task { await model.applyChanges() } }
                        .buttonStyle(AppButtonStyle())
                } else if model.pendingChanges > 0 {
                    Image(systemName: "arrow.clockwise")
                    Text(model.pendingChanges == 1 ? "1 change applies at next launch"
                         : "\(model.pendingChanges) changes apply at next launch")
                    Spacer(minLength: 8)
                    Button("Restart Claude") { Task { await model.applyChanges() } }
                        .buttonStyle(AppButtonStyle())
                } else if let message = model.message {
                    Text(message)
                    Spacer(minLength: 0)
                }
            }
            .font(.system(size: 12.5))
            .foregroundStyle(Color.accent)
            .frame(minHeight: 28)
            .padding(.horizontal, 14)
            .padding(.vertical, 10)
            .background(Color.accentWash, in: RoundedRectangle(cornerRadius: 10))
            .padding(12)
        }
    }

    private var permissionStep: some View {
        VStack(alignment: .leading, spacing: 10) {
            Card {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 8) {
                        Image(systemName: "hand.raised.fill").foregroundStyle(Color.accent)
                        Text("One permission first").font(.system(size: 15, weight: .semibold))
                    }
                    Text("Claude Desktop Mods runs your mods by typing DevTools shortcuts in Claude. macOS only allows that with Accessibility.")
                        .font(.system(size: 12.5))
                        .foregroundStyle(Color.muted)
                        .fixedSize(horizontal: false, vertical: true)
                    VStack(alignment: .leading, spacing: 6) {
                        permissionStepLine(1, "Click Open Settings.")
                        permissionStepLine(2, "Turn on Claude Desktop Mods in the list.")
                        permissionStepLine(3, "Already on but not detected? Select it, remove it with −, then add it back with +.")
                    }
                    HStack(spacing: 8) {
                        Button("Open Settings") { model.allowAccessibility() }
                            .buttonStyle(AppButtonStyle(prominent: true))
                        Button("Relaunch") { model.relaunch() }
                            .buttonStyle(AppButtonStyle())
                            .help("Some Macs only see the permission after a relaunch")
                        Spacer()
                        ProgressView().controlSize(.small)
                        Text("Waiting…").font(.system(size: 11.5)).foregroundStyle(Color.muted)
                    }
                }
                .padding(16)
            }
            Button("Skip for now") { model.skippedPermission = true }
                .buttonStyle(.plain)
                .font(.system(size: 11.5))
                .foregroundStyle(Color.muted)
        }
    }

    private func permissionStepLine(_ number: Int, _ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text("\(number)")
                .font(.system(size: 10.5, weight: .semibold))
                .frame(width: 18, height: 18)
                .background(Color.accent.opacity(0.18), in: Circle())
                .foregroundStyle(Color.accent)
            Text(text).font(.system(size: 12.5)).fixedSize(horizontal: false, vertical: true)
        }
    }

    // The permission step's header; the main screen has the sidebar instead.
    private var header: some View {
        HStack(spacing: 12) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 44, height: 44)
            VStack(alignment: .leading, spacing: 2) {
                Text("Claude Desktop Mods").font(.system(size: 21, weight: .regular, design: .serif)).fixedSize()
                Text("Mods for Claude Desktop")
                    .font(.system(size: 12)).foregroundStyle(Color.muted)
            }
            Spacer()
            Button {
                model.openConfigFolder()
            } label: {
                Image(systemName: "folder")
            }
            .buttonStyle(AppButtonStyle())
            .help("Open the Claude Desktop Mods folder")
        }
    }

}

struct MenuContent: View {
    @EnvironmentObject var model: Model
    @Environment(\.openWindow) private var openWindow

    var body: some View {
        if model.updateCount > 0 {
            Button(model.updateCount == 1 ? "Install 1 update" : "Install \(model.updateCount) updates") {
                Task { await model.updateAll() }
            }
            Divider()
        }
        if model.enabled, model.claudeRunning {
            Button("Hot reload mods (no restart)") { Task { await model.hotReloadMods() } }
            Button("Run saved snippet") { Task { await model.applyMods() } }
        }
        Button("Check for updates") { Task { await model.checkForUpdates() } }
        Button("Open Claude Desktop Mods…") {
            openWindow(id: "main")
            NSApp.activate(ignoringOtherApps: true)
        }
        Divider()
        Button("Quit Claude Desktop Mods") { NSApp.terminate(nil) }
    }
}

@main
struct ClaudeDesktopModsApp: App {
    @StateObject private var model = Model()

    var body: some Scene {
        Window("Claude Desktop Mods", id: "main") {
            ContentView().environmentObject(model)
        }
        .defaultSize(width: 680, height: 420)
        .windowResizability(.contentSize)
        .windowStyle(.hiddenTitleBar)

        MenuBarExtra("Claude Desktop Mods", systemImage: "puzzlepiece.extension.fill") {
            MenuContent().environmentObject(model)
        }
    }
}
