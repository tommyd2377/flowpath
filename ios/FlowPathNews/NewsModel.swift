import Foundation
import Combine

/// Owns the native browsing state. Voice can update it through receive(_:).
@MainActor
final class NewsModel: ObservableObject {
    typealias FrameHandler = @MainActor (Data) throws -> Void
    typealias RequestHandler = @MainActor (URLRequest, @escaping FrameHandler) async throws -> Void

    let installationID: String
    let offline: Bool
    @Published var stories: [[String: Any]] = []
    @Published var catalog: [String: Any] = [:]
    @Published var display: [String: Any] = [:]
    @Published var loading = false
    @Published var busy = false
    @Published var error: String?
    private var originalStories: [[String: Any]] = []
    private var briefingProfile: BriefingProfile?

    func personalize(_ value: BriefingProfile?) {
        briefingProfile = value
        stories = value?.ordered(originalStories) ?? originalStories
        if display["stories"] != nil { display["stories"] = stories }
    }

    private let origin: URL
    private let requestHandler: RequestHandler
    private var catalogTask: Task<Void, Never>?
    private var actionTask: Task<Void, Never>?
    private var catalogGeneration = 0
    private var actionGeneration = 0

    var storyID: String? {
        guard display["view"] as? String == "exploration" else { return nil }
        let headline = display["headline"] as? [String: Any]
        return headline?["id"] as? String
    }
    var storyProgress: String? {
        guard storyID != nil else { return nil }
        let progress = display["storyResearch"] as? [String: Any]
        switch progress?["phase"] as? String {
        case "gathering": return "Gathering context…"
        case "mapping": return nil
        case "failed": return nil
        default: return nil
        }
    }
    var nextRefresh: Date? { Self.date(catalog["nextRefreshAt"] as? String) }
    var updated: Date? {
        Self.date(catalog["briefingUpdatedAt"] as? String) ?? Self.date(catalog["fetchedAt"] as? String)
    }

    init(offline: Bool, session: URLSession = .shared,
         defaults: UserDefaults = .standard, origin: URL = URL(string: "https://flowpathapp.com")!,
         requestHandler: RequestHandler? = nil) {
        self.offline = offline
        self.origin = origin
        let key = "flowpath.news.installationID"
        if let saved = defaults.string(forKey: key), UUID(uuidString: saved) != nil {
            installationID = saved.lowercased()
        } else {
            let fresh = UUID().uuidString.lowercased()
            defaults.set(fresh, forKey: key)
            installationID = fresh
        }
        self.requestHandler = requestHandler ?? { request, publish in
            let (bytes, response) = try await session.bytes(for: request)
            guard let http = response as? HTTPURLResponse, (200...299).contains(http.statusCode) else {
                throw NewsModelError.request
            }
            let ndjson = (http.value(forHTTPHeaderField: "Content-Type") ?? "").lowercased().contains("application/x-ndjson")
            var buffer = Data()
            var total = 0
            for try await byte in bytes {
                try Task.checkCancellation()
                total += 1
                guard total <= 2_097_152 else { throw NewsModelError.tooLarge }
                if ndjson && byte == 10 {
                    if !buffer.isEmpty { try publish(buffer) }
                    buffer.removeAll(keepingCapacity: true)
                } else {
                    buffer.append(byte)
                }
            }
            if !buffer.isEmpty { try publish(buffer) }
        }
    }

