import Foundation
import Combine
import FlowPathKit

/// Playback starts the highlight. The subject of the conversation, rather than
/// a silence threshold, determines when it ends.
struct StoryNarration {
    private var focus: String?
    private var revision = -1
    private var playing = false
    private(set) var target: String?
    private(set) var highlightedID: String?

    mutating func cue(_ story: String?, revision: Int) {
        guard revision >= self.revision, story != focus || revision != self.revision else { return }
        focus = story
        self.revision = revision
        narration(story, revision: revision)
    }

    mutating func narration(_ story: String?, revision: Int) {
        guard revision == self.revision, story == nil || story == focus else { return }
        // A fresh request can discuss the same story in the same catalog.
        target = story
        if playing || highlightedID != nil { highlightedID = story }
    }

    mutating func activity(playback: Bool) {
        guard playback != playing else { return }
        playing = playback
        if playback { highlightedID = target }
    }

    mutating func dismiss() { target = nil; highlightedID = nil }

    mutating func restore(_ id: String, revision: Int) {
        cue(id, revision: revision)
        highlightedID = target
    }
}

/// Kept only in this process. The hosted session accepts at most eight messages
/// and 6,400 bytes, including when captions are hidden or diagnostics are off.
struct ConversationMemory {
    private(set) var history: [[String: String]] = []
    var focusedStoryID: String?

    mutating func append(role: String, delta: String) {
        guard role == "user" || role == "assistant", !delta.isEmpty else { return }
        let previous = history.last?["role"] == role ? history.removeLast()["text"] ?? "" : ""
        let text = String((previous + delta).unicodeScalars.suffix(800))
        history.append(["role": role, "text": text])
        while history.count > 8 || history.reduce(0, { $0 + ($1["text"]?.utf8.count ?? 0) }) > 6400 {
            history.removeFirst()
        }
    }

    var payload: [String: Any] {
        var value: [String: Any] = ["history": history]
        value["focusedStoryId"] = focusedStoryID
        return value
    }

    func continuation(resuming: Bool, display: [String: Any]) -> [String: Any] {
        var value = payload
        guard resuming else { return value }
        value["resume"] = true
        if let id = (display["headline"] as? [String: Any])?["id"] as? String,
           !followUpKey(display).isEmpty {
            var answer: [String: Any] = ["storyId": id]
            for key in ["insight", "research"] { answer[key] = display[key] as? [String: Any] }
            if let bytes = try? JSONSerialization.data(withJSONObject: answer), bytes.count <= 12_000 {
                value["answer"] = answer
            }
        }
        return value
    }

    func keepingAnswer(in display: [String: Any], previous: [String: Any]) -> [String: Any] {
        guard display["view"] as? String == "exploration",
              let id = (previous["headline"] as? [String: Any])?["id"] as? String,
              id == (display["headline"] as? [String: Any])?["id"] as? String,
              followUpKey(display).isEmpty else { return display }
        var result = display
        for key in ["insight", "research"] { result[key] = previous[key] }
        return result
    }
}

/// News-specific presentation and story selection on the shared voice engine.
@MainActor
final class NewsVoice: ObservableObject {
    let issues = IssueLog()
    @Published var active = false
    @Published var connecting = false
    @Published var error: String?
    @Published var caption = ""
    // Only the waveform needs to redraw for each meter reading.
    let levels = CurrentValueSubject<Float, Never>(0)
    @Published var busy = false
    @Published private(set) var searchProgress: String?
    @Published var draft: BriefingProfile?
    @Published private(set) var speechRevision = 0
    @Published private(set) var narration = StoryNarration()
    @Published private(set) var timeNotice: VoiceConnection.TimeNotice?
    @Published private(set) var endNotice: String?
    @Published private var paused: ConversationMemory?
    private var expiry: Task<Void, Never>?
    var canContinue: Bool { paused != nil }
    var onDisplay: (([String: Any]) -> Void)?
    var onEnded: (() -> Void)?

    private final class Run {
        var selectedStoryID: String?
        var desiredStoryID: String?
        var selectionPending = false
        var lastRevision = -1
        var displayedContext: String?
        var displayedCatalog: String?
        var inputActive = false
        var returningToBriefing = false
        var connected = false
        var endReason = "transport"
        var memory = ConversationMemory()
        var resuming = false
        var previousDisplay: [String: Any]?
        let interview: Bool
        init(storyID: String?, interview: Bool) { desiredStoryID = storyID; self.interview = interview }
    }

