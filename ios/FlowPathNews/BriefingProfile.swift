import Foundation
import Combine

struct BriefingProfile: Codable, Equatable {
    var name = ""
    var background = ""
    var region = ""
    var interests: [String] = []
    var depth = "balanced"
    var minutes = 5
    var perspective = ""

    static func fromInterview(_ data: [String: Any]) -> BriefingProfile? {
        func text(_ key: String, limit: Int) -> String? {
            guard let value = data[key] else { return "" }
            guard let value = value as? String, value.count <= limit else { return nil }
            return value.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        guard let name = text("name", limit: 80), let background = text("background", limit: 240),
              let region = text("region", limit: 120), let perspective = text("perspective", limit: 240) else { return nil }
        if data["depth"] != nil && !(data["depth"] is String) { return nil }
        if data["minutes"] != nil && !(data["minutes"] is Int) { return nil }
        if data["interests"] != nil && !(data["interests"] is [String]) { return nil }
        let depth = data["depth"] as? String ?? "balanced"
        guard ["quick", "balanced", "deep"].contains(depth) else { return nil }
        let minutes = data["minutes"] as? Int ?? 5
        guard (1...30).contains(minutes) else { return nil }
        let interests = data["interests"] as? [String] ?? []
        guard interests.count <= 12, interests.allSatisfy({ $0.count <= 80 }) else { return nil }
        return BriefingProfile(name: name, background: background, region: region,
                               interests: interests.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty },
                               depth: depth, minutes: minutes, perspective: perspective)
    }

    var isValid: Bool {
        name.count <= 80 && background.count <= 240 && region.count <= 120 && perspective.count <= 240 &&
        interests.count <= 12 && interests.allSatisfy { $0.count <= 80 } &&
        ["quick", "balanced", "deep"].contains(depth) && (1...30).contains(minutes)
    }

    func sessionGuidance(stories: [[String: Any]]) -> [String: Any] {
        var seen = Set<String>()
        let allowed = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-")
        let ids = ordered(stories).compactMap { story -> String? in
            guard let id = story["id"] as? String, !id.isEmpty, id.count <= 64,
                  id.unicodeScalars.allSatisfy({ allowed.contains($0) }), seen.insert(id).inserted else { return nil }
            return id
        }
        return ["mode": "personalized", "depth": depth, "minutes": minutes, "order": Array(ids.prefix(20))]
    }

    func ordered(_ stories: [[String: Any]]) -> [[String: Any]] {
        let protected = min(3, stories.count)
        let excluded = Set(["about", "their", "there", "which", "would", "could", "should", "people", "understand", "things", "news", "stories", "world", "today", "want", "more", "work", "interested", "interest", "like", "with", "from", "that", "this", "have"])
        let inputs = interests + [region, background, perspective]
        let terms = Set(inputs.flatMap { value in
            value.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted)
                .filter { $0.count >= 4 && !excluded.contains($0) }
        })
        guard !terms.isEmpty else { return stories }
        let ranked = stories.dropFirst(protected).enumerated().sorted { left, right in
            func score(_ story: [String: Any]) -> Int {
                let content = ["title", "summary", "whyItMatters"].compactMap { story[$0] as? String }.joined(separator: " ").lowercased()
                let words = Set(content.components(separatedBy: CharacterSet.alphanumerics.inverted))
                return terms.intersection(words).count
            }
            let a = score(left.element), b = score(right.element)
            return a == b ? left.offset < right.offset : a > b
        }.map(\.element)
        return Array(stories.prefix(protected)) + ranked
    }
}

@MainActor
final class BriefingPreferences: ObservableObject {
    @Published private(set) var profile: BriefingProfile?
    @Published var error: String?
    private let file: URL?

    init(offline: Bool, folderOverride: URL? = nil) {
        if let folderOverride { file = folderOverride.appendingPathComponent("briefing-profile.json") }
        else if offline { file = nil }
        else { file = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?.appendingPathComponent("BriefingProfile", isDirectory: true).appendingPathComponent("briefing-profile.json") }
        if let file, let data = try? Data(contentsOf: file),
           let decoded = try? JSONDecoder().decode(BriefingProfile.self, from: data), decoded.isValid {
            // A restored profile can arrive without its original filesystem attributes.
            try? Self.excludeFromBackup(file.deletingLastPathComponent())
            try? FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: file.path)
            profile = decoded
        }
    }

    private static func excludeFromBackup(_ directory: URL) throws {
        var excluded = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try excluded.setResourceValues(values)
    }

    func save(_ value: BriefingProfile) -> Bool {
        guard value.isValid else {
            error = "Check the length of your answers and choose a briefing length between 1 and 30 minutes."
            return false
        }
        do {
            if let file {
                let directory = file.deletingLastPathComponent()
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.protectionKey: FileProtectionType.complete])
                try Self.excludeFromBackup(directory)
                try JSONEncoder().encode(value).write(to: file, options: [.atomic, .completeFileProtection])
            }
            profile = value
            error = nil
            return true
        } catch { self.error = "Could not save your preferences on this device."; return false }
    }

    func reset() -> Bool {
        do {
            if let file, FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
            profile = nil
            error = nil
            return true
        } catch { self.error = "Could not delete your preferences."; return false }
    }
}
