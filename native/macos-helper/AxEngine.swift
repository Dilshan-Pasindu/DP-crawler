import AppKit
import ApplicationServices
import CoreGraphics
import CryptoKit
import Foundation

struct EnvTelemetry: Encodable {
    let osVersion: String
    let architecture: String
    let interactiveDesktop: Bool
    let sessionStatus: String
    let sessionReason: String?
    let displaySummary: String?
    let dpi: Int?
    let runtimeVersion: String
    let backend: String
}

struct HelperCapabilitiesDto: Encodable {
    let discovery: Bool
    let invoke: Bool
    let setValue: Bool
    let toggle: Bool
    let select: Bool
    let expand: Bool
    let collapse: Bool
    let focus: Bool
    let keyboard: Bool
    let pointer: Bool
    let scrolling: Bool
    let screenshots: Bool
    let accessibilityEvents: Bool
    let stateRestore: Bool
}

struct InitializeResultDto: Encodable {
    let protocolVersion: String
    let helperName: String
    let helperVersion: String
    let capabilities: HelperCapabilitiesDto
    let environment: EnvTelemetry
}

struct AttachResultDto: Encodable {
    let attached: Bool
    let processId: Int
    let executablePath: String
    let windowTitle: String
    let bundleId: String?
    let reason: String?
}

struct BoundsDto: Encodable {
    let x: Double
    let y: Double
    let width: Double
    let height: Double
}

struct NodeDto: Encodable {
    let key: String
    let role: String
    let name: String
    let context: String
    let automationId: String?
    let title: String?
    let tooltip: String?
    let value: String?
    let bounds: BoundsDto?
    let visible: Bool
    let enabled: Bool
    let interactive: Bool
    let supportedActions: [String]
    let identityConfidence: String
    let driverRef: String
    let children: [NodeDto]
}

struct DiscoverResultDto: Encodable {
    let location: String
    let stateHash: String
    let nodes: [NodeDto]
    let scrollLimitReached: Bool?
}

struct SignalDto: Encodable {
    let kind: String
    let targetKey: String?
    let detail: String
    let inClickedSubtree: Bool
}

struct ExecuteResultDto: Encodable {
    let attempted: Bool
    let succeeded: Bool
    let obscured: Bool
    let unstable: Bool
    let dispatchMayHaveHappened: Bool?
    let unsupportedReason: String?
    let foregroundProcessMismatch: Bool?
    let signals: [SignalDto]
}

final class AxEngine {
    private var targetPid: pid_t = 0
    private var launchedProcess: Process?
    private var includeMenuBar: Bool = false
    private var refMap: [String: AXUIElement] = [:]
    private var refCounter: Int = 0

    deinit {
        cleanup()
    }

    func cleanup() {
        if let proc = launchedProcess, proc.isRunning {
            proc.terminate()
            usleep(150_000)
            if proc.isRunning {
                kill(proc.processIdentifier, SIGKILL)
            }
        }
        launchedProcess = nil
    }

    func probeEnvironment() -> EnvTelemetry {
        let trusted = AXIsProcessTrusted()
        let windowList = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID)
        let sessionDict = CGSessionCopyCurrentDictionary() as? [String: Any]
        let onConsole = (sessionDict?["kCGSSessionOnConsoleKey"] as? Int ?? 0) == 1
            || (sessionDict?["kCGSSessionOnConsoleKey"] as? Bool ?? false)
        let screenLocked = (sessionDict?["CGSSessionScreenIsLocked"] as? Int ?? 0) == 1
            || (sessionDict?["CGSSessionScreenIsLocked"] as? Bool ?? false)
        let interactive = windowList != nil && onConsole && !screenLocked
        var sysinfo = utsname()
        uname(&sysinfo)
        let arch = withUnsafePointer(to: &sysinfo.machine) {
            $0.withMemoryRebound(to: CChar.self, capacity: Int(_SYS_NAMELEN)) {
                String(cString: $0)
            }
        }
        let mainDisplay = CGMainDisplayID()
        let bounds = CGDisplayBounds(mainDisplay)
        let displaySummary = "\(Int(bounds.width))x\(Int(bounds.height))"

