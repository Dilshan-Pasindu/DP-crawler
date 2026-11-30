import Cocoa
import WebKit

final class FixtureDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow?
    var webView: WKWebView?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let win = NSWindow(
            contentRect: NSRect(x: 200, y: 200, width: 480, height: 320),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        win.title = "DP Crawler Tauri macOS WKWebView Fixture"
        let wv = WKWebView(frame: win.contentRect(forFrameRect: win.frame))
        win.contentView = wv
        wv.loadHTMLString(
            "<html><body><button data-testid='tauri-safe'>Inspect Shell</button></body></html>",
            baseURL: nil
        )
        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        self.window = win
        self.webView = wv
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = FixtureDelegate()
app.delegate = delegate
app.run()
