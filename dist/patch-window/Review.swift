// A local, read-only macOS surface. Only the parent process writes requests,
// one JSON line per click. Closing the pipe terminates the window on reload.
import AppKit
import WebKit

let directory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let script = try NSData(contentsOf: directory.appendingPathComponent("viewer.deflate"), options: [])
    .decompressed(using: .zlib)
let style = try String(contentsOf: directory.appendingPathComponent("../app.css"), encoding: .utf8)
let html = """
<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<meta name="color-scheme" content="light dark">
<style>
@layer theme,base,components,utilities;
@layer base {
  :root {
    --spacing: .25rem; --font-mono: "SF Mono", Menlo, monospace;
    --text-xs: 12px; --text-xs--line-height: 1.45; --font-weight-medium: 500;
    --radius: 5px; --radius-sm: 4px; --radius-md: 6px;
    --surface-raised: #fff; --surface-recessed: #f6f8fa; --foreground: #1f2328;
    --border: #d1d9e0; --muted-foreground: #59636e; --state-hover: #e5edf8;
    --ring: #0969da; --success: #116329; --destructive: #cf222e;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --surface-raised: #0d1117; --surface-recessed: #151b23; --foreground: #f0f6fc;
      --border: #30363d; --muted-foreground: #a7b3c2; --state-hover: #243248;
      --ring: #4493f8; --success: #56d364; --destructive: #ff7b72;
    }
  }
  * { box-sizing: border-box; border: 0 solid var(--border) }
  body { margin: 0; font: 13px -apple-system, system-ui, sans-serif; background: var(--surface-raised); color: var(--foreground) }
  input, button, select { font: inherit; margin: 0; padding: 0; background: transparent; color: inherit }
  button { user-select: none }
  pre, p { margin: 0 }
  #root { height: 100vh; display: flex; overflow: hidden }
  .find-bar { display: flex; align-items: center; justify-content: flex-end; gap: 6px; flex-basis: 100%; min-width: 0 }
  .find-field { display: flex; align-items: center; gap: 8px; width: min(100%, 340px); min-width: 0;
                padding: 4px 8px; border: 1px solid var(--border); border-radius: 6px }
  .find-field:focus-within { border-color: var(--ring); box-shadow: 0 0 0 1px var(--ring) }
  .find-field input { outline: none; flex: 1; min-width: 0 }
  .find-field [role=status] { color: var(--muted-foreground); font-variant-numeric: tabular-nums }
  output { position: fixed; bottom: 1rem; left: 50%; transform: translateX(-50%); padding: 8px 14px;
           border-radius: 8px; color: var(--surface-raised); background: var(--foreground); z-index: 99 }
}
\(style)
</style><div id="root" data-bb-plugin="247c"></div>
"""

ProcessInfo.processInfo.processName = "247C Diff"
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let bounds = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 840)
let size = NSSize(width: min(1380, bounds.width * 0.9), height: min(960, bounds.height * 0.88))
let reviewWindow = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                      styleMask: [.titled, .closable, .miniaturizable, .resizable],
                      backing: .buffered, defer: false)
reviewWindow.isReleasedWhenClosed = false
reviewWindow.minSize = NSSize(width: 440, height: 320)
reviewWindow.center()
let main = NSMenu()
let application = main.addItem(withTitle: "247C", action: nil, keyEquivalent: "")
let applicationMenu = NSMenu()
applicationMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
applicationMenu.addItem(withTitle: "Quit 247C Diff", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
main.setSubmenu(applicationMenu, for: application)
let edit = main.addItem(withTitle: "Edit", action: nil, keyEquivalent: "")
let editMenu = NSMenu(title: "Edit")
editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
main.setSubmenu(editMenu, for: edit)
app.mainMenu = main

let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.userContentController.addUserScript(WKUserScript(
    source: String(decoding: script as Data, as: UTF8.self),
    injectionTime: .atDocumentEnd, forMainFrameOnly: true))
let view = WKWebView(frame: .zero, configuration: config)
reviewWindow.contentView = view
let titleObserver = view.observe(\.title, options: [.new]) { page, _ in
    if let title = page.title, !title.isEmpty { reviewWindow.title = title }
}

final class Review: NSObject, NSWindowDelegate, WKNavigationDelegate {
    @objc func findInDiff(_ sender: Any?) {
        reviewWindow.makeFirstResponder(view)
        view.evaluateJavaScript("window.dispatchEvent(new Event('find-in-diff'))")
    }

    func windowWillClose(_ notification: Notification) { NSApp.terminate(nil) }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { NSApp.terminate(nil) }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { readRequest() }

    func readRequest() {
        DispatchQueue.global().async {
            let line = readLine()
            DispatchQueue.main.async {
                guard let line = line else { NSApp.terminate(nil); return }
                // The script is constant. Diff text crosses WebKit only as data.
                view.callAsyncJavaScript("return window.showPatch(json)", arguments: ["json": line],
                                         in: nil, in: .page) { result in
                    guard case .success(let value) = result, let title = value as? String,
                          !title.isEmpty else { NSApp.terminate(nil); return }
                    reviewWindow.title = title
                    if reviewWindow.isMiniaturized { reviewWindow.deminiaturize(nil) }
                    reviewWindow.makeKeyAndOrderFront(nil)
                    NSApp.activate(ignoringOtherApps: true)
                    FileHandle.standardOutput.write(Data("shown\n".utf8))
                    self.readRequest()
                }
            }
        }
    }
}
let review = Review()
editMenu.addItem(.separator())
editMenu.addItem(withTitle: "Find in Diff…", action: #selector(Review.findInDiff(_:)), keyEquivalent: "f").target = review
reviewWindow.delegate = review
view.navigationDelegate = review
view.loadHTMLString(html, baseURL: nil)
app.run()
