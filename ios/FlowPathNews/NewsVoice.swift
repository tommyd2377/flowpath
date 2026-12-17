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
}

/// News-specific presentation and story selection on the shared voice engine.
@MainActor
final class NewsVoice: ObservableObject {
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
        let interview: Bool
        init(storyID: String?, interview: Bool) { desiredStoryID = storyID; self.interview = interview }
    }

    private let connection: VoiceConnection
    private var run: Run?

    init() {
        connection = VoiceConnection(configuration: .init(
            origin: URL(string: "https://flowpathapp.com")!,
            socketEndpoint: URL(string: "wss://flowpathapp.com/api/session/connect")!,
            guestEndpoint: URL(string: "https://flowpathapp.com/api/session/guest")!,
            durationSeconds: 300
        ))
        connection.onState = { [weak self] connecting, active in
            guard let self else { return }
            let didConnect = active && !self.active
            self.connecting = connecting
            self.active = active
            if didConnect, let run = self.run {
                Task { [weak self, weak run] in
                    guard let self, let run, self.run === run else { return }
                    if run.interview {
                        do { try await self.connection.send("ACTION", object: ["action": ["type": "start_interview"]]) }
                        catch { if self.run === run { self.error = error.localizedDescription } }
                    } else if run.desiredStoryID != nil {
                        await self.selectDesiredStory(run: run, opening: true)
                    } else {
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
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            if self.run?.interview != true { SessionDiagnostics.shared.record(.session, fields: [
                "event": "audio activity", "status": "microphone \(input), playback \(output)"
            ]) }
            #endif
        }
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        connection.onResponse = { [weak self] operation, status in
            if status >= 400 && self?.run?.interview != true {
                SessionDiagnostics.shared.record(.error, fields: ["action": operation, "status": String(status)])
            }
        }
        #endif
        connection.onLevel = { [weak self] in self?.levels.send($0) }
        connection.onError = { [weak self] in self?.error = $0 }
        connection.onEnded = { [weak self] message in
            guard let self else { return }
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            if self.run?.interview != true {
                SessionDiagnostics.shared.record(.session, fields: ["event": "ended", "status": message == nil ? "normal" : "interrupted"])
                SessionDiagnostics.shared.endSession()
            }
            #endif
            self.run = nil
            self.narration = StoryNarration()
            self.searchProgress = nil
            self.busy = false
            self.error = message
            self.onEnded?()
        }
        connection.onEvent = { [weak self] event in self?.receive(event) }
    }

    func start(installationID: String, voice: String, storyID: String?, captions: Bool, briefing: [String: Any]? = nil) {
        guard !active, !connecting else { return }
        narration = StoryNarration()
        searchProgress = nil
        error = nil
        caption = ""
        busy = false
        let interview = briefing?["mode"] as? String == "interview"
        draft = nil
        run = Run(storyID: storyID, interview: interview)
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        let diagnostics = !interview && SessionDiagnostics.shared.enabled
        if !interview { SessionDiagnostics.shared.record(.session, fields: ["event": "connecting", "storyId": storyID ?? "briefing"]) }
        #else
        let diagnostics = false
        #endif
        connection.start(installationID: installationID, voice: voice, captions: captions,
                         newsMode: "single_card", diagnostics: diagnostics, briefing: briefing)
    }

    func dismissNarration() {
        if narration.target != nil { narration.dismiss() }
    }

    #if DEBUG
    func simulateNarration(_ id: String) {
        narration.cue(id, revision: 0)
        narration.activity(playback: true)
    }
    #endif

    func stop() { dismissNarration(); searchProgress = nil; connection.stop() }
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

    func screen(_ snapshot: [String: Any]) {
        guard let run, active, !run.interview else { return }
        Task { [weak self, weak run] in
            guard let self, let run, self.run === run,
                  Self.acceptsScreen(snapshot, context: run.displayedContext, catalog: run.displayedCatalog) else { return }
            do { try await self.connection.send("SCREEN", object: snapshot) }
            catch {
                guard self.run === run else { return }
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
                #if DEBUG || FLOWPATH_DIAGNOSTICS
                recorder.record(.error, fields: ["event": type, "reason": "stale revision"])
                #endif
                return
            }
            if type == "display", let display = event["display"] as? [String: Any],
               display["revision"] as? Int != revision {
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
            if !busy, let message = event["message"] as? String, !message.isEmpty {
                error = String(message.prefix(300))
            }
        case "display":
            if let display = event["display"] as? [String: Any] {
                let isList = display["view"] as? String == "stories"
                if run.returningToBriefing && !isList || !run.returningToBriefing && run.desiredStoryID != run.selectedStoryID {
                    #if DEBUG || FLOWPATH_DIAGNOSTICS
                    recorder.record(.result, fields: ["event": "display skipped", "reason": "newer selection pending"])
                    #endif
                    return
                }
                if isList { run.returningToBriefing = false; run.desiredStoryID = run.selectedStoryID }
                run.displayedContext = contextKeyForDisplay(display)
                run.displayedCatalog = display["storyCatalogId"] as? String
                narration.cue(isList ? display["spotlightStoryId"] as? String : nil, revision: run.lastRevision)
                onDisplay?(display)
            }
        case "story":
            if let id = event["headlineId"] as? String {
                run.selectedStoryID = id
                if !run.selectionPending { run.desiredStoryID = id }
            }
        case "screen_request":
            onDisplay?(["_screenRequest": event])
        default: break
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
