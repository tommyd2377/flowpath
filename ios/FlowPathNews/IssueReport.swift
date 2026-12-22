import MessageUI
import SwiftUI

/// The support timeline is deliberately separate from developer diagnostics.
/// Only these local labels can reach the public timeline. Never retain event dictionaries.
enum IssueEvent: String {
    case connecting = "Connecting", connected = "Connected", resumed = "Resumed"
    case userSpeaking = "Mic active", playing = "Playback active", overlap = "Mic and playback active", quiet = "Quiet"
    case input = "Speech recognized", output = "Voice reply received"
    case searching = "Searching", summarizing = "Preparing answer", warning = "Session warning"
    case searchReplaced = "Search superseded", searchFailed = "Search unavailable", answerReceived = "Answer card received"
    case extraRequested = "5 more minutes requested", extraAdded = "5 minutes added"
    case extraDeclined = "Extension declined", extraTimedOut = "Extension timed out"
    case extraFailed = "Extension failed", extraInterrupted = "Extension interrupted"
    case tappedList = "Tapped All stories", tappedStory = "Tapped story"
    case listUpdate = "Received Headlines view", storyUpdate = "Received story view"
    case skippedUpdate = "Ignored outdated screen update"
    case request = "Screen requested", scroll = "Scroll requested", panels = "Panel requested"
    case headlines = "Headlines", story = "Story", answer = "Answer", sources = "Sources"
    case screenOK = "Screen confirmed", interrupted = "Interrupted", boundary = "Scroll limit", unavailable = "Screen unavailable"
    case screenError = "Screen update failed", responseError = "Request failed", voiceError = "Voice error"
    case ended = "Ended by user", timeLimit = "Time limit", idle = "Idle", background = "Background", disconnected = "Disconnected"
    case provider = "Voice service ended", startup = "Connection failed", media = "Audio interrupted"

    static func end(_ reason: String) -> Self {
        switch reason {
        case "user": .ended
        case "local_limit", "session_limit": .timeLimit
        case "provider", "server": .provider
        case "idle": .idle
        case "background": .background
        case "startup": .startup
        case "media": .media
        default: .disconnected
        }
    }

    static func screen(_ screen: [String: Any]) -> Self? {
        switch screen["view"] as? String {
        case "stories": return .headlines
        case "exploration":
            switch screen["primarySection"] as? String {
            case "ConversationInsight", "ResearchUpdate": return .answer
            case "EvidencePanel": return .sources
            default: return .story
            }
        default: return nil
        }
    }
}

#if DEBUG || FLOWPATH_DIAGNOSTICS
/// A separate, in-memory Test-only buffer. Keep exact deltas until the window is cut.
private struct IssueSpeech {
    let time: Date
    let speaker: String
    let text: String
}
#endif

struct IssueSnapshot: Identifiable {
    let id = UUID()
    let markedAt: Date
    let page: IssueEvent
    fileprivate var events: [(Date, IssueEvent)]
    fileprivate var callSeconds: Int?
    fileprivate var extensionState: IssueEvent?
    fileprivate var storyNumber: Int?
    fileprivate var previousStoryNumber: Int?
    #if DEBUG || FLOWPATH_DIAGNOSTICS
    fileprivate var speech: [IssueSpeech] = []

    var transcript: String {
        var lines: [String] = []
        var previous: IssueSpeech?
        for fragment in speech {
            if let previous, fragment.speaker == previous.speaker,
               fragment.time.timeIntervalSince(previous.time) < 2 {
                lines[lines.count - 1] += fragment.text
            } else {
                let offset = fragment.time.timeIntervalSince(markedAt)
                lines.append(String(format: "%+.1fs  %@: %@", offset, fragment.speaker, fragment.text))
            }
            previous = fragment
        }
        return lines.joined(separator: "\n")
    }
    #endif

    var timeline: String {
        let rows = events.map { timestamp, event in
            let delta = timestamp.timeIntervalSince(markedAt)
            return String(format: "%+.1fs  %@", delta, event.rawValue)
        }
        var context = ["Screen at mark: " + page.rawValue]
        if let storyNumber { context.append("Story at mark: #\(storyNumber)") }
        if let previousStoryNumber { context.append("Previously open: #\(previousStoryNumber)") }
        if let seconds = callSeconds { context.append(String(format: "Time in call: %d:%02d", seconds / 60, seconds % 60)) }
        if let extensionState { context.append("Extension at mark: " + extensionState.rawValue) }
        return (context + rows).joined(separator: "\n")
    }
}