    func load() async {
        catalogGeneration += 1
        let generation = catalogGeneration
        catalogTask?.cancel()
        loading = true
        error = nil
        let task = Task { [weak self] in
            guard let self else { return }
            defer {
                if self.catalogGeneration == generation { self.loading = false; self.catalogTask = nil }
            }
            #if DEBUG
            if self.offline {
                self.applyCatalog(DemoEdition.catalog)
                return
            }
            #endif
            guard !self.offline else { self.error = "The offline preview is unavailable."; return }
            do {
                var accepted = false
                try await self.requestHandler(self.request(path: "/api/stories", method: "GET")) { data in
                    guard self.catalogGeneration == generation, !Task.isCancelled else { return }
                    let frame = try Self.object(data)
                    if let message = frame["error"] as? String { throw NewsModelError.server(message) }
                    guard frame["complete"] as? Bool != false else { return }
                    guard self.applyCatalog(frame) else { throw NewsModelError.invalid }
                    accepted = true
                }
                try Task.checkCancellation()
                guard accepted else { throw NewsModelError.incomplete }
            } catch {
                guard self.catalogGeneration == generation, !Task.isCancelled else { return }
                self.error = self.stories.isEmpty ? "Stories couldn’t be loaded. Try again." : "Couldn’t refresh stories. Your saved stories are still here."
            }
        }
        catalogTask = task
        await task.value
    }

    func handle(_ action: [String: Any]) async {
        guard let kind = action["type"] as? String else { return }
        if kind == "refresh_stories" { await load(); return }
        guard ["select_story", "show_stories", "choose_path", "navigate_path", "compare_paths"].contains(kind) else { return }
        actionGeneration += 1
        let generation = actionGeneration
        actionTask?.cancel()
        let priorHeadline = storyID
        if kind == "show_stories" {
            display = [:]
            busy = false
            error = nil
            actionTask = nil
            return
        }
        if kind == "select_story", let id = action["storyId"] as? String,
           let selected = stories.first(where: { $0["id"] as? String == id }) {
            display = ["headline": Self.headline(selected), "storyPreview": selected, "stories": stories,
                       "view": "exploration", "revision": 0, "storyResearch": ["phase": "gathering"]]
        }
        busy = kind != "show_stories"
        error = nil
        let task = Task { [weak self] in
            guard let self else { return }
            defer {
                if self.actionGeneration == generation { self.busy = false; self.actionTask = nil }
            }
            #if DEBUG
            if self.offline {
                if kind != "show_stories" {
                    let id = action["storyId"] as? String ?? priorHeadline ?? self.stories.first?["id"] as? String ?? ""
                    var sampleAction = action
                    let current = ((self.display["exploration"] as? [String: Any])?["currentNode"] as? [String: Any]) ?? [:]
                    sampleAction["currentNodeId"] = current["id"]
                    sampleAction["parentId"] = current["parentId"]
                    self.applyDisplay(DemoEdition.display(storyID: id, action: sampleAction))
                }
                return
            }
            #endif
            guard !self.offline else { self.error = "The offline preview is unavailable."; return }
            do {
                var request = self.request(path: "/api/exploration", method: "POST")
                var payload: [String: Any] = ["action": action]
                if let id = kind == "select_story" ? action["storyId"] as? String : priorHeadline { payload["headlineId"] = id }
                guard JSONSerialization.isValidJSONObject(payload) else { throw NewsModelError.invalid }
                request.httpBody = try JSONSerialization.data(withJSONObject: payload)
                var finished = false
                try await self.requestHandler(request) { data in
                    guard self.actionGeneration == generation, !Task.isCancelled else { return }
                    let frame = try Self.object(data)
                    if let message = frame["error"] as? String { throw NewsModelError.server(message) }
                    guard let state = frame["display"] as? [String: Any],
                          let view = state["view"] as? String, ["stories", "exploration"].contains(view) else { throw NewsModelError.invalid }
                    if kind != "show_stories" { self.applyDisplay(state) }
                    finished = frame["complete"] as? Bool ?? true
                }
                try Task.checkCancellation()
                guard finished else { throw NewsModelError.incomplete }
            } catch {
                guard self.actionGeneration == generation, !Task.isCancelled else { return }
                if kind == "select_story", !self.display.isEmpty {
                    var stage = self.display["storyResearch"] as? [String: Any] ?? [:]
                    stage["phase"] = "failed"
                    self.display["storyResearch"] = stage
                }
                self.display["pendingPathId"] = NSNull()
                self.error = "This story could not be opened. Try again."
            }
        }
        actionTask = task
        await task.value
    }

