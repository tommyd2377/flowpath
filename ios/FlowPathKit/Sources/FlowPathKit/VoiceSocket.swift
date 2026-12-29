import Foundation

@MainActor
protocol VoiceWebSocket: AnyObject {
    func resume()
    func receive() async throws -> URLSessionWebSocketTask.Message
    func send(_ message: URLSessionWebSocketTask.Message) async throws
    func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?)
}

extension URLSessionWebSocketTask: VoiceWebSocket {}

@MainActor
public final class VoiceSocket {
    public struct Response {
        public let status: Int
        public let body: String
    }

    private var socket: (any VoiceWebSocket)?
    private let endpoint: URL
    private let origin: URL
    private let installationID: String
    private let sessionID: String
    private var receiver: Task<Void, Never>?
    private var pending: [String: CheckedContinuation<Response, Error>] = [:]
    private var timeouts: [String: Task<Void, Never>] = [:]
    private var streamID: String?
    private var ending = false
    private var closed = false
    public var onChunk: ((String) -> Void)?
    public var onDisconnect: (() -> Void)?
    public var onDisconnectReason: ((String) -> Void)?

    public init(endpoint: URL, origin: URL, installationID: String, sessionID: String) {
        self.endpoint = endpoint
        self.origin = origin
        self.installationID = installationID
        self.sessionID = sessionID
    }

    public func open() {
        guard !closed, socket == nil else { return }
        var request = URLRequest(url: endpoint)
        request.setValue(origin.absoluteString, forHTTPHeaderField: "Origin")
        if let cookies = HTTPCookieStorage.shared.cookies(for: origin), !cookies.isEmpty {
            for (name, value) in HTTPCookie.requestHeaderFields(with: cookies) {
                request.setValue(value, forHTTPHeaderField: name)
            }
        }
        open(URLSession.shared.webSocketTask(with: request))
    }

    func open(_ socket: any VoiceWebSocket) {
        guard !closed, self.socket == nil else { return }
        self.socket = socket
        socket.resume()
        receiver = Task { [weak self] in
            while let self, !self.closed, !Task.isCancelled {
                do {
                    let message = try await socket.receive()
                    guard case .string(let text) = message, text.utf8.count <= 2_000_000,
                          let bytes = text.data(using: .utf8),
                          let frame = try JSONSerialization.jsonObject(with: bytes) as? [String: Any],
                          let id = frame["id"] as? String else {
                        self.finish(disconnected: true)
                        return
                    }
                    if let chunk = frame["chunk"] as? String, id == self.streamID {
                        self.onChunk?(chunk)
                    } else if frame["end"] as? Bool == true, id == self.streamID {
                        // EVENTS can finish before the separate DELETE reply arrives.
                        self.streamID = nil
                        if self.ending { continue }
                        self.finish(disconnected: true)
                        return
                    } else if let status = frame["status"] as? Int, (200...599).contains(status),
                              let continuation = self.pending.removeValue(forKey: id) {
                        self.timeouts.removeValue(forKey: id)?.cancel()
                        if frame["stream"] as? Bool == true { self.streamID = id }
                        continuation.resume(returning: Response(status: status, body: frame["body"] as? String ?? ""))
                    } else if self.pending[id] != nil || id == self.streamID {
                        self.finish(disconnected: true)
                        return
                    }
                } catch {
                    self.finish(disconnected: true)
                    return
                }
            }
        }
    }

    public func request(_ operation: String, body: String? = nil, voice: String? = nil, captions: Bool? = nil,
                        newsMode: String? = nil, diagnostics: Bool = false, briefing: [String: Any]? = nil,
                        continuation: [String: Any]? = nil, storyLimit: Int? = nil) async throws -> Response {
        guard !closed, !ending || operation == "DELETE" else { throw VoiceSocketError.connection }
        guard ["GET", "POST", "DELETE", "STORY", "ACTION", "SCREEN", "EVENTS", "EXTEND"].contains(operation),
              body.map({ $0.utf16.count <= 32_768 }) ?? true else { throw VoiceSocketError.connection }
        let id = UUID().uuidString.lowercased()
        var frame: [String: Any] = [
            "id": id, "operation": operation,
            "sessionId": sessionID, "installationId": installationID
        ]
        if let body { frame["body"] = body }
        if let voice { frame["voice"] = voice }
        if let captions { frame["captions"] = captions }
        if operation == "POST", let newsMode {
            frame["newsMode"] = newsMode
            if let storyLimit { frame["storyLimit"] = storyLimit }
            if diagnostics { frame["diagnostics"] = true }
            if let briefing { frame["briefing"] = briefing }
            if let continuation { frame["continuation"] = continuation }
        }
        let bytes = try JSONSerialization.data(withJSONObject: frame)
        guard bytes.count <= 65_536, let text = String(data: bytes, encoding: .utf8) else {
            throw VoiceSocketError.connection
        }
        return try await withCheckedThrowingContinuation { continuation in
            pending[id] = continuation
            timeouts[id] = Task { [weak self] in
                try? await Task.sleep(nanoseconds: operation == "EXTEND" ? 5_000_000_000 : 25_000_000_000)
                guard !Task.isCancelled, let self,
                      let waiting = self.pending.removeValue(forKey: id) else { return }
                self.timeouts.removeValue(forKey: id)
                waiting.resume(throwing: operation == "EXTEND" ? VoiceSocketError.timeout : VoiceSocketError.connection)
                if operation != "EXTEND" { self.finish(disconnected: true) }
            }
            Task { [weak self] in
                guard let self else { return }
                guard self.pending[id] != nil else { return }
                if operation == "EXTEND" && self.ending {
                    self.timeouts.removeValue(forKey: id)?.cancel()
                    self.pending.removeValue(forKey: id)?.resume(throwing: VoiceSocketError.connection)
                    return
                }
                do {
                    guard let socket = self.socket else { throw VoiceSocketError.connection }
                    try await socket.send(.string(text))
                }
                catch { self.finish(disconnected: true) }
            }
        }
    }

    func prepareForHangup() { ending = true }

    public func close() { finish(disconnected: false) }

    private func finish(disconnected: Bool) {
        guard !closed else { return }
        let closeReason = (socket as? URLSessionWebSocketTask)?.closeReason
            .flatMap { String(data: $0, encoding: .utf8) }
        closed = true
        receiver?.cancel()
        socket?.cancel(with: .normalClosure, reason: nil)
        for timer in timeouts.values { timer.cancel() }
        timeouts.removeAll()
        let waits = pending.values
        pending.removeAll()
        for wait in waits { wait.resume(throwing: VoiceSocketError.connection) }
        if disconnected {
            onDisconnectReason?(closeReason == "Session limit" ? "session_limit" : "transport")
            onDisconnect?()
        }
    }
}

public enum VoiceSocketError: LocalizedError {
    case connection
    case timeout
    case response(String)
    public var errorDescription: String? {
        switch self {
        case .connection: return "The voice connection ended. Tap the waveform to reconnect."
        case .timeout: return "The request timed out."
        case .response(let message): return message
        }
    }
}