@MainActor
final class IssueLog: ObservableObject {
    @Published private(set) var marks: [IssueSnapshot] = []
    @Published private(set) var marking = false
    var markedDetails: Bool?
    private var connectedAt: Date?
    private var extensionState: IssueEvent?
    private var storyNumber: Int?
    private var previousStoryNumber: Int?
    #if DEBUG || FLOWPATH_DIAGNOSTICS
    private var speech: [IssueSpeech] = []
    #endif
    private var recent: [(Date, IssueEvent)] = []
    private var active = false
    private var page: IssueEvent = .headlines
    private var ended: Date?
    private var markedThisCall = false
    private var timeout: Task<Void, Never>?
    private let now: () -> Date

    init(now: @escaping () -> Date = Date.init) { self.now = now }

    func begin(interview: Bool, story: Bool) {
        finishMark()
        resetActivity()
        ended = nil
        active = !interview
        markedThisCall = false
        page = story ? .story : .headlines
        record(.connecting)
    }

    func record(_ event: IssueEvent) {
        guard active else { return }
        let time = now()
        switch event {
        case .connected, .resumed: connectedAt = time
        case .extraRequested, .extraAdded, .extraDeclined, .extraTimedOut, .extraFailed, .extraInterrupted:
            extensionState = event
        default: break
        }
        if recent.last?.1 == event, let last = recent.last?.0, time.timeIntervalSince(last) < 2 { return }
        recent.append((time, event))
        recent.removeAll { time.timeIntervalSince($0.0) > 90 }
        if recent.count > 100 { recent.removeFirst(recent.count - 100) }
        if marking, let last = marks.last, time.timeIntervalSince(last.markedAt) <= 10,
           last.events.count < 120 {
            marks[marks.count - 1].events.append((time, event))
        }
    }

    func recordSpeech(role: String, delta: String) {
        guard active, !delta.isEmpty, role == "user" || role == "assistant" else { return }
        record(role == "user" ? .input : .output)
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        #if !DEBUG
        guard Bundle.main.bundleIdentifier == "me.thomasdevito.flowpathnews.test" else { return }
        #endif
        let time = now()
        let fragment = IssueSpeech(time: time, speaker: role == "user" ? "You" : "Assistant",
                                   text: String(delta.unicodeScalars.prefix(1024)))
        speech.append(fragment)
        speech.removeAll { time.timeIntervalSince($0.time) > 90 }
        if speech.count > 1024 { speech.removeFirst(speech.count - 1024) }
        if marking, let last = marks.last, time.timeIntervalSince(last.markedAt) <= 10, last.speech.count < 1200 {
            marks[marks.count - 1].speech.append(fragment)
        }
        #endif
    }

    private func resetActivity() {
        recent.removeAll()
        connectedAt = nil
        extensionState = nil
        storyNumber = nil
        previousStoryNumber = nil
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        speech.removeAll()
        #endif
    }

    func observe(_ snapshot: [String: Any], openStoryNumber: Int? = nil) {
        guard active, let screen = snapshot["screen"] as? [String: Any] else { return }
        if let view = IssueEvent.screen(screen) {
            let number = view == .headlines ? nil : openStoryNumber.flatMap { (1...100).contains($0) ? $0 : nil }
            if let storyNumber, number != storyNumber { previousStoryNumber = storyNumber }
            storyNumber = number
            if page != view {
                page = view
                record(view)
            }
        }
        if let outcome = snapshot["outcome"] as? String {
            switch outcome {
            case "ok": record(.screenOK)
            case "interrupted": record(.interrupted)
            case "boundary": record(.boundary)
            default: record(.unavailable)
            }
        }
    }

    func mark() {
        guard active, !marking, marks.count < 5 else { return }
        marks.append(snapshot(at: now()))
        markedThisCall = true
        marking = true
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(10))
            if !Task.isCancelled { self?.finishMark() }
        }
    }

    private func snapshot(at time: Date) -> IssueSnapshot {
        var result = IssueSnapshot(markedAt: time, page: page, events: recent.filter { time.timeIntervalSince($0.0) <= 90 })
        result.callSeconds = connectedAt.map { max(0, Int(time.timeIntervalSince($0))) }
        result.extensionState = extensionState
        result.storyNumber = storyNumber
        result.previousStoryNumber = previousStoryNumber
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        result.speech = speech.filter { time.timeIntervalSince($0.time) <= 90 }
        #endif
        return result
    }

    func end(_ reason: String) {
        guard active else { return }
        record(.end(reason))
        active = false
        finishMark()
        if markedThisCall { resetActivity(); return }
        let end = now()
        ended = end
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(90))
            guard !Task.isCancelled, let self, self.ended == end else { return }
            self.ended = nil
            self.resetActivity()
        }
    }

    func latest() -> IssueSnapshot? {
        guard !markedThisCall, let ended, now().timeIntervalSince(ended) < 90 else { return nil }
        return snapshot(at: ended)
    }

    func discard(_ id: UUID) {
        if !marks.contains(where: { $0.id == id }) {
            ended = nil
            resetActivity()
        }
        marks.removeAll { $0.id == id }
    }

    func clear() {
        finishMark()
        resetActivity()
        markedDetails = nil
        marks.removeAll()
        active = false
        ended = nil
    }

    private func finishMark() {
        timeout?.cancel()
        timeout = nil
        marking = false
    }
}

