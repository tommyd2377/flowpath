import MessageUI
import SwiftUI

/// The support timeline is deliberately separate from developer diagnostics.
/// Only these local labels can reach the report. Never retain event dictionaries.
enum IssueEvent: String {
    case connecting = "Connecting", connected = "Connected", resumed = "Resumed"
    case userSpeaking = "Mic active", playing = "Playback active", overlap = "Mic and playback active", quiet = "Quiet"
    case input = "Speech recognized", output = "Voice reply received"
    case searching = "Searching", summarizing = "Preparing answer", warning = "Session warning"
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

struct IssueSnapshot: Identifiable {
    let id = UUID()
    let markedAt: Date
    let page: IssueEvent
    fileprivate var events: [(Date, IssueEvent)]

    var timeline: String {
        let rows = events.map { timestamp, event in
            let delta = timestamp.timeIntervalSince(markedAt)
            return String(format: "%+.1fs  %@", delta, event.rawValue)
        }
        return (["Screen at mark: " + page.rawValue] + rows).joined(separator: "\n")
    }
}

@MainActor
final class IssueLog: ObservableObject {
    @Published private(set) var marks: [IssueSnapshot] = []
    @Published private(set) var marking = false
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
        recent.removeAll()
        ended = nil
        active = !interview
        markedThisCall = false
        page = story ? .story : .headlines
        record(.connecting)
    }

    func record(_ event: IssueEvent) {
        guard active else { return }
        let time = now()
        if recent.last?.1 == event, let last = recent.last?.0, time.timeIntervalSince(last) < 2 { return }
        recent.append((time, event))
        recent.removeAll { time.timeIntervalSince($0.0) > 90 }
        if recent.count > 100 { recent.removeFirst(recent.count - 100) }
        if marking, let last = marks.last, time.timeIntervalSince(last.markedAt) <= 10,
           last.events.count < 120 {
            marks[marks.count - 1].events.append((time, event))
        }
    }