    private let connection: VoiceConnection
    private var run: Run?

    static func voiceOrigin(bundleID: String?, configured: String?) -> URL {
        let fallback = URL(string: "https://flowpathapp.com")!
        if bundleID == "me.thomasdevito.flowpathnews" {
            let production = "https://flowpath-news-voice-317729996674.us-east4.run.app"
            return configured == production ? URL(string: production)! : fallback
        }
        guard bundleID == "me.thomasdevito.flowpathnews.test",
              let configured, let parts = URLComponents(string: configured),
              parts.scheme == "https", let host = parts.host,
              host == host.lowercased(), host.hasSuffix(".run.app"),
              host.count > ".run.app".count,
              parts.user == nil, parts.password == nil, parts.port == nil,
              parts.path.isEmpty, parts.query == nil, parts.fragment == nil,
              let url = parts.url else { return fallback }
        return url
    }

    init() {
        let origin = Self.voiceOrigin(bundleID: Bundle.main.bundleIdentifier,
                                      configured: Bundle.main.object(forInfoDictionaryKey: "FlowPathNewsVoiceOrigin") as? String)
        var socket = URLComponents(url: origin, resolvingAgainstBaseURL: false)!
        socket.scheme = "wss"
        socket.path = "/api/session/connect"
        connection = VoiceConnection(configuration: .init(
            origin: origin,
            socketEndpoint: socket.url!,
            guestEndpoint: origin.appendingPathComponent("api/session/guest"),
            durationSeconds: 300
        ))
        connection.onState = { [weak self] connecting, active in
            guard let self else { return }
            let didConnect = active && !self.active
            self.connecting = connecting
            self.active = active
            if didConnect, let run = self.run {
                run.connected = true
                self.issues.record(run.resuming ? .resumed : .connected)
                Task { [weak self, weak run] in
                    guard let self, let run, self.run === run else { return }
                    if run.interview {
                        do { try await self.connection.send("ACTION", object: ["action": ["type": "start_interview"]]) }
                        catch { if self.run === run { self.error = error.localizedDescription } }
                    } else if run.desiredStoryID != nil {
                        await self.selectDesiredStory(run: run, opening: true)
                    } else if !run.resuming {
                        do {
                            try await self.connection.send("ACTION", object: ["action": ["type": "start_briefing"]])
                        } catch {
                            if self.run === run { self.error = error.localizedDescription }
                        }
                    }
                }
            }
        }
        connection.onCaption = { [weak self] in self?.caption = $0 }
        connection.onActivity = { [weak self] input, output in
            guard let self, let run = self.run else { return }
            let beganSpeaking = input && !run.inputActive
            if !run.interview { self.narration.activity(playback: output) }
            if beganSpeaking { self.speechRevision += 1 }
            run.inputActive = input
            self.issues.record(input ? (output ? .overlap : .userSpeaking) : (output ? .playing : .quiet))
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            if self.run?.interview != true { SessionDiagnostics.shared.record(.session, fields: [
                "event": "audio activity", "status": "microphone \(input), playback \(output)"
            ]) }
            #endif
        }
        connection.onResponse = { [weak self] operation, status in
            if status >= 400 && self?.run?.interview != true {
                self?.issues.record(.responseError)
                #if DEBUG || FLOWPATH_DIAGNOSTICS
                SessionDiagnostics.shared.record(.error, fields: ["action": operation, "status": String(status)])
                #endif
            }
        }
        connection.onLevel = { [weak self] in self?.levels.send($0) }
        connection.onError = { [weak self] in self?.issues.record(.voiceError); self?.error = $0 }
        connection.onSessionWarning = { [weak self] in self?.issues.record(.warning) }
        connection.onTimeNotice = { [weak self] notice in
            self?.timeNotice = notice
            if notice == .requesting { self?.recordExtension(.extraRequested) }
        }
        connection.onExtensionResult = { [weak self] result in
            switch result {
            case .added: self?.recordExtension(.extraAdded)
            case .declined: self?.recordExtension(.extraDeclined)
            case .timedOut: self?.recordExtension(.extraTimedOut)
            case .failed: self?.recordExtension(.extraFailed)
            case .interrupted: self?.recordExtension(.extraInterrupted)
            }
        }
        connection.onEndReason = { [weak self] in self?.run?.endReason = $0 }
        connection.onEnded = { [weak self] message in
            guard let self, let run = self.run else { return }
            self.timeNotice = nil
            self.issues.end(run.endReason)
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            if !run.interview {
                SessionDiagnostics.shared.record(.session, fields: ["event": "ended", "reason": run.endReason,
                    "status": run.endReason == "user" ? "normal" : "interrupted"])
                SessionDiagnostics.shared.preserveEndedSession()
            }
            #endif
            if !run.interview, run.endReason != "withdrawn", run.connected || run.resuming {
                if run.connected { run.memory.focusedStoryID = self.narration.highlightedID }
                self.pause(run.memory, reason: run.endReason)
            }
            self.run = nil
            self.narration = StoryNarration()
            self.searchProgress = nil
            self.busy = false
            self.error = self.endNotice == nil ? message : nil
            self.onEnded?()
        }
        connection.onEvent = { [weak self] event in self?.receive(event) }
    }