struct IssueMarkButton: View {
    @ObservedObject var log: IssueLog

    var body: some View {
        let full = log.marks.count >= 5
        let title = log.marking ? "Marked" : full ? "5 marked" : "Mark issue"
        Button { log.mark() } label: {
            ViewThatFits(in: .horizontal) {
                Label(title, systemImage: log.marking || full ? "checkmark.circle.fill" : "flag")
                    .fixedSize().font(.caption.weight(.semibold))
                Image(systemName: log.marking || full ? "checkmark.circle.fill" : "flag")
            }
            .frame(minWidth: 44, minHeight: 44)
        }
        .accessibilityLabel(title)
        .accessibilityHint("Keeps technical details on this iPhone for review after the conversation.")
        .accessibilityIdentifier("mark-support-issue")
        .disabled(full || log.marking)
        .sensoryFeedback(.success, trigger: log.marks.count)
    }
}

struct IssueReminder: View {
    @Environment(\.newsTheme) private var theme
    @ObservedObject var log: IssueLog
    let show: () -> Void

    var body: some View {
        if !log.marks.isEmpty {
            Button(action: show) {
                Label(log.marks.count == 1 ? "Review marked issue" : "Review \(log.marks.count) marked issues",
                      systemImage: "flag.fill")
                    .font(.subheadline.weight(.medium)).frame(minHeight: 44)
            }
            .foregroundStyle(theme.accent)
            .accessibilityIdentifier("review-issue")
        }
    }
}

enum IssueCategory: String, CaseIterable {
    case voice = "Voice or microphone"
    case navigation = "Scrolling or navigation"
    case answer = "Answer or sources"
    case briefing = "News briefing"
    case other = "Something else"
}

struct SupportReport: Identifiable {
    static let address = "flowpathsupport@icloud.com"
    let id = UUID()
    let category: IssueCategory
    let note: String
    let snapshots: [IssueSnapshot]
    let includeConversation: Bool

    init(category: IssueCategory, note: String, snapshot: IssueSnapshot?) {
        self.init(category: category, note: note, snapshots: [snapshot].compactMap { $0 })
    }

    init(category: IssueCategory, note: String, snapshots: [IssueSnapshot], includeConversation: Bool = false) {
        self.category = category
        self.note = String(note.prefix(1000)).trimmingCharacters(in: .whitespacesAndNewlines)
        self.snapshots = snapshots
        self.includeConversation = includeConversation
    }

    var canShare: Bool { !snapshots.isEmpty || !note.isEmpty }
    var subject: String {
        let count = snapshots.count
        return (count > 1 ? "FlowPath News • \(count) issues • " : "FlowPath News issue • ") + category.rawValue
    }

    var body: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
        let os = ProcessInfo.processInfo.operatingSystemVersion
        var parts = [subject]
        if !note.isEmpty { parts.append(note) }
        if !snapshots.isEmpty {
            parts.append("FlowPath News \(version) (\(build)) · iOS \(os.majorVersion).\(os.minorVersion).\(os.patchVersion)")
        }
        for (index, snapshot) in snapshots.enumerated() {
            let title = "Issue \(index + 1) of \(snapshots.count) · " + snapshot.markedAt.formatted(date: .abbreviated, time: .standard)
            parts.append(title + "\nSeconds relative to the issue\n" + snapshot.timeline)
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            if includeConversation {
                let text = snapshot.transcript
                parts.append(text.isEmpty ? "No conversation text captured for this moment." : "Conversation text\n" + text)
            }
            #endif
        }
        return parts.joined(separator: "\n\n")
    }
}

