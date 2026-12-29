import Foundation

/// Keeps each speaker's latest caption independently when transcripts overlap.
struct CaptionTracker {
    private struct Line {
        var text: String
        var start: Double
        var end: Double
        var lastStart: Double
    }
    private var user: Line?
    private var assistant: Line?

    mutating func append(role: String, delta: String, start: Double, end: Double) -> String? {
        guard role == "user" || role == "assistant",
              start.isFinite, end.isFinite, start >= 0, end >= start else { return nil }
        let previous = role == "user" ? user : assistant
        let other = role == "user" ? assistant : user
        if let previous, end < previous.end { return nil }
        // A new turn can start immediately after the other speaker, even when
        // less than the normal pause threshold separates the same-role lines.
        var line = Line(text: "", start: start, end: end, lastStart: start)
        if let previous, start - previous.end < 1_600 {
            let newTurn = other.map {
                role == "user" ? $0.start >= previous.end : previous.start < $0.end && start >= $0.end
            } ?? false
            if !newTurn {
                line.text = previous.text
                line.start = previous.start
            }
        }
        line.text = String((line.text + delta).suffix(400))
        if role == "user" { user = line } else { assistant = line }
        guard let user else { return assistant?.text }
        guard let assistant else { return user.text }
        // Show the interruption while fragments overlap. A later assistant
        // response can take over as soon as it starts after the user's turn.
        return assistant.lastStart >= user.end ? assistant.text : user.text
    }
}

/// Shared audio and hosted-session lifecycle. Product-specific actions and
/// display events are interpreted by the application that owns the session.
@MainActor
public final class VoiceConnection {
    public struct Configuration {
        public let origin: URL
        public let socketEndpoint: URL
        public let guestEndpoint: URL?
        public let durationSeconds: UInt64
        public init(origin: URL, socketEndpoint: URL, guestEndpoint: URL?, durationSeconds: UInt64) {
            self.origin = origin
            self.socketEndpoint = socketEndpoint
            self.guestEndpoint = guestEndpoint
            self.durationSeconds = durationSeconds
        }
    }

    public var onState: ((_ connecting: Bool, _ active: Bool) -> Void)?
    public var onEvent: (([String: Any]) -> Void)?
    public var onCaption: ((String) -> Void)?
    public var onLevel: ((Float) -> Void)?
    public var onActivity: ((_ inputActive: Bool, _ outputActive: Bool) -> Void)?
    public var onResponse: ((_ operation: String, _ status: Int) -> Void)?
    public var onError: ((String) -> Void)?
    public var onEnded: ((String?) -> Void)?
    public var onEndReason: ((String) -> Void)?
    public var onSessionWarning: (() -> Void)?
    public enum TimeNotice { case warning, offer, requesting, added, declined }
    public var onTimeNotice: ((TimeNotice) -> Void)?
    public enum ExtensionResult { case added, declined, timedOut, failed, interrupted }
    public var onExtensionResult: ((ExtensionResult) -> Void)?

    @MainActor private final class Call {
        let socket: VoiceSocket
        let media = VoiceMedia()
        var requested = false
        var started = false
        var captionEnabled: Bool
        var captionSent = false
        var captionPending = false
        var captions = CaptionTracker()
        var buffer = ""
        var activity = VoiceActivity()
        var updates = VoiceActivityUpdates()
        var audioPending = false
        var expiry: Task<Void, Never>?
        var warning: Task<Void, Never>?
        var canExtend = false
        var extensionPending = false
        var deadline: TimeInterval = 0
        init(socket: VoiceSocket, captions: Bool) {
            self.socket = socket
            self.captionEnabled = captions
        }
    }
    private struct Start {
        let installationID: String
        let voice: String
        var captions: Bool
        let newsMode: String?
        let diagnostics: Bool
        let briefing: [String: Any]?
        let continuation: [String: Any]?
        let storyLimit: Int?
    }
    private let configuration: Configuration
    private var call: Call?
    private var startup: Task<Void, Never>?
    private var cleanupPending = false
    private var queued: Start?
    public private(set) var active = false
    public private(set) var connecting = false

    public init(configuration: Configuration) { self.configuration = configuration }

    static func remainingSeconds(remainingMs: Double?, fallbackSeconds: UInt64) -> Double {
        let fallback = Double(fallbackSeconds) * 1000
        let remaining = remainingMs.map { $0.isFinite && $0 > 0 ? min($0, fallback) : fallback } ?? fallback
        return remaining / 1000
    }

    static func warningDelay(deadline: TimeInterval, now: TimeInterval) -> TimeInterval {
        max(0, deadline - now - 30)
    }

