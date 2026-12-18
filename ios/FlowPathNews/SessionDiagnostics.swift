#if DEBUG || FLOWPATH_DIAGNOSTICS
import Foundation
import SwiftUI

/// Diagnostics exist only in development builds. Nothing is retained until an
/// issue is marked, and the user chooses whether to export a saved report.
enum DiagnosticKind: String, Codable {
    case session, userSpeech, assistantSpeech, action, screen, result, error
}

struct DiagnosticEntry: Codable, Identifiable {
    let id: UUID
    let at: Date
    let kind: DiagnosticKind
    let fields: [String: String]
}

struct DiagnosticReport: Codable, Identifiable {
    let id: UUID
    let markedAt: Date
    let entries: [DiagnosticEntry]
    let build: String?

    init(id: UUID, markedAt: Date, entries: [DiagnosticEntry], build: String? = nil) {
        self.id = id; self.markedAt = markedAt; self.entries = entries; self.build = build
    }

    func text(includeConversation: Bool) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var lines = ["FlowPath News diagnostic report", "Build: \(build ?? "unknown")", "Marked: \(formatter.string(from: markedAt))"]
        var grouped: [DiagnosticEntry] = []
        for entry in entries {
            let speech = entry.kind == .userSpeech || entry.kind == .assistantSpeech
            if speech, let previous = grouped.last, previous.kind == entry.kind,
               entry.at.timeIntervalSince(previous.at) >= 0, entry.at.timeIntervalSince(previous.at) <= 2,
               previous.fields.count == 1, entry.fields.count == 1,
               let (key, fragment) = entry.fields.first, ["transcript", "caption"].contains(key),
               let old = previous.fields[key] {
                let value = fragment.hasPrefix(old) ? fragment : old + fragment
                grouped[grouped.count - 1] = DiagnosticEntry(id: previous.id, at: previous.at, kind: previous.kind,
                                                            fields: [key: String(value.prefix(2_000))])
            } else { grouped.append(entry) }
        }
        for entry in grouped {
            let fields = entry.fields.sorted { $0.key < $1.key }.map { key, value in
                let sensitive = key == "transcript" || key == "caption"
                return "\(key)=\(sensitive && !includeConversation ? "[conversation text removed]" : value)"
            }.joined(separator: " | ")
            lines.append("\(formatter.string(from: entry.at))  \(entry.kind.rawValue)  \(fields)")
        }
        return lines.joined(separator: "\n")
    }
}

@MainActor
final class SessionDiagnostics: ObservableObject {
    static let shared = SessionDiagnostics()

    @Published var enabled = false {
        didSet {
            if !enabled { endSession() }
        }
    }
    @Published private(set) var reports: [DiagnosticReport] = []
    @Published private(set) var capturing = false
    @Published private(set) var storageError: String?

    // Arbitrary network payloads and credentials must never enter a report.
    private static let allowedFields: Set<String> = [
        "transcript", "caption", "view", "story", "storyId", "focusedStoryId", "visibleStories", "visibleSections",
        "fullyVisibleSections", "screenAge", "screenContext", "contextKey", "requestId", "turnId",
        "action", "tool", "direction", "section", "result", "reason", "status", "source", "revision",
        "before", "after", "distance", "atTop", "atBottom", "latency", "message", "event"
    ]
    private struct Pending {
        let id: UUID
        let markedAt: Date
        var entries: [DiagnosticEntry]
    }
    private var recent: [DiagnosticEntry] = []
    private var pending: [UUID: Pending] = [:]
    private var timers: [UUID: Task<Void, Never>] = [:]
    private var tailTimer: Task<Void, Never>?
    private var sessionEndedAt: Date?
    private var endedRecent: [DiagnosticEntry] = []
    private var endedSavedAt: Date?
    private let retention: TimeInterval = 7 * 24 * 60 * 60
    private let fileManager = FileManager.default
    private let folderOverride: URL?
    private let now: () -> Date
    private let maximumReports = 12

    init(folderOverride: URL? = nil, now: @escaping () -> Date = Date.init) {
        self.folderOverride = folderOverride
        self.now = now
        refresh()
    }