struct IssueReportView: View {
    @Environment(\.newsTheme) private var theme
    @ObservedObject var log: IssueLog
    @State private var recent: IssueSnapshot?
    @State private var selected: Set<UUID>
    @State private var category: IssueCategory = .voice
    @State private var note = ""
    @State private var includeDetails: Bool
    @State private var includeConversation = false
    @State private var composing: SupportReport?
    @State private var confirmDiscard = false
    @State private var notice: String?
    @FocusState private var editing: Bool

    init(log: IssueLog, reviewMark: Bool = false) {
        self.log = log
        let lastCall = log.latest()
        _recent = State(initialValue: lastCall)
        let showMarks = !log.marks.isEmpty && (reviewMark || lastCall == nil)
        _selected = State(initialValue: showMarks ? Set(log.marks.map(\.id)) : Set([lastCall?.id].compactMap { $0 }))
        _includeDetails = State(initialValue: showMarks && (log.markedDetails ?? true))
    }

    private var moments: [IssueSnapshot] {
        (log.marks + [recent].compactMap { $0 }).filter { selected.contains($0.id) }
    }
    private var allMarked: Bool {
        !log.marks.isEmpty && log.marks.allSatisfy { selected.contains($0.id) }
    }
    private var report: SupportReport {
        SupportReport(category: category, note: note, snapshots: includeDetails ? moments : [],
                      includeConversation: includeDetails && includeConversation)
    }

    private func select(_ ids: Set<UUID>) {
        let wasRecent = recent.map { selected.contains($0.id) } ?? false
        let isRecent = recent.map { ids.contains($0.id) } ?? false
        if wasRecent != isRecent {
            includeDetails = !isRecent && (log.markedDetails ?? true)
        }
        if ids != selected { includeConversation = false }
        selected = ids
        notice = nil
    }

    private func row(_ mark: IssueSnapshot, index: Int?) -> some View {
        let checked = selected.contains(mark.id)
        return Button {
            if index == nil { select(checked ? [] : [mark.id]) }
            else {
                let ids = selected.intersection(log.marks.map(\.id))
                select(ids.symmetricDifference([mark.id]))
            }
        } label: {
            HStack {
                Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                    .foregroundStyle(checked ? theme.accent : .secondary)
                Text(index.map { "\($0 + 1) · \(mark.page.rawValue)" } ?? "Last conversation")
                Spacer()
                Text(mark.markedAt.formatted(date: .omitted, time: .standard))
                    .font(.subheadline.monospacedDigit()).foregroundStyle(.secondary)
            }
            .contentShape(Rectangle())
        }
        .accessibilityAddTraits(checked ? .isSelected : [])
        .accessibilityIdentifier(index.map { "issue-mark-\($0)" } ?? "issue-recent")
    }

    private var activity: some View {
        Section {
            if log.marks.count > 1 {
                Button(allMarked ? "Deselect All" : "Select All") {
                    select(allMarked ? [] : Set(log.marks.map(\.id)))
                }.accessibilityIdentifier("issue-select-all")
            }
            ForEach(Array(log.marks.enumerated()), id: \.element.id) { index, mark in
                row(mark, index: index)
            }
            if let recent { row(recent, index: nil) }
            if let first = moments.first {
                let title = moments.count > 1 ? "Discard \(moments.count) marks" :
                    (first.id == recent?.id ? "Discard recent activity" : "Discard this mark")
                Button(title, role: .destructive) {
                    if moments.count > 1 { confirmDiscard = true }
                    else { discard([first]) }
                }
                .accessibilityIdentifier("discard-issue")
                .confirmationDialog("Discard the selected marks?", isPresented: $confirmDiscard, titleVisibility: .visible) {
                    Button("Discard selected marks", role: .destructive) { discard(moments) }
                }
            }
        } header: {
            Text("Recent activity · \(moments.count) selected")
        } footer: {
            Text("Select any marks to share in one report. Select All includes marked moments only. Nothing is sent automatically.")
        }
    }

    private var sharingOptions: some View {
        Section {
            Toggle("Include technical details", isOn: $includeDetails)
                .accessibilityIdentifier("issue-details")
                .onChange(of: includeDetails) { _, value in
                    if moments.contains(where: { $0.id != recent?.id }) { log.markedDetails = value }
                    if !value { includeConversation = false }
                    notice = nil
                }
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            if includeDetails && moments.contains(where: { !$0.speech.isEmpty }) {
                Toggle("Include conversation text", isOn: $includeConversation)
                    .accessibilityIdentifier("issue-transcript")
            }
            #endif
        } footer: {
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            Text("Details include versions, screens and event times. Conversation text may contain personal details. Review it before sharing. Audio and interviews are excluded.")
            #else
            Text("App and iOS versions, screen names and event timing. No audio, transcripts, screenshots, story titles, saved preferences or device IDs.")
            #endif
        }
    }