    func receive(_ state: [String: Any]) {
        actionGeneration += 1
        actionTask?.cancel()
        actionTask = nil
        busy = false
        applyDisplay(state)
    }

    func voiceEnded() {
        if let briefingProfile { personalize(briefingProfile) }
        display.removeValue(forKey: "spotlightStoryId")
        guard !busy else { return }
        // An interrupted voice request can no longer publish progress.
        display.removeValue(forKey: "pendingPathId")
        if var research = display["storyResearch"] as? [String: Any],
           ["gathering", "mapping"].contains(research["phase"] as? String ?? "") {
            research["phase"] = "stopped"
            display["storyResearch"] = research
        }
    }

    func cancel() {
        catalogGeneration += 1
        actionGeneration += 1
        catalogTask?.cancel()
        actionTask?.cancel()
        catalogTask = nil
        actionTask = nil
        loading = false
        busy = false
    }

    private func applyDisplay(_ state: [String: Any]) {
        if let items = state["stories"] as? [[String: Any]],
           let meta = state["storyCatalog"] as? [String: Any] {
            var next = meta
            next["ok"] = true
            next["items"] = items
            _ = applyCatalog(next, fromVoice: true)
        }
        guard let view = state["view"] as? String, ["stories", "exploration"].contains(view) else { return }
        if view == "stories" {
            // The screen context key includes the last headline and path even
            // on the stories view. Only storyID filters out inactive stories.
            display = state
            return
        }
        guard let headline = state["headline"] as? [String: Any],
              let id = headline["id"] as? String, !id.isEmpty else { return }
        var next = state
        if next["stories"] == nil { next["stories"] = stories }
        if next["storyPreview"] == nil {
            next["storyPreview"] = stories.first { $0["id"] as? String == id }
        }
        display = next
    }

    @discardableResult private func applyCatalog(_ value: [String: Any], fromVoice: Bool = false) -> Bool {
        guard value["ok"] as? Bool == true, value["complete"] as? Bool != false,
              let items = value["items"] as? [[String: Any]], !items.isEmpty,
              items.allSatisfy({ ($0["id"] as? String)?.isEmpty == false && ($0["title"] as? String)?.isEmpty == false }),
              Self.date(value["fetchedAt"] as? String) != nil else { return false }
        if let previous = nextRefresh, let next = Self.date(value["nextRefreshAt"] as? String), next < previous {
            return true
        }
        catalog = value
        let incomingIDs = items.compactMap { $0["id"] as? String }
        let previousIDs = originalStories.compactMap { $0["id"] as? String }
        let sameCatalog = !previousIDs.isEmpty && incomingIDs.count == previousIDs.count
            && Set(incomingIDs) == Set(previousIDs)
        if !fromVoice || !sameCatalog { originalStories = items }
        stories = fromVoice ? items : (briefingProfile?.ordered(originalStories) ?? originalStories)
        return true
    }

    private func request(path: String, method: String) -> URLRequest {
        var request = URLRequest(url: origin.appendingPathComponent(path))
        request.httpMethod = method
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = 110
        request.setValue("application/x-ndjson", forHTTPHeaderField: "Accept")
        request.setValue(installationID, forHTTPHeaderField: "X-Voice-Installation")
        request.setValue(origin.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/")), forHTTPHeaderField: "Origin")
        if method == "POST" { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        return request
    }

    private static func headline(_ story: [String: Any]) -> [String: Any] {
        let keys = ["id", "title", "publisher", "publisherUrl", "googleNewsUrl", "publishedAt"]
        return story.filter { keys.contains($0.key) }
    }
    private static func object(_ data: Data) throws -> [String: Any] {
        guard let object = try JSONSerialization.jsonObject(with: data) as? [String: Any] else { throw NewsModelError.invalid }
        return object
    }
    private static func date(_ value: String?) -> Date? {
        guard let value else { return nil }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    }
}

private enum NewsModelError: Error {
    case request, invalid, incomplete, tooLarge, server(String)
}