    func discardContinuation() {
        expiry?.cancel()
        expiry = nil
        paused = nil
        endNotice = nil
    }

    private func pause(_ memory: ConversationMemory, reason: String) {
        discardContinuation()
        switch reason {
        case "session_limit", "local_limit": endNotice = "Voice reached its time limit."
        case "idle": endNotice = "Voice paused after 45 seconds of inactivity."
        case "transport", "provider": endNotice = "The voice connection was interrupted."
        default: break
        }
        paused = memory
        expiry = Task { [weak self] in
            try? await Task.sleep(for: .seconds(300))
            guard !Task.isCancelled else { return }
            self?.discardContinuation()
        }
    }

    func start(installationID: String, voice: String, storyID: String?, captions: Bool,
               briefing: [String: Any]? = nil, display: [String: Any] = [:]) {
        guard !active, !connecting else { return }
        narration = StoryNarration()
        searchProgress = nil
        error = nil
        caption = ""
        busy = false
        let interview = briefing?["mode"] as? String == "interview"
        draft = nil
        let next = Run(storyID: storyID, interview: interview)
        if !interview, let paused {
            next.memory = paused
            next.resuming = true
            if storyID != nil { next.previousDisplay = display }
        }
        discardContinuation()
        run = next
        issues.begin(interview: interview, story: storyID != nil)
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        let diagnostics = !interview && SessionDiagnostics.shared.enabled
        SessionDiagnostics.shared.beginSession()
        if !interview { SessionDiagnostics.shared.record(.session, fields: ["event": "connecting", "storyId": storyID ?? "briefing"]) }
        #else
        let diagnostics = false
        #endif
        connection.start(installationID: installationID, voice: voice, captions: captions,
                         newsMode: "single_card", diagnostics: diagnostics, briefing: briefing,
                         continuation: interview ? nil : next.memory.continuation(resuming: next.resuming, display: display), storyLimit: 30)
    }

    private func recordExtension(_ event: IssueEvent) {
        guard let run, !run.interview else { return }
        issues.record(event)
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        SessionDiagnostics.shared.record(.session, fields: ["event": event.rawValue])
        #endif
    }

    func dismissNarration() {
        if narration.target != nil { narration.dismiss() }
    }

    #if DEBUG
    func prepareTestCall() -> VoiceConnection {
        run = Run(storyID: nil, interview: false)
        issues.begin(interview: false, story: false)
        return connection
    }

    func simulateTimeNotice(_ notice: VoiceConnection.TimeNotice?) { timeNotice = notice }

    func simulateNarration(_ id: String) {
        narration.cue(id, revision: 0)
        narration.activity(playback: true)
    }
    #endif

    func stop(reason: String = "user") {
        searchProgress = nil
        connection.stop(reason: reason)
        if reason == "withdrawn" { discardContinuation(); issues.clear() }
    }
    func dismissAddedTime() { if timeNotice == .added { timeNotice = nil } }
    func addFiveMinutes() { connection.extendSession() }
    func setCaptions(_ enabled: Bool) { connection.setCaptions(enabled) }

