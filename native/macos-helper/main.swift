import Foundation

private let maxFrameBytes = 1024 * 1024

struct RestoreStateDto: Encodable {
    let ok: Bool
    let reason: String
}

struct RpcResponse<T: Encodable>: Encodable {
    let jsonrpc = "2.0"
    let id: AnyCodableId?
    let result: T
}

struct RpcErrorPayload: Encodable {
    let code: Int
    let message: String
}

struct RpcErrorResponse: Encodable {
    let jsonrpc = "2.0"
    let id: AnyCodableId?
    let error: RpcErrorPayload
}

enum AnyCodableId: Encodable {
    case int(Int)
    case string(String)
    case null

    init?(any: Any?) {
        guard let v = any else { return nil }
        if v is NSNull { self = .null }
        else if let i = v as? Int { self = .int(i) }
        else if let s = v as? String { self = .string(s) }
        else { return nil }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .int(let i): try container.encode(i)
        case .string(let s): try container.encode(s)
        case .null: try container.encodeNil()
        }
    }
}

func writeJson<T: Encodable>(_ payload: T) {
    let encoder = JSONEncoder()
    guard let data = try? encoder.encode(payload) else { return }
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data("\n".utf8))
}

func writeError(_ id: AnyCodableId?, code: Int, message: String) {
    writeJson(RpcErrorResponse(id: id ?? .null, error: RpcErrorPayload(code: code, message: message)))
}

let engine = AxEngine()

while let line = readLine(strippingNewline: true) {
    if line.utf8.count > maxFrameBytes {
        writeError(nil, code: -32600, message: "Frame exceeds 1 MiB limit")
        continue
    }

    guard let data = line.data(using: .utf8),
          let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
        writeError(nil, code: -32700, message: "Parse error")
        continue
    }

    let id = AnyCodableId(any: root["id"])
    guard let method = root["method"] as? String else {
        writeError(id, code: -32600, message: "Missing method")
        continue
    }
    let params = root["params"] as? [String: Any] ?? [:]

    if method == "$/cancelRequest" {
        continue
    }

    switch method {
    case "initialize":
        writeJson(RpcResponse(id: id, result: engine.buildInitializeResult()))
    case "ping":
        writeJson(RpcResponse(id: id, result: ["ok": true]))
    case "attachTarget":
        let entryPoint = params["entryPoint"] as? String ?? ""
        let processIdentity = params["processIdentity"] as? String
        let startCommand = params["startCommand"] as? String
        let bundleId = params["bundleId"] as? String
        let includeMenuBar = params["includeMenuBar"] as? Bool ?? false
        let res = engine.attachTarget(
            entryPoint: entryPoint,
            processIdentity: processIdentity,
            startCommand: startCommand,
            bundleId: bundleId,
            includeMenuBar: includeMenuBar
        )
        writeJson(RpcResponse(id: id, result: res))
    case "discover":
        writeJson(RpcResponse(id: id, result: engine.discover()))
    case "resolveNode":
        let automationId = params["automationId"] as? String
        let role = params["role"] as? String ?? ""
        let name = params["name"] as? String ?? ""
        let context = params["context"] as? String ?? ""
        let driverRef = params["driverRef"] as? String
        let node = engine.resolveNode(
            automationId: automationId,
            role: role,
            name: name,
            context: context,
            driverRef: driverRef
        )
        if let node = node {
            writeJson(RpcResponse(id: id, result: node))
        } else {
            let nilVal: String? = nil
            writeJson(RpcResponse(id: id, result: nilVal))
        }
    case "executeAction":
        let nodeKey = params["nodeKey"] as? String ?? ""
        let driverRef = params["driverRef"] as? String ?? ""
        let role = params["role"] as? String ?? ""
        let name = params["name"] as? String ?? ""
        let automationId = params["automationId"] as? String
        let actionObj = params["action"] as? [String: Any] ?? [:]
        let actionType = actionObj["type"] as? String ?? "invoke"
        let actionValue = actionObj["value"] as? String
        let res = engine.executeAction(
            nodeKey: nodeKey,
            driverRef: driverRef,
            role: role,
            name: name,
            automationId: automationId,
            actionType: actionType,
            actionValue: actionValue
        )
        writeJson(RpcResponse(id: id, result: res))
    case "captureScreenshot":
        if let b64 = engine.captureScreenshotBase64() {
            writeJson(RpcResponse(id: id, result: ["pngBase64": b64]))
        } else {
            let nilVal: String? = nil
            writeJson(RpcResponse(id: id, result: nilVal))
        }
    case "restoreState":
        writeJson(RpcResponse(id: id, result: RestoreStateDto(ok: false, reason: "macOS AX adapter does not auto-reset external app state")))
    case "shutdown":
        engine.cleanup()
        writeJson(RpcResponse(id: id, result: ["ok": true]))
        exit(0)
    default:
        writeError(id, code: -32601, message: "Unknown method \(method)")
    }
}

engine.cleanup()