    private var copyTitle: String {
        if !includeDetails || moments.count < 2 { return "Copy report" }
        return allMarked ? "Copy All Reports" : "Copy \(moments.count) Reports"
    }

    var body: some View {
        let preview = report
        Form {
            if !log.marks.isEmpty || recent != nil { activity }
            if !moments.isEmpty { sharingOptions }
            Section {
                HStack {
                    Picker("Issue", selection: $category) {
                        ForEach(IssueCategory.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                }
                TextField("What went wrong? What did you expect?", text: $note, axis: .vertical)
                    .lineLimit(3...6).focused($editing)
                    .onChange(of: note) { _, value in
                        if value.count > 1000 { note = String(value.prefix(1000)) }
                    }
                    .accessibilityIdentifier("issue-note")
            } footer: {
                Text("One note applies to the whole report. Leave out personal details.")
                    .background(BriefingDismissKeyboard { editing = false }.frame(width: 0, height: 0))
            }
            Section("Report preview") {
                ScrollView {
                    Text(preview.canShare ? preview.body : "Write a note or include details from a selected moment.")
                        .font(.footnote).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("issue-preview")
                }
                .frame(height: preview.snapshots.isEmpty ? 90 : 190)
                .scrollIndicators(.visible)
            }
            Section {
                Text(verbatim: SupportReport.address)
                    .textSelection(.enabled).font(.subheadline)
                    .accessibilityIdentifier("issue-recipient")
                if MFMailComposeViewController.canSendMail() {
                    Button { editing = false; composing = preview } label: {
                        Label("Review in Mail", systemImage: "envelope")
                    }
                    .disabled(!preview.canShare)
                    .accessibilityIdentifier("review-in-mail")
                } else {
                    Text("Mail isn’t set up. Copy the report into your email app and send it to the address above.")
                        .font(.footnote)
                }
                Button {
                    UIPasteboard.general.setItems([["public.utf8-plain-text": preview.body]],
                                                  options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(600)])
                    notice = "Copied for 10 minutes. Paste the report into your email app to send it."
                } label: {
                    Label(copyTitle, systemImage: "doc.on.doc")
                }.disabled(!preview.canShare).accessibilityIdentifier("copy-issue")
                if let notice { Text(notice).font(.footnote).foregroundStyle(theme.accent) }
            } footer: {
                Text("Only send what you want support to receive. Your email address and any signature in Mail will be visible to the recipient.")
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .scrollContentBackground(.hidden)
        .background(Color.ink)
        .navigationTitle("Report an issue")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItemGroup(placement: .keyboard) {
                Spacer()
                Button("Done") { editing = false }
                    .accessibilityIdentifier("issue-keyboard-done")
            }
        }
        .sheet(item: $composing) { submitted in
            SupportMail(report: submitted) { result in
                composing = nil
                switch result {
                case .sent:
                    discard(submitted.snapshots)
                    note = ""
                    notice = "Queued in Mail. Thank you for reporting this."
                case .saved: notice = "Saved in Mail drafts."
                case .cancelled: notice = "Email canceled. Nothing was sent."
                default: notice = "Mail couldn’t send your report. Copy it to try another email app."
                }
            }
        }
    }

    private func discard(_ marks: [IssueSnapshot]) {
        for mark in marks {
            if mark.id == recent?.id { recent = nil }
            log.discard(mark.id)
        }
        select([])
        notice = "Discarded."
    }
}

private struct SupportMail: UIViewControllerRepresentable {
    let report: SupportReport
    let completion: (MFMailComposeResult) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(completion) }
    func makeUIViewController(context: Context) -> MFMailComposeViewController {
        let mail = MFMailComposeViewController()
        mail.mailComposeDelegate = context.coordinator
        mail.setToRecipients([SupportReport.address])
        mail.setSubject(report.subject)
        mail.setMessageBody(report.body, isHTML: false)
        return mail
    }

    func updateUIViewController(_ controller: MFMailComposeViewController, context: Context) {}

    final class Coordinator: NSObject, MFMailComposeViewControllerDelegate {
        let completion: (MFMailComposeResult) -> Void
        init(_ completion: @escaping (MFMailComposeResult) -> Void) { self.completion = completion }
        func mailComposeController(_ controller: MFMailComposeViewController,
                                   didFinishWith result: MFMailComposeResult, error: Error?) {
            completion(error == nil ? result : .failed)
        }
    }
}