        let status = (trusted && interactive) ? "OK" : "BLOCKED_ENVIRONMENT"
        var reason: String? = nil
        if !trusted {
            reason = "macOS Accessibility permission not granted (AXIsProcessTrusted() == false)"
        } else if !interactive {
            reason = "Interactive unlocked macOS console WindowServer session is unavailable"
        }

        return EnvTelemetry(
            osVersion: ProcessInfo.processInfo.operatingSystemVersionString,
            architecture: arch,
            interactiveDesktop: trusted && interactive,
            sessionStatus: status,
            sessionReason: reason,
            displaySummary: displaySummary,
            dpi: 72,
            runtimeVersion: "AppKit/AXUIElement macOS \(ProcessInfo.processInfo.operatingSystemVersion.majorVersion).\(ProcessInfo.processInfo.operatingSystemVersion.minorVersion)",
            backend: "axuielement"
        )
    }

    func buildInitializeResult() -> InitializeResultDto {
        let env = probeEnvironment()
        let screenOk = CGPreflightScreenCaptureAccess()
        return InitializeResultDto(
            protocolVersion: "1.0.0",
            helperName: "dp-crawler-macos-helper",
            helperVersion: "0.1.0",
            capabilities: HelperCapabilitiesDto(
                discovery: true,
                invoke: true,
                setValue: true,
                toggle: true,
                select: true,
                expand: true,
                collapse: true,
                focus: true,
                keyboard: false,
                pointer: false,
                scrolling: true,
                screenshots: env.interactiveDesktop && screenOk,
                accessibilityEvents: true,
                stateRestore: false
            ),
            environment: env
        )
    }

    func attachTarget(
        entryPoint: String,
        processIdentity: String?,
        startCommand: String?,
        bundleId: String?,
        includeMenuBar: Bool
    ) -> AttachResultDto {
        guard AXIsProcessTrusted() else {
            return AttachResultDto(
                attached: false,
                processId: 0,
                executablePath: "",
                windowTitle: "",
                bundleId: nil,
                reason: "BLOCKED_ENVIRONMENT: Accessibility permission not granted"
            )
        }

        self.includeMenuBar = includeMenuBar
        let launchSource = (startCommand?.isEmpty == false) ? startCommand! : entryPoint

        if let existing = findRunningApp(entryPoint: entryPoint, processIdentity: processIdentity, bundleId: bundleId) {
            return waitForWindowAndFinalize(app: existing)
        }

        if let binaryPath = resolveExecutablePath(from: launchSource) {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: binaryPath)
            proc.standardInput = FileHandle.nullDevice
            proc.standardOutput = FileHandle.nullDevice
            proc.standardError = FileHandle.nullDevice
            do {
                try proc.run()
                self.launchedProcess = proc
            } catch {
                return AttachResultDto(
                    attached: false,
                    processId: 0,
                    executablePath: binaryPath,
                    windowTitle: "",
                    bundleId: nil,
                    reason: "Failed to launch target executable at \(binaryPath): \(error.localizedDescription)"
                )
            }

            let pid = proc.processIdentifier
            let deadline = Date().addingTimeInterval(4.0)
            while Date() < deadline {
                if let running = NSRunningApplication(processIdentifier: pid) {
                    return waitForWindowAndFinalize(app: running)
                }
                usleep(100_000)
            }

            return AttachResultDto(
                attached: false,
                processId: Int(pid),
                executablePath: binaryPath,
                windowTitle: "",
                bundleId: nil,
                reason: "Target process exited before exposing an accessibility window"
            )
        }

        return AttachResultDto(
            attached: false,
            processId: 0,
            executablePath: "",
            windowTitle: "",
            bundleId: nil,
            reason: "Unable to find running target or executable at \(launchSource)"
        )
    }

    private func findRunningApp(entryPoint: String, processIdentity: String?, bundleId: String?) -> NSRunningApplication? {
        if let pidVal = Int32(entryPoint), pidVal > 0, let direct = NSRunningApplication(processIdentifier: pidVal) {
            return direct
        }
        let apps = NSWorkspace.shared.runningApplications
        for app in apps {
            if let bid = bundleId, !bid.isEmpty, app.bundleIdentifier?.lowercased() == bid.lowercased() {
                return app
            }
            if let id = processIdentity, !id.isEmpty {
                let execPath = app.executableURL?.path ?? ""
                let execName = app.executableURL?.lastPathComponent ?? ""
                if execPath.lowercased() == id.lowercased()
                    || execName.lowercased() == id.lowercased()
                    || app.bundleIdentifier?.lowercased() == id.lowercased() {
                    return app
                }
            }
        }
        return nil
    }

    private func resolveExecutablePath(from spec: String) -> String? {
        let fm = FileManager.default
        if spec.hasSuffix(".app"), let bundle = Bundle(path: spec), let exec = bundle.executablePath, fm.isExecutableFile(atPath: exec) {
            return exec
        }
        if fm.isExecutableFile(atPath: spec) {
            return spec
        }
        return nil
    }

    private func waitForWindowAndFinalize(app: NSRunningApplication) -> AttachResultDto {
        let pid = app.processIdentifier
        let appEl = AXUIElementCreateApplication(pid)
        let deadline = Date().addingTimeInterval(4.0)
        while Date() < deadline {
            if app.isTerminated {
                return AttachResultDto(
                    attached: false,
                    processId: Int(pid),
                    executablePath: app.executableURL?.path ?? "",
                    windowTitle: "",
                    bundleId: app.bundleIdentifier,
                    reason: "Target process terminated before exposing an accessibility window"
                )
            }
            let windows = getAXElements(appEl, attribute: kAXWindowsAttribute)
            if !windows.isEmpty {
                break
            }
            usleep(100_000)
        }
        return finalizeAttach(app: app)
    }

    private func finalizeAttach(app: NSRunningApplication) -> AttachResultDto {
        self.targetPid = app.processIdentifier
        app.activate(options: [])
        usleep(200_000)
        let appEl = AXUIElementCreateApplication(targetPid)
        let windows = getAXElements(appEl, attribute: kAXWindowsAttribute)
        let title = windows.first.flatMap { getAXString($0, attribute: kAXTitleAttribute) }
            ?? app.localizedName
            ?? "macOS Window"

        return AttachResultDto(
            attached: true,
            processId: Int(targetPid),
            executablePath: app.executableURL?.path ?? "",
            windowTitle: title,
            bundleId: app.bundleIdentifier,
            reason: nil
        )
    }

    func discover() -> DiscoverResultDto {
        refMap.removeAll(keepingCapacity: true)
        refCounter = 0

        guard targetPid > 0 else {
            return DiscoverResultDto(location: "detached", stateHash: "ax_detached", nodes: [], scrollLimitReached: false)
        }

        let appEl = AXUIElementCreateApplication(targetPid)
        let windows = getAXElements(appEl, attribute: kAXWindowsAttribute)
        var roots: [AXUIElement] = windows

        if includeMenuBar, let menuBar = getAXElement(appEl, attribute: kAXMenuBarAttribute) {
            let menuItems = getAXElements(menuBar, attribute: kAXChildrenAttribute)
            // Skip Apple system menu (index 0) to stay strictly scoped to target application menus
            if menuItems.count > 1 {
                roots.append(contentsOf: menuItems.dropFirst())
            }
        }

        let primaryTitle = windows.first.flatMap { getAXString($0, attribute: kAXTitleAttribute) } ?? "macOS Window"
        var discovered: [NodeDto] = []
        var textSnapshots: [String] = []
        var nodeBudget = 350

        for root in roots {
            let role = getAXString(root, attribute: kAXRoleAttribute) ?? "AXGroup"
            let ctxTitle = getAXString(root, attribute: kAXTitleAttribute) ?? primaryTitle
            if role == kAXMenuBarItemRole {
                collectNodes(element: root, context: "\(primaryTitle)#MenuBar", depth: 0, maxDepth: 10, budget: &nodeBudget, into: &discovered, texts: &textSnapshots)
            } else {
                collectNodes(element: root, context: ctxTitle, depth: 0, maxDepth: 16, budget: &nodeBudget, into: &discovered, texts: &textSnapshots)
            }
        }

        let sigString = discovered.map { "\($0.key)|\($0.value ?? "")|\($0.enabled)|\($0.visible)" }.joined(separator: "\n")
        let textSig = textSnapshots.joined(separator: "\n")
        let hash = sha256Prefix("\(primaryTitle)|\(sigString)|\(textSig)")
        return DiscoverResultDto(
            location: primaryTitle,
            stateHash: hash,
            nodes: discovered,
            scrollLimitReached: nodeBudget <= 0
        )
    }

    private func collectNodes(
        element: AXUIElement,
        context: String,
        depth: Int,
        maxDepth: Int,
        budget: inout Int,
        into out: inout [NodeDto],
        texts: inout [String]
    ) {
        if depth > maxDepth || budget <= 0 {
            return
        }

        let axRole = getAXString(element, attribute: kAXRoleAttribute) ?? "AXUnknown"
        let axSubrole = getAXString(element, attribute: kAXSubroleAttribute)
        let normalizedRole = mapAxRole(axRole)

        // Update context when entering a modal sheet or dialog
        var currentContext = context
        if axRole == kAXSheetRole || axSubrole == "AXDialog" {
            let sheetTitle = getAXString(element, attribute: kAXTitleAttribute) ?? "Sheet"
            currentContext = "\(context)#\(sheetTitle)"
        }

        // Open/Save file panels must never be driven past safety boundaries; surface a non-destructive Dialog/FilePicker hint node or tag cleanly
        let isFilePanel = axSubrole == "AXOpenPanel" || axSubrole == "AXSavePanel"
        let rawIdentifier = getAXString(element, attribute: kAXIdentifierAttribute)
        let rawTitle = getAXString(element, attribute: kAXTitleAttribute)
        let rawDesc = getAXString(element, attribute: kAXDescriptionAttribute)
        let rawValue = getAXValueString(element)
        let rawHelp = getAXString(element, attribute: kAXHelpAttribute)

        var label = rawTitle?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if label.isEmpty {
            label = rawDesc?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        }
        if label.isEmpty, axRole == kAXStaticTextRole || axRole == kAXTextFieldRole {
            label = rawValue?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        }
        if label.isEmpty {
            label = rawIdentifier ?? ""
        }

        if axRole == kAXStaticTextRole {
            let parts = [rawValue ?? "", rawTitle ?? "", rawDesc ?? ""].filter { !$0.isEmpty }
            if !parts.isEmpty {
                texts.append("\(rawIdentifier ?? "")=\(parts.joined(separator: "|"))")
            }
        }

        let enabled = getAXBool(element, attribute: kAXEnabledAttribute) ?? true
        let hidden = getAXBool(element, attribute: "AXHidden") ?? false
        let bounds = getAXBounds(element)
        let hasArea = (bounds?.width ?? 0) > 0 && (bounds?.height ?? 0) > 0
        let visible = !hidden && (hasArea || axRole == kAXMenuItemRole || axRole == kAXMenuBarItemRole)

        let supportedActions = computeSupportedActions(element: element, axRole: axRole)
        let isControl = isInteractiveRole(axRole: axRole) && !supportedActions.isEmpty

        if isControl && !isFilePanel {
            refCounter += 1
            let driverRef = "ax_ref_\(refCounter)"
            refMap[driverRef] = element
            budget -= 1

            let confidence: String
            if let id = rawIdentifier, !id.isEmpty {
                confidence = "HIGH"
            } else if !label.isEmpty {
                confidence = "MEDIUM"
            } else {
                confidence = "LOW"
            }

            let rawKey = sha256Prefix("\(normalizedRole)|\(label)|\(currentContext)|\(rawIdentifier ?? "")")
            out.append(
                NodeDto(
                    key: rawKey,
                    role: normalizedRole,
                    name: label,
                    context: currentContext,
                    automationId: rawIdentifier,
                    title: rawTitle,
                    tooltip: rawHelp,
                    value: rawValue,
                    bounds: bounds,
                    visible: visible,
                    enabled: enabled,
                    interactive: true,
                    supportedActions: supportedActions,
                    identityConfidence: confidence,
                    driverRef: driverRef,
                    children: []
                )
            )
        }

        let children = getAXElements(element, attribute: kAXChildrenAttribute)
        for child in children {
            collectNodes(element: child, context: currentContext, depth: depth + 1, maxDepth: maxDepth, budget: &budget, into: &out, texts: &texts)
            if budget <= 0 {
                break
            }
        }
    }

    func resolveNode(automationId: String?, role: String, name: String, context: String, driverRef: String?) -> NodeDto? {
        let snapshot = discover()
        if let aid = automationId, !aid.isEmpty {
            if let match = snapshot.nodes.first(where: { $0.automationId == aid && ($0.role == role || role.isEmpty) }) {
                return match
            }
        }
        return snapshot.nodes.first(where: {
            $0.role.lowercased() == role.lowercased()
                && $0.name.lowercased() == name.lowercased()
                && $0.context.lowercased() == context.lowercased()
        }) ?? snapshot.nodes.first(where: {
            $0.role.lowercased() == role.lowercased() && $0.name.lowercased() == name.lowercased()
        })
    }

    func executeAction(
        nodeKey: String,
        driverRef: String,
        role: String,
        name: String,
        automationId: String?,
        actionType: String,
        actionValue: String?
    ) -> ExecuteResultDto {
        guard AXIsProcessTrusted() else {
            return ExecuteResultDto(
                attempted: false,
                succeeded: false,
                obscured: false,
                unstable: false,
                dispatchMayHaveHappened: false,
                unsupportedReason: "BLOCKED_ENVIRONMENT: Accessibility permission lost",
                foregroundProcessMismatch: nil,
                signals: []
            )
        }

        guard targetPid > 0, let targetApp = NSRunningApplication(processIdentifier: targetPid), !targetApp.isTerminated else {
            return ExecuteResultDto(
                attempted: true,
                succeeded: false,
                obscured: false,
                unstable: true,
                dispatchMayHaveHappened: false,
                unsupportedReason: "Target macOS application terminated",
                foregroundProcessMismatch: nil,
                signals: [
                    SignalDto(kind: "process-crash", targetKey: nodeKey, detail: "Target macOS process no longer running", inClickedSubtree: false)
                ]
            )
        }

        if NSWorkspace.shared.frontmostApplication?.processIdentifier != targetPid {
            targetApp.activate(options: [])
            for _ in 0..<5 {
                if NSWorkspace.shared.frontmostApplication?.processIdentifier == targetPid {
                    break
                }
                usleep(40_000)
            }
            if NSWorkspace.shared.frontmostApplication?.processIdentifier != targetPid {
                return ExecuteResultDto(
                    attempted: false,
                    succeeded: false,
                    obscured: true,
                    unstable: false,
                    dispatchMayHaveHappened: false,
                    unsupportedReason: "Foreground window belongs to another process or system prompt",
                    foregroundProcessMismatch: true,
                    signals: []
                )
            }
        }

        var element = refMap[driverRef]
        if element == nil {
            if let resolved = resolveNode(automationId: automationId, role: role, name: name, context: "", driverRef: driverRef) {
                element = refMap[resolved.driverRef]
            }
        }

        guard let targetEl = element else {
            return ExecuteResultDto(
                attempted: false,
                succeeded: false,
                obscured: false,
                unstable: true,
                dispatchMayHaveHappened: false,
                unsupportedReason: "unstable-control",
                foregroundProcessMismatch: nil,
                signals: []
            )
        }

        let enabled = getAXBool(targetEl, attribute: kAXEnabledAttribute) ?? true
        if !enabled {
            return ExecuteResultDto(
                attempted: false,
                succeeded: false,
                obscured: false,
                unstable: true,
                dispatchMayHaveHappened: false,
                unsupportedReason: "Control is disabled",
                foregroundProcessMismatch: nil,
                signals: []
            )
        }

        let preSnap = discover()
        // Refresh reference from preSnap if needed
        let liveEl: AXUIElement
        if let fresh = resolveLiveMatch(automationId: automationId, role: role, name: name) {
            liveEl = fresh
        } else {
            liveEl = targetEl
        }

        var axErr: AXError = .failure
        switch actionType {
        case "invoke", "toggle", "expand", "collapse":
            axErr = AXUIElementPerformAction(liveEl, kAXPressAction as CFString)
            if axErr != .success {
                axErr = AXUIElementPerformAction(liveEl, kAXConfirmAction as CFString)
            }
        case "select":
            axErr = AXUIElementPerformAction(liveEl, kAXPressAction as CFString)
        case "setValue":
            let val = (actionValue ?? "Sample Input") as CFString
            _ = AXUIElementSetAttributeValue(liveEl, kAXFocusedAttribute as CFString, kCFBooleanTrue)
            axErr = AXUIElementSetAttributeValue(liveEl, kAXValueAttribute as CFString, val)
            if axErr == .success {
                _ = AXUIElementPerformAction(liveEl, kAXConfirmAction as CFString)
            }
        case "focus":
            axErr = AXUIElementSetAttributeValue(liveEl, kAXFocusedAttribute as CFString, kCFBooleanTrue)
        default:
            return ExecuteResultDto(
                attempted: false,
                succeeded: false,
                obscured: false,
                unstable: false,
                dispatchMayHaveHappened: false,
                unsupportedReason: "Unsupported AX action \(actionType)",
                foregroundProcessMismatch: nil,
                signals: []
            )
        }

        if axErr != .success {
            return ExecuteResultDto(
                attempted: true,
                succeeded: false,
                obscured: false,
                unstable: true,
                dispatchMayHaveHappened: false,
                unsupportedReason: "AX action failed with code \(axErr.rawValue)",
                foregroundProcessMismatch: nil,
                signals: []
            )
        }

        usleep(180_000)
        let postSnap = discover()
        var signals: [SignalDto] = []
        if postSnap.stateHash != preSnap.stateHash || postSnap.nodes.count != preSnap.nodes.count {
            signals.append(
                SignalDto(
                    kind: "accessibility-event",
                    targetKey: nodeKey,
                    detail: "AXUIElement state updated after \(actionType) on \(name.isEmpty ? role : name)",
                    inClickedSubtree: true
                )
            )
        } else if actionType == "focus" {
            signals.append(
                SignalDto(
                    kind: "state-change",
                    targetKey: nodeKey,
                    detail: "AX focus moved to \(name.isEmpty ? role : name)",
                    inClickedSubtree: true
                )
            )
        }

        return ExecuteResultDto(
            attempted: true,
            succeeded: true,
            obscured: false,
            unstable: false,
            dispatchMayHaveHappened: true,
            unsupportedReason: nil,
            foregroundProcessMismatch: nil,
            signals: signals
        )
    }

    func captureScreenshotBase64() -> String? {
        guard targetPid > 0, CGPreflightScreenCaptureAccess() else {
            return nil
        }
        guard let windowList = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] else {
            return nil
        }
        let targetWin = windowList.first { info in
            (info[kCGWindowOwnerPID as String] as? Int32) == targetPid
                && ((info[kCGWindowLayer as String] as? Int) ?? 1) == 0
        }
        guard let winId = targetWin?[kCGWindowNumber as String] as? CGWindowID else {
            return nil
        }

        let tmpUrl = FileManager.default.temporaryDirectory.appendingPathComponent("dpcrawl-ax-\(UUID().uuidString).png")
        defer { try? FileManager.default.removeItem(at: tmpUrl) }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/sbin/screencapture")
        proc.arguments = ["-x", "-o", "-l", String(winId), tmpUrl.path]
        proc.standardOutput = FileHandle.nullDevice
        proc.standardError = FileHandle.nullDevice
        do {
            try proc.run()
            proc.waitUntilExit()
            if proc.terminationStatus == 0, let data = try? Data(contentsOf: tmpUrl), !data.isEmpty {
                return data.base64EncodedString()
            }
        } catch {
            return nil
        }
        return nil
    }

    private func resolveLiveMatch(automationId: String?, role: String, name: String) -> AXUIElement? {
        let snapshot = discover()
        if let aid = automationId, !aid.isEmpty {
            if let hit = snapshot.nodes.first(where: { $0.automationId == aid }) {
                return refMap[hit.driverRef]
            }
        }
        if let hit = snapshot.nodes.first(where: {
            $0.role.lowercased() == role.lowercased() && $0.name.lowercased() == name.lowercased()
        }) {
            return refMap[hit.driverRef]
        }
        return nil
    }

    private func computeSupportedActions(element: AXUIElement, axRole: String) -> [String] {
        var actionsRef: CFArray?
        let err = AXUIElementCopyActionNames(element, &actionsRef)
        let axActions = (err == .success ? (actionsRef as? [String]) : nil) ?? []

        var mapped: [String] = []
        if axRole == kAXCheckBoxRole || axRole == kAXRadioButtonRole {
            if axActions.contains(kAXPressAction) {
                mapped.append("toggle")
            }
        } else if axRole == kAXPopUpButtonRole || axRole == kAXComboBoxRole {
            if axActions.contains(kAXPressAction) || axActions.contains(kAXShowMenuAction) {
                mapped.append("expand")
                mapped.append("invoke")
            }
        } else if axRole == kAXTextFieldRole || axRole == kAXTextAreaRole || axRole == "AXSecureTextField" {
            var settable: DarwinBoolean = false
            if AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable) == .success && settable.boolValue {
                mapped.append("setValue")
            }
        } else if axActions.contains(kAXPressAction) || axActions.contains(kAXConfirmAction) {
            mapped.append("invoke")
        }

        var focusSettable: DarwinBoolean = false
        if AXUIElementIsAttributeSettable(element, kAXFocusedAttribute as CFString, &focusSettable) == .success && focusSettable.boolValue {
            mapped.append("focus")
        }
        return mapped
    }

    private func isInteractiveRole(axRole: String) -> Bool {
        switch axRole {
        case kAXButtonRole,
             kAXCheckBoxRole,
             kAXRadioButtonRole,
             kAXTextFieldRole,
             kAXTextAreaRole,
             "AXSecureTextField",
             kAXPopUpButtonRole,
             kAXComboBoxRole,
             kAXMenuItemRole,
             kAXMenuBarItemRole,
             "AXLink",
             kAXSliderRole:
            return true
        default:
            return false
        }
    }

    private func mapAxRole(_ axRole: String) -> String {
        switch axRole {
        case kAXButtonRole: return "Button"
        case kAXCheckBoxRole: return "CheckBox"
        case kAXRadioButtonRole: return "RadioButton"
        case kAXTextFieldRole: return "TextField"
        case kAXTextAreaRole: return "TextArea"
        case "AXSecureTextField": return "SecureTextField"
        case kAXPopUpButtonRole, kAXComboBoxRole: return "ComboBox"
        case kAXMenuItemRole, kAXMenuBarItemRole: return "MenuItem"
        case kAXSheetRole, "AXDialog": return "Dialog"
        case kAXWindowRole: return "Window"
        case kAXStaticTextRole: return "StaticText"
        case kAXGroupRole, "AXWebArea": return "Group"
        default:
            return axRole.hasPrefix("AX") ? String(axRole.dropFirst(2)) : axRole
        }
    }

    private func getAXElement(_ element: AXUIElement, attribute: String) -> AXUIElement? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success, let v = value else {
            return nil
        }
        return (v as! AXUIElement)
    }

    private func getAXElements(_ element: AXUIElement, attribute: String) -> [AXUIElement] {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let arr = value as? [AXUIElement] else {
            return []
        }
        return arr
    }

    private func getAXString(_ element: AXUIElement, attribute: String) -> String? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success,
              let str = value as? String else {
            return nil
        }
        return str
    }

    private func getAXValueString(_ element: AXUIElement) -> String? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXValueAttribute as CFString, &value) == .success, let v = value else {
            return nil
        }
        if let str = v as? String { return str }
        if let num = v as? NSNumber { return num.stringValue }
        return nil
    }

    private func getAXBool(_ element: AXUIElement, attribute: String) -> Bool? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, attribute as CFString, &value) == .success, let v = value else {
            return nil
        }
        return (v as? NSNumber)?.boolValue
    }

    private func getAXBounds(_ element: AXUIElement) -> BoundsDto? {
        var posRef: CFTypeRef?
        var sizeRef: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, kAXPositionAttribute as CFString, &posRef) == .success,
              AXUIElementCopyAttributeValue(element, kAXSizeAttribute as CFString, &sizeRef) == .success,
              let posVal = posRef,
              let sizeVal = sizeRef else {
            return nil
        }
        var point = CGPoint.zero
        var size = CGSize.zero
        guard AXValueGetValue(posVal as! AXValue, .cgPoint, &point),
              AXValueGetValue(sizeVal as! AXValue, .cgSize, &size) else {
            return nil
        }
        return BoundsDto(x: Double(point.x), y: Double(point.y), width: Double(size.width), height: Double(size.height))
    }

    private func sha256Prefix(_ input: String) -> String {
        let digest = SHA256.hash(data: Data(input.utf8))
        return digest.prefix(8).map { String(format: "%02x", $0) }.joined()
    }
}