    func record(_ kind: DiagnosticKind, fields: [String: String] = [:]) {
        guard enabled, sessionEndedAt == nil else { return }
        let now = now()
        let cleaned = fields.reduce(into: [String: String]()) { result, item in
            guard Self.allowedFields.contains(item.key) else { return }
            // Keep report size bounded, even for streamed captions or long articles.
            result[item.key] = String(item.value.prefix(500))
        }
        let entry = DiagnosticEntry(id: UUID(), at: now, kind: kind, fields: cleaned)
        recent.append(entry)
        recent.removeAll { now.timeIntervalSince($0.at) > 90 }
        if recent.count > 600 { recent.removeFirst(recent.count - 600) }
        for id in Array(pending.keys) {
            guard var report = pending[id] else { continue }
            if report.entries.count < 700 { report.entries.append(entry) }
            pending[id] = report
        }
    }

    func markIssue() {
        guard enabled, !capturing else { return }
        if let ended = endedSavedAt, now().timeIntervalSince(ended) >= 90 {
            endedRecent.removeAll()
            endedSavedAt = nil
            if sessionEndedAt != nil { recent.removeAll() }
        }
        let entries = recent.filter { now().timeIntervalSince($0.at) <= 90 }
        let selected = sessionEndedAt != nil || entries.isEmpty ? endedRecent : entries
        guard !selected.isEmpty else {
            storageError = "No recent voice activity to save. Mark an issue during a call or within 90 seconds after it ends."
            return
        }
        refresh()
        let now = now()
        let id = UUID()
        pending[id] = Pending(id: id, markedAt: now, entries: selected)
        capturing = true
        if sessionEndedAt != nil || entries.isEmpty {
            finish(id)
            return
        }
        timers[id] = Task { [weak self] in
            try? await Task.sleep(for: .seconds(10))
            guard !Task.isCancelled else { return }
            self?.finish(id)
        }
    }

    func endSession() {
        for id in Array(pending.keys) { finish(id) }
        tailTimer?.cancel()
        tailTimer = nil
        sessionEndedAt = nil
        endedRecent.removeAll()
        endedSavedAt = nil
        recent.removeAll()
    }

    // Keep the final events available briefly when a user marks an issue after
    // the connection has already closed. Never mix events from different calls.
    func preserveEndedSession() {
        for id in Array(pending.keys) { finish(id) }
        guard enabled else { endSession(); return }
        let ended = now()
        endedRecent = recent.filter { ended.timeIntervalSince($0.at) <= 90 }
        endedSavedAt = ended
        sessionEndedAt = ended
        tailTimer?.cancel()
        tailTimer = Task { [weak self] in
            try? await Task.sleep(for: .seconds(90))
            guard !Task.isCancelled else { return }
            guard let self else { return }
            self.endedRecent.removeAll()
            self.endedSavedAt = nil
            if self.sessionEndedAt == ended {
                self.recent.removeAll()
                self.sessionEndedAt = nil
            }
        }
    }

    func beginSession() {
        for id in Array(pending.keys) { finish(id) }
        recent.removeAll()
        sessionEndedAt = nil
    }

    func delete(_ report: DiagnosticReport) {
        do {
            try fileManager.removeItem(at: directory().appendingPathComponent(report.id.uuidString + ".json"))
            reports.removeAll { $0.id == report.id }
            storageError = nil
        } catch { storageError = "Could not delete this report. Please try again." }
    }

    private func directory() throws -> URL {
        let folder: URL
        if let folderOverride { folder = folderOverride }
        else {
            let base = try fileManager.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            folder = base.appendingPathComponent("SessionDiagnostics", isDirectory: true)
        }
        try fileManager.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
        var excluded = URLResourceValues()
        excluded.isExcludedFromBackup = true
        var mutableFolder = folder
        try mutableFolder.setResourceValues(excluded)
        return folder
    }

    private func finish(_ id: UUID) {
        timers.removeValue(forKey: id)?.cancel()
        guard let capture = pending.removeValue(forKey: id) else { return }
        capturing = !pending.isEmpty
        let report = DiagnosticReport(id: capture.id, markedAt: capture.markedAt, entries: capture.entries,
                                      build: Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String)
        do {
            let encoder = JSONEncoder()
            encoder.dateEncodingStrategy = .custom { date, encoder in
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                var container = encoder.singleValueContainer()
                try container.encode(formatter.string(from: date))
            }
            try encoder.encode(report).write(to: directory().appendingPathComponent(id.uuidString + ".json"), options: [.atomic, .completeFileProtection])
            storageError = nil
            refresh()
        } catch { storageError = "Could not save the diagnostic report. Keep your phone unlocked and try again." }
    }