    func observe(_ snapshot: [String: Any]) {
        guard active, let screen = snapshot["screen"] as? [String: Any] else { return }
        if let view = IssueEvent.screen(screen), page != view {
            page = view
            record(view)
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
        marks.append(snapshot())
        markedThisCall = true
        marking = true
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(10))
            if !Task.isCancelled { self?.finishMark() }
        }
    }

    private func snapshot() -> IssueSnapshot {
        let time = now()
        return IssueSnapshot(markedAt: time, page: page, events: recent.filter { time.timeIntervalSince($0.0) <= 90 })
    }

    func end(_ reason: String) {
        guard active else { return }
        record(.end(reason))
        active = false
        finishMark()
        let end = now()
        ended = end
        timeout = Task { [weak self] in
            try? await Task.sleep(for: .seconds(90))
            guard !Task.isCancelled, let self, self.ended == end else { return }
            self.ended = nil
            self.recent.removeAll()
        }
    }

    func latest() -> IssueSnapshot? {
        guard !markedThisCall, let ended, now().timeIntervalSince(ended) < 90 else { return nil }
        return IssueSnapshot(markedAt: ended, page: page, events: recent.filter { ended.timeIntervalSince($0.0) <= 90 })
    }

    func discard(_ id: UUID) {
        if !marks.contains(where: { $0.id == id }) {
            ended = nil
            recent.removeAll()
        }
        marks.removeAll { $0.id == id }
    }

    func clear() {
        finishMark()
        recent.removeAll()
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
    @ObservedObject var log: IssueLog
    let show: () -> Void

    var body: some View {
        if !log.marks.isEmpty {
            Button(action: show) {
                Label(log.marks.count == 1 ? "Review marked issue" : "Review \(log.marks.count) marked issues",
                      systemImage: "flag.fill")
                    .font(.subheadline.weight(.medium)).frame(minHeight: 44)
            }
            .foregroundStyle(Color.newsBlue)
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

struct SupportReport {
    let category: IssueCategory
    let note: String
    let snapshot: IssueSnapshot?

    var subject: String { "FlowPath News issue • " + category.rawValue }

    var body: String {
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let build = Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "?"
        let os = ProcessInfo.processInfo.operatingSystemVersion
        var parts = [subject]
        let comment = String(note.prefix(1000)).trimmingCharacters(in: .whitespacesAndNewlines)
        if !comment.isEmpty { parts.append(comment) }
        if let snapshot {
            parts.append("FlowPath News \(version) (\(build)) · iOS \(os.majorVersion).\(os.minorVersion).\(os.patchVersion)")
            parts.append("Seconds relative to the issue\n" + snapshot.timeline)
        }
        return parts.joined(separator: "\n\n")
    }
}

struct IssueReportView: View {
    @ObservedObject var log: IssueLog
    @State private var recent: IssueSnapshot?
    @State private var selected: IssueSnapshot?
    @State private var drafts: [UUID: SupportReport] = [:]
    @State private var category: IssueCategory = .voice
    @State private var note = ""
    @State private var includeDetails = false
    @State private var composing = false
    @State private var notice: String?
    @FocusState private var editing: Bool

    init(log: IssueLog, reviewMark: Bool = false) {
        self.log = log
        let lastCall = log.latest()
        _recent = State(initialValue: lastCall)
        let initial = reviewMark ? log.marks.last : lastCall ?? log.marks.last
        _selected = State(initialValue: initial)
        _includeDetails = State(initialValue: reviewMark && initial != nil)
    }

    private var report: SupportReport {
        SupportReport(category: category, note: note, snapshot: includeDetails ? selected : nil)
    }

    var body: some View {
        Form {
            if !log.marks.isEmpty || recent != nil {
                Section("Recent activity") {
                    ForEach([recent].compactMap { $0 } + log.marks.reversed()) { mark in
                        Button {
                            if let selected { drafts[selected.id] = report }
                            select(mark)
                        } label: {
                            HStack {
                                Text(mark.id == recent?.id ? "Last conversation" : mark.page.rawValue)
                                Spacer()
                                Text(mark.markedAt.formatted(date: .omitted, time: .standard)).foregroundStyle(.secondary)
                                if selected?.id == mark.id { Image(systemName: "checkmark") }
                            }
                        }
                        .accessibilityAddTraits(selected?.id == mark.id ? .isSelected : [])
                    }
                    if let selected {
                        Button(selected.id == recent?.id ? "Discard recent activity" : "Discard this mark", role: .destructive) {
                            discard(selected)
                            notice = "Discarded."
                        }.accessibilityIdentifier("discard-issue")
                    }
                    Text("Choose one moment to report. Marks stay on this iPhone until you discard them or the app closes. Nothing is sent automatically.")
                        .font(.footnote).foregroundStyle(.secondary)
                }
            }
            Section {
                HStack {
                    Picker("Issue", selection: $category) {
                        ForEach(IssueCategory.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                    }
                    if editing {
                        Button("Done") { editing = false }
                            .buttonStyle(.borderless)
                            .accessibilityIdentifier("issue-keyboard-done")
                    }
                }
                TextField("What went wrong? What did you expect?", text: $note, axis: .vertical)
                    .lineLimit(3...6).focused($editing)
                    .onChange(of: note) { _, value in
                        if value.count > 1000 { note = String(value.prefix(1000)) }
                    }
                    .accessibilityIdentifier("issue-note")
            } footer: {
                Text("Leave out personal details. You can mark a problem during a conversation with the flag, or open this page within 90 seconds of a disconnect.")
            }
            if selected != nil {
                Section {
                    Toggle("Include technical details", isOn: $includeDetails)
                        .accessibilityIdentifier("issue-details")
                } footer: {
                    Text("App and iOS versions, screen names and event timing. No audio, transcripts, screenshots, story titles, saved preferences or device IDs.")
                }
            }
            Section("Report preview") {
                ScrollView {
                    Text(report.body)
                        .font(.footnote).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityIdentifier("issue-preview")
                }
                .frame(height: includeDetails ? 190 : 110)
                .scrollIndicators(.visible)
            }
            Section {
                Text(verbatim: SupportMail.address)
                    .textSelection(.enabled).font(.subheadline)
                    .accessibilityIdentifier("issue-recipient")
                if MFMailComposeViewController.canSendMail() {
                    Button { editing = false; composing = true } label: {
                        Label("Review in Mail", systemImage: "envelope")
                    }
                    .accessibilityIdentifier("review-in-mail")
                } else {
                    Text("Mail isn’t set up. Copy the report into your email app and send it to the address above.")
                        .font(.footnote)
                }
                Button {
                    UIPasteboard.general.setItems([["public.utf8-plain-text": report.body]],
                                                  options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(600)])
                    notice = "Copied for 10 minutes. Paste the report into your email app to send it."
                } label: {
                    Label("Copy report", systemImage: "doc.on.doc")
                }.accessibilityIdentifier("copy-issue")
                if let notice { Text(notice).font(.footnote).foregroundStyle(Color.newsBlue) }
            } footer: {
                Text("Only send what you want support to receive. Your email address and any signature in Mail will be visible to the recipient.")
            }
        }
        .scrollDismissesKeyboard(.interactively)
        .scrollContentBackground(.hidden)
        .background(Color.ink)
        .navigationTitle("Report an issue")
        .navigationBarTitleDisplayMode(.inline)
        .sheet(isPresented: $composing) {
            SupportMail(report: report) { result in
                composing = false
                switch result {
                case .sent:
                    if let selected { discard(selected) } else { note = "" }
                    notice = "Queued in Mail. Thank you for reporting this."
                case .saved: notice = "Saved in Mail drafts."
                case .cancelled: notice = "Email canceled. Nothing was sent."
                default: notice = "Mail couldn’t send your report. Copy it to try another email app."
                }
            }
        }
    }

    private func select(_ mark: IssueSnapshot?) {
        selected = mark
        let draft = mark.flatMap { drafts[$0.id] }
        note = draft?.note ?? ""
        category = draft?.category ?? .voice
        includeDetails = draft?.snapshot != nil
        notice = nil
    }

    private func discard(_ mark: IssueSnapshot) {
        if mark.id == recent?.id { recent = nil }
        drafts.removeValue(forKey: mark.id)
        log.discard(mark.id)
        select(log.marks.last ?? recent)
    }
}

private struct SupportMail: UIViewControllerRepresentable {
    static let address = "flowpathsupport@icloud.com"
    let report: SupportReport
    let completion: (MFMailComposeResult) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(completion) }
    func makeUIViewController(context: Context) -> MFMailComposeViewController {
        let mail = MFMailComposeViewController()
        mail.mailComposeDelegate = context.coordinator
        mail.setToRecipients([Self.address])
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