    func action(_ action: [String: Any]) {
        guard active, let run else { return }
        if ["select_story", "show_stories", "refresh_stories"].contains(action["type"] as? String ?? "") {
            searchProgress = nil
            dismissNarration()
        }
        if run.interview {
            guard action["type"] as? String == "finish_interview" else { return }
            error = nil
        }
        if action["type"] as? String == "select_story", let id = action["storyId"] as? String {
            issues.record(.tappedStory)
            run.returningToBriefing = false
            run.desiredStoryID = id
            Task { [weak self, weak run] in
                guard let self, let run else { return }
                await self.selectDesiredStory(run: run, opening: false)
            }
            return
        }
        Task { [weak self, weak run] in
            guard let self, let run, self.run === run else { return }
            do {
                let returning = action["type"] as? String == "show_stories"
                guard returning || !run.selectionPending else {
                    throw VoiceSocketError.response("Wait for the selected story to open.")
                }
                var body: [String: Any] = ["action": action]
                if returning {
                    self.issues.record(.tappedList)
                    run.returningToBriefing = true
                    run.desiredStoryID = nil
                } else if let id = run.selectedStoryID { body["headlineId"] = id }
                try await self.connection.send("ACTION", object: body)
            } catch {
                if self.run === run { run.returningToBriefing = false; self.error = error.localizedDescription }
            }
        }
    }

    private func selectDesiredStory(run: Run, opening: Bool) async {
        guard !run.selectionPending else { return }
        run.selectionPending = true
        var isOpening = opening
        var reopen = !opening && run.desiredStoryID == run.selectedStoryID
        defer { run.selectionPending = false }
        while self.run === run, let id = run.desiredStoryID, id != run.selectedStoryID || reopen {
            do {
                var body: [String: Any] = ["headlineId": id]
                if isOpening { body["opening"] = true }
                isOpening = false
                reopen = false
                try await connection.send("STORY", object: body)
                guard self.run === run else { return }
                run.selectedStoryID = id
            } catch {
                guard self.run === run else { return }
                if run.desiredStoryID != id { continue }
                self.error = error.localizedDescription
                return
            }
        }
    }

    // A new connection starts with its own revision numbers. Never publish
    // observations of a previous session while waiting for its first display.
    static func acceptsScreen(_ snapshot: [String: Any], context: String?, catalog: String?) -> Bool {
        if snapshot["type"] as? String != "observation" { return true }
        guard let context, let screen = snapshot["screen"] as? [String: Any],
              screen["contextKey"] as? String == context else { return false }
        return screen["view"] as? String != "stories" || catalog == nil || screen["storyCatalogId"] as? String == catalog
    }

    func screen(_ snapshot: [String: Any], openStoryNumber: Int?) {
        guard let run, active, !run.interview else { return }
        issues.observe(snapshot, openStoryNumber: openStoryNumber)
        Task { [weak self, weak run] in
            guard let self, let run, self.run === run,
                  Self.acceptsScreen(snapshot, context: run.displayedContext, catalog: run.displayedCatalog) else { return }
            do { try await self.connection.send("SCREEN", object: snapshot) }
            catch {
                guard self.run === run else { return }
                self.issues.record(.screenError)
                #if DEBUG || FLOWPATH_DIAGNOSTICS
                SessionDiagnostics.shared.record(.error, fields: [
                    "event": "screen report failed", "requestId": snapshot["requestId"] as? String ?? "observation"
                ])
                #endif
            }
        }
    }

