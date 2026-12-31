// Turns speech into words for Studio, on this Mac only. The page says when to listen; the words go back to it as they come.
// The microphone stays open between phrases while the recogniser starts afresh, so nothing said in between is lost and long sessions keep working.
import AVFoundation
import Speech
import WebKit

final class StudioSpeech: NSObject, WKScriptMessageHandler {
  private let engine = AVAudioEngine()
  private let lock = NSLock()
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var recognizer: SFSpeechRecognizer?
  private var pause: DispatchWorkItem?
  private weak var view: WKWebView?
  private var session = 0, turn = 0, failures = 0
  private var open = false, holding = false, released = false
  private var words = ""
  private static let hints = ["split", "trim", "undo", "redo", "zoom in", "zoom out", "subtitles", "captions", "transition", "fade", "timeline", "playhead", "keyframe", "crop", "mute", "scene", "black and white", "undo the zoom", "make the subtitles yellow", "cut the first two seconds", "lower the music", "speed it up", "slow it down", "regenerate this scene"]

  func userContentController(_ controller: WKUserContentController, didReceive m: WKScriptMessage) {
    let from = m.frameInfo.securityOrigin
    guard m.frameInfo.isMainFrame, from.host == base.host, from.port == base.port, from.protocol == "http", let what = m.body as? String else { return }
    switch what {
    case "release" where holding: release()
    case "start", "hold":
      stop()
      view = m.webView
      holding = what == "hold"
      let mine = session
      SFSpeechRecognizer.requestAuthorization { speech in
        AVCaptureDevice.requestAccess(for: .audio) { sound in
          DispatchQueue.main.async {
            guard mine == self.session else { return }
            guard speech == .authorized else { return self.fail("Reelforge may not turn speech into words yet. Allow it in System Settings, Privacy & Security, Speech Recognition.") }
            guard sound else { return self.fail("Reelforge may not use the microphone yet. Allow it in System Settings, Privacy & Security, Microphone.") }
            self.begin()
          }
        }
      }
    case "stop": stop()
    default: break
    }
  }

  func stop() {
    session += 1
    turn += 1
    pause?.cancel()
    task?.cancel()
    task = nil
    swap(nil)
    if open { engine.inputNode.removeTap(onBus: 0); engine.stop(); open = false }
    NotificationCenter.default.removeObserver(self, name: .AVAudioEngineConfigurationChange, object: engine)
    holding = false; released = false; words = ""; failures = 0
  }

  private func swap(_ r: SFSpeechAudioBufferRecognitionRequest?) { lock.lock(); request = r; lock.unlock() }
  private func emit(_ kind: String, _ text: String = "") {
    view?.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('studioSpeech',{detail:{kind,text}}))", arguments: ["kind": kind, "text": text], in: nil, in: .page, completionHandler: nil)
  }
  private func fail(_ why: String) { stop(); emit("error", why) }

  /// The person's own language when this Mac can understand it by itself, else English.
  private static func ear() -> SFSpeechRecognizer? {
    for r in [SFSpeechRecognizer(), SFSpeechRecognizer(locale: Locale(identifier: "en-US"))] { if let r, r.supportsOnDeviceRecognition { return r } }
    return nil
  }

  private func begin() {
    guard let r = Self.ear() else { return fail("This Mac cannot understand speech by itself yet. Turn on Dictation in System Settings, Keyboard, then try again.") }
    recognizer = r
    let input = engine.inputNode, format = input.outputFormat(forBus: 0)
    guard format.channelCount > 0, format.sampleRate > 0 else { return fail("No microphone was found. Connect one, then try again.") }
    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] sound, _ in
      guard let self else { return }
      self.lock.lock(); self.request?.append(sound); self.lock.unlock()
    }
    open = true
    engine.prepare()
    do { try engine.start() } catch { return fail("The microphone could not be opened. Another app may be using it.") }
    let mine = session
    NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: .main) { [weak self] _ in
      guard let self, self.session == mine, self.open else { return } // headphones came or went: carry on with the new microphone
      let hold = self.holding, page = self.view
      self.stop(); self.view = page; self.holding = hold; self.begin()
    }
    hear()
    emit("ready")
  }

  /// Starts on the next phrase.
  private func hear() {
    guard let recognizer else { return }
    turn += 1
    let mine = turn
    words = ""
    task?.cancel()
    let r = SFSpeechAudioBufferRecognitionRequest()
    r.requiresOnDeviceRecognition = true // never sent to a server
    r.shouldReportPartialResults = true
    r.addsPunctuation = true
    r.contextualStrings = Self.hints
    swap(r)
    task = recognizer.recognitionTask(with: r) { result, error in
      DispatchQueue.main.async {
        guard mine == self.turn else { return }
        if let result {
          let text = result.bestTranscription.formattedString
          if !text.isEmpty, text != self.words { self.failures = 0; self.words = text; self.emit("partial", text); if !self.holding { self.rest(mine) } }
          if result.isFinal { self.finish() }
        } else if error != nil {
          // silence ends a request with an error. That is normal; anything that keeps failing at once is not
          if self.holding && self.released || !self.words.isEmpty { return self.finish() }
          self.failures += 1
          if self.failures > 20 { return self.fail("Listening stopped working. Try again.") }
          DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) { if mine == self.turn { self.hear() } }
        }
      }
    }
  }

  /// A short pause ends a phrase.
  private func rest(_ mine: Int) {
    pause?.cancel()
    let w = DispatchWorkItem { if mine == self.turn { self.finish() } }
    pause = w
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.8, execute: w)
  }

  private func finish() {
    let text = words
    pause?.cancel()
    if holding {
      if !released { words = ""; if !text.isEmpty { emit("final", text) }; return hear() }
      stop()
      return emit("released", text)
    }
    if !text.isEmpty { emit("final", text) }
    hear()
  }

  private func release() {
    released = true
    lock.lock(); request?.endAudio(); lock.unlock()
    let mine = session
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { if mine == self.session, self.holding { self.finish() } }
  }
}