    static func extensionDeadline(response: VoiceSocket.Response, deadline: TimeInterval, now: TimeInterval) -> TimeInterval? {
        struct Reply: Decodable { let ok: Bool, extended: Bool, remainingMs: Int }
        guard now >= deadline - 30, now < deadline, response.status == 200,
              let reply = try? JSONDecoder().decode(Reply.self, from: Data(response.body.utf8)),
              reply.ok, reply.extended, (300_001...330_000).contains(reply.remainingMs) else { return nil }
        // A delayed reply cannot give the call extra time beyond the original five plus five.
        return min(deadline + 300, now + Double(reply.remainingMs) / 1000)
    }

    static func serverEndReason(_ value: String?) -> String {
        let provided = value ?? ""
        return ["idle", "session_limit", "provider", "transport", "server"].contains(provided) ? provided : "server"
    }

    public func start(installationID: String, voice: String, captions: Bool, newsMode: String? = nil, diagnostics: Bool = false, briefing: [String: Any]? = nil, continuation: [String: Any]? = nil, storyLimit: Int? = nil) {
        guard call == nil, queued == nil else { return }
        guard UUID(uuidString: installationID) != nil else {
            onError?("The voice installation could not be identified.")
            return
        }
        let next = Start(installationID: installationID.lowercased(), voice: voice, captions: captions,
                         newsMode: newsMode, diagnostics: diagnostics, briefing: briefing, continuation: continuation, storyLimit: storyLimit)
        if cleanupPending {
            queued = next
            connecting = true
            onState?(true, false)
        } else { begin(next) }
    }