    private func receive(_ event: [String: Any]) {
        guard let run, let type = event["type"] as? String else { return }
        if type == "caption", !run.interview, let fragment = event["fragment"] as? [String: Any],
           let role = fragment["role"] as? String, let delta = fragment["delta"] as? String {
            run.memory.append(role: role, delta: delta)
            issues.recordSpeech(role: role, delta: delta)
        }
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        let recorder = SessionDiagnostics.shared
        if recorder.enabled && !run.interview {
            if type == "diagnostic", let fields = event["fields"] as? [String: String] {
                recorder.record(.result, fields: fields)
            } else if type == "caption", let fragment = event["fragment"] as? [String: Any],
                      let text = fragment["delta"] as? String {
                recorder.record(fragment["role"] as? String == "user" ? .userSpeech : .assistantSpeech,
                                fields: ["transcript": text])
            } else if type == "screen_request" {
                let scroll = event["scroll"] as? [String: Any]
                recorder.record(.action, fields: ["event": "phone received request",
                    "requestId": event["requestId"] as? String ?? "", "direction": scroll?["direction"] as? String ?? "",
                    "section": scroll?["section"] as? String ?? ""])
            }
        }
        #endif
        if ["research", "display", "story", "screen_request"].contains(type) {
            guard let revision = event["revision"] as? Int, revision >= 0, revision >= run.lastRevision else {
                issues.record(.skippedUpdate)
                #if DEBUG || FLOWPATH_DIAGNOSTICS
                recorder.record(.error, fields: ["event": type, "reason": "stale revision"])
                #endif
                return
            }
            if type == "display", let display = event["display"] as? [String: Any],
               display["revision"] as? Int != revision {
                issues.record(.skippedUpdate)
                #if DEBUG || FLOWPATH_DIAGNOSTICS
                recorder.record(.error, fields: ["event": "display skipped", "reason": "display revision mismatch",
                                                "revision": String(revision)])
                #endif
                return
            }
            if revision != run.lastRevision { searchProgress = nil }
            run.lastRevision = revision
        }
        switch type {
        case "narration":
            guard !run.interview, let revision = event["revision"] as? Int, revision == run.lastRevision else { return }
            narration.narration(event["storyId"] as? String, revision: revision)
        case "briefing_draft":
            guard run.interview, draft == nil, let profile = event["profile"] as? [String: Any],
                  let value = BriefingProfile.fromInterview(profile) else { return }
            draft = value
            connection.stop()
        case "research":
            if run.selectionPending && run.desiredStoryID != run.selectedStoryID { return }
            busy = event["busy"] as? Bool ?? false
            searchProgress = Self.progress(for: event)
            if let event = Self.searchEvent(for: event) { issues.record(event) }
            if !busy, let message = event["message"] as? String, !message.isEmpty {
                issues.record(.voiceError)
                error = String(message.prefix(300))
            }
        case "display":
            if var display = event["display"] as? [String: Any] {
                let isList = display["view"] as? String == "stories"
                if run.returningToBriefing && !isList || !run.returningToBriefing && run.desiredStoryID != run.selectedStoryID {
                    issues.record(.skippedUpdate)
                    #if DEBUG || FLOWPATH_DIAGNOSTICS
                    recorder.record(.result, fields: ["event": "display skipped", "reason": "newer selection pending"])
                    #endif
                    return
                }
                issues.record(isList ? .listUpdate : .storyUpdate)
                if !isList, !followUpKey(display).isEmpty { issues.record(.answerReceived) }
                if isList { run.returningToBriefing = false; run.desiredStoryID = run.selectedStoryID }
                if let previous = run.previousDisplay {
                    if isList || !followUpKey(display).isEmpty || run.desiredStoryID != (previous["headline"] as? [String: Any])?["id"] as? String {
                        run.previousDisplay = nil
                    } else {
                        display = run.memory.keepingAnswer(in: display, previous: previous)
                    }
                }
                run.displayedContext = contextKeyForDisplay(display)
                run.displayedCatalog = display["storyCatalogId"] as? String
                narration.cue(isList ? display["spotlightStoryId"] as? String : nil, revision: run.lastRevision)
                if let focus = run.memory.focusedStoryID, isList, display["spotlightStoryId"] as? String == focus {
                    narration.restore(focus, revision: run.lastRevision)
                }
                run.memory.focusedStoryID = nil
                onDisplay?(display)
            }
        case "story":
            if let id = event["headlineId"] as? String {
                run.selectedStoryID = id
                if !run.selectionPending { run.desiredStoryID = id }
            }
        case "screen_request":
            if let scroll = event["scroll"] as? [String: Any] {
                issues.record(scroll["direction"] as? String == "section" ? .panels : .scroll)
            } else { issues.record(.request) }
            onDisplay?(["_screenRequest": event])
        default: break
        }
    }

    static func searchEvent(for event: [String: Any]) -> IssueEvent? {
        switch event["stage"] as? String {
        case "unavailable": return .searchFailed
        case "superseded": return .searchReplaced
        case "summarizing": return progress(for: event) == nil ? nil : .summarizing
        default: return progress(for: event) == nil ? nil : .searching
        }
    }

    static func progress(for event: [String: Any]) -> String? {
        guard event["busy"] as? Bool == true else { return nil }
        switch event["stage"] as? String {
        case "searching": return "Searching the web…"
        case "summarizing": return "Preparing your answer…"
        default: return event["message"] as? String == "Searching the web…" ? "Searching the web…" : nil
        }
    }

    #if DEBUG
    func simulateSearch() {
        searchProgress = Self.progress(for: ["busy": true, "stage": "searching"])
    }
    #endif
}
