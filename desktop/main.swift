// The Reelforge Mac app: starts the program that does everything (bin/reelforge), shows it in a window, and connects this
// computer to the web version when someone presses Connect there.
import Cocoa
import WebKit

let info = Bundle.main.infoDictionary ?? [:]
let env = ProcessInfo.processInfo.environment
let home = env["REELFORGE_HOME"] ?? info["ReelforgeHome"] as? String ?? Bundle.main.bundleURL.deletingLastPathComponent().path
let port = env["PORT"] ?? "3100"
let base = URL(string: "http://127.0.0.1:\(port)")!

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  var window: NSWindow!
  let studioSpeech = StudioSpeech()
  var web: WKWebView!
  var program: Process?
  var saved: [ObjectIdentifier: URL] = [:]
  var quitting = false
  let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)

  func applicationDidFinishLaunching(_ n: Notification) {
    menu()
    signal(SIGTERM, SIG_IGN) // a logout or `kill` quits properly too, taking the program along
    term.setEventHandler { NSApp.terminate(nil) }
    term.resume()
    let c = WKWebViewConfiguration()
    c.userContentController.add(studioSpeech, name: "studioVoice")
    c.applicationNameForUserAgent = "ReelforgeApp"
    c.preferences.isElementFullscreenEnabled = true
    web = WKWebView(frame: .zero, configuration: c)
    NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: nil, queue: .main) { _ in self.studioSpeech.stop() }
    web.navigationDelegate = self
    web.uiDelegate = self
    web.allowsBackForwardNavigationGestures = true
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1280, height: 860), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.title = "Reelforge"
    window.minSize = NSSize(width: 390, height: 560)
    window.isReleasedWhenClosed = false
    window.contentView = web
    window.center()
    window.setFrameAutosaveName("main")
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    say("Starting Reelforge…", "This takes a few seconds.")
    begin()
  }

  // MARK: the program

  func healthy(_ done: @escaping (Bool) -> Void) {
    var r = URLRequest(url: base.appendingPathComponent("api/health"))
    r.timeoutInterval = 2
    URLSession.shared.dataTask(with: r) { d, _, _ in
      let ok = d.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }?["ok"] as? Bool ?? false
      DispatchQueue.main.async { done(ok) }
    }.resume()
  }

  func begin() {
    healthy { ok in
      if ok { self.open() } else { self.start(); self.wait(60) }
    }
  }

  func start() {
    if !FileManager.default.isExecutableFile(atPath: home + "/vendor/claude-animation-skills/kit/.venv/bin/python") && env["REELFORGE_PYTHON"] == nil {
      say("Run Setup.command first", "Keep this app with the extracted folder. Open Setup.command there, then quit and reopen ReelForge.")
      return
    }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: home + "/bin/reelforge")
    p.currentDirectoryURL = URL(fileURLWithPath: home)
    var e = env
    e["REELFORGE_HOME"] = home
    p.environment = e
    try? FileManager.default.createDirectory(atPath: home + "/run", withIntermediateDirectories: true)
    let log = home + "/run/reelforge.log"
    if !FileManager.default.fileExists(atPath: log) { FileManager.default.createFile(atPath: log, contents: nil, attributes: [.posixPermissions: 0o600]) }
    if let f = FileHandle(forWritingAtPath: log) { f.seekToEndOfFile(); p.standardOutput = f; p.standardError = f }
    p.terminationHandler = { _ in
      DispatchQueue.main.async {
        guard !self.quitting else { return }
        self.program = nil
        self.say("Reelforge stopped", "Starting it again…")
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.begin() }
      }
    }
    do { try p.run(); program = p } catch {
      say("Reelforge could not start", "The program was not found in \(home). Keep the application with its bin and worker folders.")
    }
  }

  func wait(_ left: Int) {
    guard program != nil else { return }
    healthy { ok in
      if ok { return self.open() }
      if left == 0 { return self.say("Reelforge did not start", "The reason is at the end of run/reelforge.log in \(home).") }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) { self.wait(left - 1) }
    }
  }

  func open() { web.load(URLRequest(url: base)) }

  func say(_ title: String, _ text: String) {
    func safe(_ s: String) -> String { s.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;") }
    web.loadHTMLString("<!doctype html><meta name=color-scheme content='light dark'><body style='font:16px/1.5 -apple-system;display:grid;place-items:center;height:90vh;margin:0 24px'><div role=status><h1 style='font-size:24px;margin:0 0 6px'>\(safe(title))</h1><p style='margin:0;max-width:46ch'>\(safe(text))</p></div>", baseURL: nil)
  }

  func applicationShouldTerminate(_ s: NSApplication) -> NSApplication.TerminateReply {
    quitting = true
    guard let p = program, p.isRunning else { return .terminateNow }
    p.terminate() // it stops its renders first; unfinished videos carry on the next time it opens
    let end = Date().addingTimeInterval(15)
    while p.isRunning && Date() < end { usleep(50_000) }
    return .terminateNow
  }

  // closing the window leaves it working, so a video can finish and the web version stays connected
  func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { false }
  func applicationShouldHandleReopen(_ s: NSApplication, hasVisibleWindows v: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }

  // MARK: connecting to the web version

  func application(_ a: NSApplication, open urls: [URL]) {
    guard let u = urls.first, let q = URLComponents(url: u, resolvingAgainstBaseURL: false)?.queryItems,
      let server = q.first(where: { $0.name == "server" })?.value, let host = URL(string: server)?.host else { return }
    let ask = NSAlert()
    ask.messageText = "Show this computer’s videos on \(host)?"
    ask.informativeText = "Whoever is signed in there can see, change and make videos on this computer while Reelforge is open. Only allow this if you pressed Connect on that website yourself."
    ask.addButton(withTitle: "Cancel")
    ask.addButton(withTitle: "Connect")
    guard ask.runModal() == .alertSecondButtonReturn else { return }
    let p = Process(), err = Pipe()
    p.executableURL = URL(fileURLWithPath: home + "/bin/reelforge")
    p.arguments = ["connect", u.absoluteString]
    p.standardError = err
    p.terminationHandler = { p in
      let why = String(data: err.fileHandleForReading.readDataToEndOfFile(), encoding: .utf8) ?? ""
      DispatchQueue.main.async {
        let done = NSAlert()
        done.messageText = p.terminationStatus == 0 ? "Connected" : "That did not connect"
        done.informativeText = p.terminationStatus == 0 ? "Go back to \(host). It carries on by itself." : why
        done.runModal()
      }
    }
    try? p.run()
  }

  // MARK: the window

  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, preferences: WKWebpagePreferences, decisionHandler: @escaping (WKNavigationActionPolicy, WKWebpagePreferences) -> Void) {
    if a.shouldPerformDownload { return decisionHandler(.download, preferences) }
    if let u = a.request.url, let h = u.host, h != base.host || u.port != base.port { // other sites open in the browser
      if a.navigationType == .linkActivated { NSWorkspace.shared.open(u) }
      return decisionHandler(.cancel, preferences)
    }
    decisionHandler(.allow, preferences)
  }
  func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
    let d = (r.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
    decisionHandler(d.hasPrefix("attachment") || !r.canShowMIMEType ? .download : .allow)
  }
  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let u = a.request.url, u.scheme == "http" || u.scheme == "https" { NSWorkspace.shared.open(u) }
    return nil
  }
  func webView(_ w: WKWebView, navigationAction a: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
  func webView(_ w: WKWebView, navigationResponse r: WKNavigationResponse, didBecome d: WKDownload) { d.delegate = self }
  func webView(_ w: WKWebView, didStartProvisionalNavigation n: WKNavigation!) { studioSpeech.stop() } // the page that asked to listen is gone
  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { studioSpeech.stop(); w.reload() }

  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename name: String, completionHandler: @escaping (URL?) -> Void) {
    let dir = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
    let stem = (name as NSString).deletingPathExtension, ext = (name as NSString).pathExtension
    var to = dir.appendingPathComponent(name), n = 2
    while FileManager.default.fileExists(atPath: to.path) { to = dir.appendingPathComponent("\(stem) \(n).\(ext)"); n += 1 }
    saved[ObjectIdentifier(d)] = to
    completionHandler(to)
  }
  func downloadDidFinish(_ d: WKDownload) {
    if let u = saved.removeValue(forKey: ObjectIdentifier(d)) { NSWorkspace.shared.activateFileViewerSelecting([u]) }
  }
  func download(_ d: WKDownload, didFailWithError e: Error, resumeData: Data?) {
    let a = NSAlert(); a.messageText = "The file was not saved"; a.informativeText = e.localizedDescription; a.runModal()
  }

  @objc func goHome(_ s: Any?) { window.makeKeyAndOrderFront(nil); open() }

  func menu() {
    let bar = NSMenu()
    func add(_ title: String, _ items: [(String, Selector?, String)]) {
      let m = NSMenu(title: title)
      for (t, a, k) in items { m.addItem(t == "-" ? .separator() : NSMenuItem(title: t, action: a, keyEquivalent: k)) }
      let i = NSMenuItem(); i.submenu = m; bar.addItem(i)
    }
    add("Reelforge", [("About Reelforge", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), ("-", nil, ""), ("Hide Reelforge", #selector(NSApplication.hide(_:)), "h"), ("Quit Reelforge", #selector(NSApplication.terminate(_:)), "q")])
    add("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), ("-", nil, ""), ("Cut", #selector(NSText.cut(_:)), "x"), ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
    add("View", [("Home", #selector(goHome(_:)), "H"), ("Reload", #selector(WKWebView.reload(_:)), "r"), ("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f")])
    add("Window", [("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Close", #selector(NSWindow.performClose(_:)), "w")])
    NSApp.mainMenu = bar
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