    func refresh() {
        do {
            let folder = try directory()
            let files = try fileManager.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).filter { $0.pathExtension == "json" }
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .custom { decoder in
                let container = try decoder.singleValueContainer()
                let value = try container.decode(String.self)
                let formatter = ISO8601DateFormatter()
                formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
                if let date = formatter.date(from: value) { return date }
                formatter.formatOptions = [.withInternetDateTime]
                guard let date = formatter.date(from: value) else {
                    throw DecodingError.dataCorruptedError(in: container, debugDescription: "Invalid diagnostic date")
                }
                return date
            }
            var loaded: [DiagnosticReport] = []
            for file in files {
                guard let data = try? Data(contentsOf: file), let report = try? decoder.decode(DiagnosticReport.self, from: data) else { continue }
                if now().timeIntervalSince(report.markedAt) > retention { try? fileManager.removeItem(at: file) }
                else { loaded.append(report) }
            }
            loaded.sort { $0.markedAt > $1.markedAt }
            for report in loaded.dropFirst(maximumReports) {
                try fileManager.removeItem(at: folder.appendingPathComponent(report.id.uuidString + ".json"))
            }
            reports = Array(loaded.prefix(maximumReports))
        } catch { storageError = "Could not read diagnostic reports. Unlock your phone and try again." }
    }
}

struct DiagnosticsView: View {
    @ObservedObject private var diagnostics = SessionDiagnostics.shared
    @Environment(\.scenePhase) private var scenePhase

    var body: some View {
        List {
                Section {
                    Toggle("Record diagnostics", isOn: $diagnostics.enabled)
                        .accessibilityIdentifier("diagnostics-enabled")
                    Text("When enabled, recent conversation text and screen actions stay in memory for 90 seconds after voice ends. Tap Mark issue to save a report on this phone. Reports expire after seven days. No audio or screenshots are recorded.")
                        .font(.footnote).foregroundStyle(.secondary)
                    if diagnostics.enabled {
                        Button("Mark issue") { diagnostics.markIssue() }
                            .disabled(diagnostics.capturing)
                            .accessibilityIdentifier("mark-diagnostic-issue")
                        if diagnostics.capturing { Text("Collecting the next 10 seconds…").font(.footnote) }
                    }
                    if let error = diagnostics.storageError { Text(error).foregroundStyle(.red) }
                }
                Section("Saved reports") {
                    if diagnostics.reports.isEmpty { Text("No saved reports").foregroundStyle(.secondary) }
                    ForEach(diagnostics.reports) { report in
                        NavigationLink(report.markedAt.formatted(date: .abbreviated, time: .shortened)) {
                            DiagnosticReportView(report: report, diagnostics: diagnostics)
                        }
                    }
                }
            }
            .navigationTitle("Diagnostics")
            .navigationBarTitleDisplayMode(.inline)
            .onAppear { diagnostics.refresh() }
            .onChange(of: scenePhase) { _, phase in
                if phase == .active { diagnostics.refresh() }
            }
    }
}

private struct DiagnosticReportView: View {
    let report: DiagnosticReport
    @ObservedObject var diagnostics: SessionDiagnostics
    @Environment(\.dismiss) private var dismiss
    @State private var includeConversation = false

    var body: some View {
        List {
            Section {
                Toggle("Include conversation text", isOn: $includeConversation)
                Text("Conversation text is removed from sharing by default. Review this report before sharing.")
                    .font(.footnote).foregroundStyle(.secondary)
                ShareLink(item: report.text(includeConversation: includeConversation)) {
                    Label("Share report", systemImage: "square.and.arrow.up")
                }.accessibilityIdentifier("share-diagnostic-report")
            }
            Section("Report preview") {
                Text(report.text(includeConversation: includeConversation))
                    .font(.system(.caption, design: .monospaced)).textSelection(.enabled)
            }
            Section {
                Button("Delete report", role: .destructive) { diagnostics.delete(report); dismiss() }
                    .accessibilityIdentifier("delete-diagnostic-report")
            }
        }
        .navigationTitle("Report")
        .navigationBarTitleDisplayMode(.inline)
    }
}
#endif
