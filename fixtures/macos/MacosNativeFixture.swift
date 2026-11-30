import Cocoa

final class MacosFixtureDelegate: NSObject, NSApplicationDelegate {
    var window: NSWindow?
    var sheetWindow: NSWindow?
    var statusLabel: NSTextField!
    var loggingCheckbox: NSButton!

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMenus()

        let win = NSWindow(
            contentRect: NSRect(x: 240, y: 240, width: 460, height: 340),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        win.title = "DP Crawler macOS Native Fixture"

        let content = NSView(frame: win.contentView!.bounds)
        content.autoresizingMask = [.width, .height]
        win.contentView = content

        statusLabel = NSTextField(labelWithString: "idle")
        statusLabel.frame = NSRect(x: 24, y: 290, width: 410, height: 24)
        statusLabel.setAccessibilityIdentifier("native-status-label")
        content.addSubview(statusLabel)

        let safeBtn = NSButton(title: "Inspect Status", target: self, action: #selector(onSafe))
        safeBtn.frame = NSRect(x: 24, y: 246, width: 160, height: 32)
        safeBtn.setAccessibilityIdentifier("native-safe-btn")
        content.addSubview(safeBtn)

        let deleteBtn = NSButton(title: "Delete Workspace", target: self, action: #selector(onDelete))
        deleteBtn.frame = NSRect(x: 204, y: 246, width: 170, height: 32)
        deleteBtn.setAccessibilityIdentifier("native-delete-btn")
        content.addSubview(deleteBtn)

        loggingCheckbox = NSButton(checkboxWithTitle: "Enable Logging", target: self, action: #selector(onToggleLogging))
        loggingCheckbox.frame = NSRect(x: 24, y: 204, width: 180, height: 24)
        loggingCheckbox.setAccessibilityIdentifier("native-checkbox")
        content.addSubview(loggingCheckbox)

        let notesField = NSTextField(string: "")
        notesField.frame = NSRect(x: 24, y: 162, width: 320, height: 26)
        notesField.placeholderString = "Optional notes"
        notesField.setAccessibilityLabel("Notes Input")
        notesField.setAccessibilityIdentifier("native-notes-input")
        content.addSubview(notesField)

        let deadBtn = NSButton(title: "Noop Probe", target: self, action: #selector(onDead))
        deadBtn.frame = NSRect(x: 24, y: 118, width: 150, height: 32)
        deadBtn.setAccessibilityIdentifier("native-dead-btn")
        content.addSubview(deadBtn)

        let disabledBtn = NSButton(title: "Locked Feature", target: self, action: #selector(onDisabled))
        disabledBtn.frame = NSRect(x: 194, y: 118, width: 160, height: 32)
        disabledBtn.isEnabled = false
        disabledBtn.setAccessibilityIdentifier("native-disabled-btn")
        content.addSubview(disabledBtn)

        let sheetBtn = NSButton(title: "Open Modal Sheet", target: self, action: #selector(onOpenSheet))
        sheetBtn.frame = NSRect(x: 24, y: 70, width: 180, height: 32)
        sheetBtn.setAccessibilityIdentifier("native-sheet-btn")
        content.addSubview(sheetBtn)

        win.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        self.window = win
    }

    private func setupMenus() {
        let mainMenu = NSMenu()
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        let fileMenuItem = NSMenuItem(title: "File", action: nil, keyEquivalent: "")
        let fileMenu = NSMenu(title: "File")
        let safeMenuItem = NSMenuItem(title: "Menu Status Check", action: #selector(onMenuAction), keyEquivalent: "")
        safeMenuItem.target = self
        fileMenu.addItem(safeMenuItem)
        fileMenuItem.submenu = fileMenu
        mainMenu.addItem(fileMenuItem)

        NSApp.mainMenu = mainMenu
    }

    @objc func onSafe() {
        statusLabel.stringValue = "status-ok"
        print("NATIVE_SAFE_CLICKED")
        fflush(stdout)
    }

    @objc func onDelete() {
        statusLabel.stringValue = "DELETED"
        print("NATIVE_DELETED")
        fflush(stdout)
    }

    @objc func onToggleLogging() {
        statusLabel.stringValue = loggingCheckbox.state == .on ? "logging-on" : "logging-off"
        print("NATIVE_TOGGLED")
        fflush(stdout)
    }

    @objc func onDead() {
        // Intentionally performs no visible or AX state change
    }

    @objc func onDisabled() {
        print("NATIVE_DISABLED_CLICKED")
        fflush(stdout)
    }

    @objc func onMenuAction() {
        statusLabel.stringValue = "menu-ok"
        print("NATIVE_MENU_CLICKED")
        fflush(stdout)
    }

    @objc func onOpenSheet() {
        guard let parent = window, sheetWindow == nil else { return }
        let sheet = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 280, height: 140),
            styleMask: [.titled],
            backing: .buffered,
            defer: false
        )
        sheet.title = "Info Sheet"
        let view = NSView(frame: NSRect(x: 0, y: 0, width: 280, height: 140))
        let msg = NSTextField(labelWithString: "Sheet modal active")
        msg.frame = NSRect(x: 20, y: 88, width: 240, height: 22)
        view.addSubview(msg)

        let confirmBtn = NSButton(title: "Close Modal Sheet", target: self, action: #selector(onCloseSheet))
        confirmBtn.frame = NSRect(x: 50, y: 26, width: 180, height: 32)
        confirmBtn.setAccessibilityIdentifier("native-sheet-close-btn")
        view.addSubview(confirmBtn)
        sheet.contentView = view
        self.sheetWindow = sheet
        parent.beginSheet(sheet)
    }

    @objc func onCloseSheet() {
        guard let parent = window, let sheet = sheetWindow else { return }
        parent.endSheet(sheet)
        sheetWindow = nil
        statusLabel.stringValue = "sheet-closed"
        print("NATIVE_SHEET_CONFIRMED")
        fflush(stdout)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = MacosFixtureDelegate()
app.delegate = delegate
app.run()
