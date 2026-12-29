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
        return ["mode": "personalized", "depth": depth, "minutes": minutes, "order": Array(ids.prefix(30))]
    }

    // Keep matching and weights in sync with lib/briefing-profile.ts. No profile text leaves this device.
    private static let excluded = Set("about their there which would could should people understand things news stories world today want more work interested interest like with from that this have live living based city region".components(separatedBy: " "))
    private static let topicFamilies: [[String]] = [
        "actor acting film films filmmaker cinema movie movies theater theatre entertainment streaming hollywood",
        "artist art arts museum museums gallery galleries cultural culture",
        "musician music musicians concert concerts recording orchestra",
        "teacher teachers teaching education school schools classroom student students university college",
        "doctor doctors nurse nurses nursing physician medical medicine healthcare hospital hospitals patient patients",
        "developer developers programmer programming coding software technology tech computing cybersecurity ai",
        "scientist scientists science scientific research researcher researchers laboratory discovery",
        "engineer engineers engineering infrastructure construction transit transportation",
        "lawyer lawyers attorney attorneys legal law court courts judicial litigation",
        "entrepreneur entrepreneurs business startup startups retail commerce",
        "finance financial banking banker banks economy economic markets investment investor investors",
        "housing rent rents rental renter renters mortgage mortgages property realtor realtors",
        "climate environment environmental renewable renewables energy solar wind emissions",
        "journalist journalists journalism media newspaper newspapers publishing publisher publishers",
        "chef chefs cooking restaurant restaurants food agriculture farming farmer farmers"
    ].map { $0.components(separatedBy: " ") }
    private static let metroAliases: [[String]] = [["nyc", "new york", "new york city", "brooklyn", "queens", "manhattan", "bronx", "staten island"], ["san francisco", "sf", "bay area", "oakland", "san jose"], ["los angeles", "hollywood", "long beach"], ["washington dc", "washington d c", "district of columbia"], ["boston", "cambridge massachusetts"]]

    private static func normalized(_ text: String) -> String {
        text.lowercased().components(separatedBy: CharacterSet.alphanumerics.inverted).filter { !$0.isEmpty }.joined(separator: " ")
    }

    private static func contains(_ text: String, _ phrase: String) -> Bool {
        (" " + text + " ").contains(" " + normalized(phrase) + " ")
    }

    private static func affinity(_ preference: String, _ content: String) -> Int {
        let value = normalized(preference)
        let terms = Set(value.components(separatedBy: " ").filter {
            ($0.count >= 4 || ["ai", "vr", "ux"].contains($0)) && !excluded.contains($0)
        })
        let direct = terms.filter { contains(content, $0) }.count
        let related = topicFamilies.filter { family in
            family.contains { contains(value, $0) } && family.contains { contains(content, $0) }
        }.count
        return min(3, direct * 2 + related)
    }

    private static func localMatch(_ region: String, _ content: String) -> Bool {
        let places = region.components(separatedBy: CharacterSet(charactersIn: ",;")).map(normalized).filter { $0.count >= 3 }
        let aliases = metroAliases.filter { group in group.contains { place in places.contains { contains($0, place) } } }
        return (places + aliases.flatMap { $0 }.filter { $0.count >= 3 }).contains { contains(content, $0) }
    }

    func ordered(_ stories: [[String: Any]]) -> [[String: Any]] {
        let protected = min(3, stories.count)
        func score(_ story: [String: Any]) -> Int {
            let content = Self.normalized(["title", "summary", "whyItMatters"].compactMap { story[$0] as? String }.joined(separator: " "))
            return (Self.localMatch(region, content) ? 24 : 0)
                + Self.affinity(interests.joined(separator: " "), content) * 4
                + Self.affinity(background, content) * 3
                + Self.affinity(perspective, content)
        }
        let scored: [(story: [String: Any], index: Int, score: Int)] = stories.dropFirst(protected).enumerated().map {
            (story: $0.element, index: $0.offset, score: score($0.element))
        }
        let ranked = scored.sorted { left, right in
            left.score == right.score ? left.index < right.index : left.score > right.score
        }.map { $0.story }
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