    private func begin(_ next: Start) {
        connecting = true
        active = false
        onCaption?("")
        onState?(true, false)
        let socket = VoiceSocket(endpoint: configuration.socketEndpoint, origin: configuration.origin,
                                 installationID: next.installationID, sessionID: UUID().uuidString.lowercased())
        let current = Call(socket: socket, captions: next.captions)
        call = current
        current.media.onFailure = { [weak self, weak current] message in
            guard let self, let current, self.call === current else { return }
            self.finish(current, message: message, reason: "media")
        }
        current.media.onLevels = { [weak self, weak current] input, output in
            guard let self, let current, self.call === current else { return }
            guard current.started else { return }
            let state = current.activity.sample(input: input, output: output, now: ProcessInfo.processInfo.systemUptime)
            // A held speech flag must not hide the first syllables of a quick reply.
            self.onLevel?(max(input, output))
            guard current.updates.observe(state) else { return }
            self.onActivity?(state.inputActive, state.outputActive)
            self.sendAudio(call: current)
        }
        socket.onDisconnectReason = { [weak self, weak current] reason in
            guard let self, let current, self.call === current else { return }
            self.finish(current, message: VoiceSocketError.connection.localizedDescription, reason: reason)
        }
        socket.onChunk = { [weak self, weak current] chunk in
            guard let self, let current, self.call === current else { return }
            self.consume(chunk, call: current)
        }
        startup = Task { [weak self, weak current] in
            guard let self, let current else { return }
            do {
                if let guestEndpoint = self.configuration.guestEndpoint {
                    var guest = URLRequest(url: guestEndpoint)
                    guest.httpMethod = "POST"
                    guest.setValue(self.configuration.origin.absoluteString, forHTTPHeaderField: "Origin")
                    guest.cachePolicy = .reloadIgnoringLocalCacheData
                    guest.timeoutInterval = 20
                    let (_, response) = try await URLSession.shared.data(for: guest)
                    guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                        throw VoiceSocketError.response("Public voice is temporarily unavailable. Please try again.")
                    }
                }
                try Task.checkCancellation()
                guard self.call === current else { return }
                current.socket.open()
                let readiness = try await current.socket.request("GET")
                try self.check(readiness)
                guard let data = readiness.body.data(using: .utf8),
                      let config = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                      config["ready"] as? Bool == true else {
                    throw VoiceSocketError.response("Voice is temporarily unavailable. Please try again.")
                }
                let remaining = (config["remainingMs"] as? NSNumber)?.doubleValue
                let receivedAt = ProcessInfo.processInfo.systemUptime
                let deadline = receivedAt + Self.remainingSeconds(remainingMs: remaining, fallbackSeconds: self.configuration.durationSeconds)
                current.canExtend = config["canExtend"] as? Bool == true && self.configuration.durationSeconds == 300
                    && next.newsMode == "single_card"
                    && next.briefing?["mode"] as? String != "interview"
                try Task.checkCancellation()
                let offer = try await current.media.makeOffer()
                try Task.checkCancellation()
                guard self.call === current else { return }
                current.requested = true
                let answer = try await current.socket.request("POST", body: offer, voice: next.voice, captions: next.captions,
                                                              newsMode: next.newsMode, diagnostics: next.diagnostics, briefing: next.briefing,
                                                              continuation: next.continuation, storyLimit: next.storyLimit)
                if (400...499).contains(answer.status) { current.requested = false }
                try self.check(answer)
                try Task.checkCancellation()
                guard self.call === current else { return }
                current.started = true
                current.captionSent = next.captions
                let events = try await current.socket.request("EVENTS")
                try self.check(events)
                try await current.media.accept(answer: answer.body)
                try Task.checkCancellation()
                guard self.call === current else { return }
                self.connecting = false
                self.active = true
                self.onState?(false, true)
                self.armLimit(current, deadline: deadline)
                if current.captionEnabled != current.captionSent { self.sendCaptions(call: current) }
            } catch is CancellationError {
                // The stop path owns cleanup.
            } catch {
                guard self.call === current else { return }
                self.finish(current, message: error.localizedDescription, reason: "startup")
            }
        }
    }

    public func stop(reason: String = "user") {
        if queued != nil {
            queued = nil
            connecting = false
            onState?(false, false)
            onEndReason?(reason)
            onEnded?(nil)
            return
        }
        if let current = call { finish(current, message: nil, reason: reason) }
    }

    private func armLimit(_ current: Call, deadline: TimeInterval) {
        current.deadline = deadline
        current.expiry?.cancel()
        current.warning?.cancel()
        current.warning = Task { [weak self, weak current] in
            let delay = Self.warningDelay(deadline: deadline, now: ProcessInfo.processInfo.systemUptime)
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled, let self, let current, self.call === current,
                  ProcessInfo.processInfo.systemUptime < deadline else { return }
            self.onSessionWarning?()
            self.onTimeNotice?(current.canExtend ? .offer : .warning)
        }
        current.expiry = Task { [weak self, weak current] in
            let delay = max(0, deadline - ProcessInfo.processInfo.systemUptime)
            try? await Task.sleep(nanoseconds: UInt64(delay * 1_000_000_000))
            guard !Task.isCancelled, let self, let current, self.call === current else { return }
            self.finish(current, message: "This session has ended. Tap the waveform to begin again.", reason: "local_limit")
        }
    }

    #if DEBUG
    // Exercise the real timers and stop path with an in-memory socket and no microphone.
    func attachTestCall(socket: VoiceSocket, remaining: TimeInterval) {
        let current = Call(socket: socket, captions: false)
        current.started = true
        current.requested = true
        current.canExtend = true
        call = current
        active = true
        socket.onChunk = { [weak self, weak current] chunk in
            guard let self, let current, self.call === current else { return }
            self.consume(chunk, call: current)
        }
        armLimit(current, deadline: ProcessInfo.processInfo.systemUptime + remaining)
    }
    #endif

    public func extendSession() {
        let now = ProcessInfo.processInfo.systemUptime
        guard let current = call, active, current.canExtend,
              now >= current.deadline - 30, now < current.deadline else { return }
        current.canExtend = false
        current.extensionPending = true
        onTimeNotice?(.requesting)
        Task { [weak self, weak current] in
            guard let self, let current, self.call === current, self.active else { return }
            let response: VoiceSocket.Response
            do {
                response = try await current.socket.request("EXTEND")
            } catch {
                guard self.call === current, self.active else { return }
                current.extensionPending = false
                if case VoiceSocketError.timeout = error { self.onExtensionResult?(.timedOut) }
                else { self.onExtensionResult?(.failed) }
                self.onTimeNotice?(.declined)
                return
            }
            guard self.call === current, self.active else { return }
            current.extensionPending = false
            guard let deadline = Self.extensionDeadline(response: response, deadline: current.deadline,
                                                                      now: ProcessInfo.processInfo.systemUptime) else {
                self.onExtensionResult?(.declined)
                self.onTimeNotice?(.declined)
                return
            }
            self.armLimit(current, deadline: deadline)
            self.onExtensionResult?(.added)
            self.onTimeNotice?(.added)
        }
    }

    public func setCaptions(_ enabled: Bool) {
        onCaption?("")
        if queued != nil { queued?.captions = enabled }
        guard let current = call else { return }
        current.captionEnabled = enabled
        current.captions = CaptionTracker()
        if current.started { sendCaptions(call: current) }
    }

    /// Sends one approved operation through the current session.
    public func send(_ operation: String, object: [String: Any]) async throws {
        guard let current = call, current.started else { throw VoiceSocketError.connection }
        try await send(operation, object: object, call: current)
    }

    private func send(_ operation: String, object: [String: Any], call: Call) async throws {
        let data = try JSONSerialization.data(withJSONObject: object)
        guard data.count <= 24_576, let body = String(data: data, encoding: .utf8) else {
            throw VoiceSocketError.response("The requested action is too large.")
        }
        var response = try await call.socket.request(operation, body: body)
        // Only audio observations are safe to repeat. Never replay an action.
        if operation == "SCREEN", object["type"] as? String == "audio", response.status >= 500 {
            try await Task.sleep(nanoseconds: 150_000_000)
            guard self.call === call else { throw VoiceSocketError.connection }
            response = try await call.socket.request(operation, body: body)
        }
        if self.call === call { onResponse?(operation, response.status) }
        try check(response)
    }

    private func check(_ response: VoiceSocket.Response) throws {
        guard (200...299).contains(response.status) else {
            let data = response.body.data(using: .utf8)
            let object = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let message = (object?["error"] as? String).map { String($0.prefix(300)) }
            throw VoiceSocketError.response(message ?? "The voice service is temporarily unavailable.")
        }
    }

    private func sendAudio(call: Call) {
        guard !call.audioPending else { return }
        call.audioPending = true
        Task { [weak self, weak call] in
            guard let self, let call else { return }
            while self.call === call, let state = call.updates.next {
                let payload: [String: Any] = ["type": "audio", "inputActive": state.inputActive,
                                              "outputActive": state.outputActive]
                do {
                    try await self.send("SCREEN", object: payload, call: call)
                    call.updates.acknowledge()
                } catch {
                    // Keep the observation pending for the next transition.
                    // A disconnected socket already ends the call.
                    break
                }
            }
            call.audioPending = false
        }
    }

    private func sendCaptions(call: Call) {
        guard !call.captionPending else { return }
        call.captionPending = true
        Task { [weak self, weak call] in
            guard let self, let call else { return }
            while self.call === call, call.captionSent != call.captionEnabled {
                let enabled = call.captionEnabled
                do { try await self.send("SCREEN", object: ["type": "captions", "enabled": enabled], call: call) }
                catch {
                    if self.call === call, call.captionEnabled { self.onError?("Captions are temporarily unavailable.") }
                    break
                }
                call.captionSent = enabled
            }
            call.captionPending = false
        }
    }

    private func consume(_ chunk: String, call: Call) {
        call.buffer += chunk.replacingOccurrences(of: "\r\n", with: "\n")
        guard call.buffer.utf8.count <= 524_288 else {
            finish(call, message: VoiceSocketError.connection.localizedDescription)
            return
        }
        while let boundary = call.buffer.range(of: "\n\n") {
            let frame = String(call.buffer[..<boundary.lowerBound])
            call.buffer.removeSubrange(..<boundary.upperBound)
            let json = frame.split(separator: "\n").filter { $0.hasPrefix("data:") }
                .map { $0.dropFirst(5).trimmingCharacters(in: .whitespaces) }.joined(separator: "\n")
            guard let data = json.data(using: .utf8),
                  let event = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let type = event["type"] as? String else { continue }
            if type == "caption" {
                onEvent?(event)
                guard call.captionEnabled, let fragment = event["fragment"] as? [String: Any],
                      let delta = fragment["delta"] as? String,
                      let role = fragment["role"] as? String,
                      let start = fragment["start_ms"] as? Double, let end = fragment["end_ms"] as? Double else { continue }
                if let caption = call.captions.append(role: role, delta: delta, start: start, end: end) {
                    onCaption?(caption)
                }
            } else if type == "ended" {
                let message = event["message"] as? String
                let reason = Self.serverEndReason(event["reason"] as? String)
                finish(call, message: message, reason: reason)
                return
            } else { onEvent?(event) }
        }
    }

    private func finish(_ current: Call, message: String?, reason: String = "transport") {
        guard call === current else { return }
        if current.extensionPending {
            current.extensionPending = false
            onExtensionResult?(.interrupted)
        }
        call = nil
        current.socket.prepareForHangup()
        startup?.cancel()
        current.expiry?.cancel()
        current.warning?.cancel()
        current.media.stop()
        connecting = false
        active = false
        // Mark cleanup before callbacks can synchronously request a restart.
        cleanupPending = current.requested
        onLevel?(0)
        onCaption?("")
        onState?(false, false)
        onEndReason?(reason)
        onEnded?(message)
        guard current.requested else {
            current.socket.close()
            return
        }
        Task { [weak self] in
            let result = try? await current.socket.request("DELETE")
            current.socket.close()
            guard let self else { return }
            self.cleanupPending = false
            if result.map({ !(200...299).contains($0.status) }) ?? true, self.queued == nil, message == nil {
                self.onError?("Your microphone is off. We couldn’t confirm that the voice session ended on the server.")
            }
            if let queued = self.queued {
                self.queued = nil
                self.begin(queued)
            }
        }
    }
}
