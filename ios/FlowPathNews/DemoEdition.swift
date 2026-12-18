#if DEBUG
import Foundation

/// An offline sample for simulator screenshots and UI testing.
/// Stories, publishers, locations and source URLs are fictional.
enum DemoEdition {
    private static let storyIDs = (1...8).map { String(format: "demo-story-%02d", $0) }
    private static let pathIDs = (1...7).map { String(format: "10000000-0000-4000-8000-%012d", $0) }
    private static let graphID = "20000000-0000-4000-8000-000000000001"
    private static let snapshotID = "30000000-0000-4000-8000-000000000001"
    private static let catalogID = "40000000-0000-4000-8000-000000000001"

    private static let examples: [(String, String, String, String, String)] = [
        ("Harbor City tests a neighborhood powered by shared solar energy",
         "A fictional pilot connects rooftop solar and shared batteries across one neighborhood.",
         "If the test succeeds, similar projects could make local power more resilient.",
         "Harbor City Ledger · Demo", "us"),
        ("Riverside library opens a new community learning studio",
         "The fictional library is offering shared space for workshops and local projects.",
         "The program could give more residents access to learning and creative tools.",
         "Riverside Journal · Demo", "us"),
        ("Engineers unveil a quieter, more efficient electric ferry",
         "A fictional demonstration ferry uses a new battery system for short coastal trips.",
         "Cleaner local transport could reduce noise and emissions near busy waterfronts.",
         "Coastal Review · Demo", "global"),
        ("Mountain towns begin a shared water conservation project",
         "Several fictional communities are testing ways to use and store water more efficiently.",
         "The results could inform how small towns prepare for dry seasons.",
         "Mountain Dispatch · Demo", "us"),
        ("Researchers develop recyclable materials for urban gardens",
         "A fictional research team has created reusable panels for small growing spaces.",
         "Lower-cost materials could make neighborhood gardens easier to maintain.",
         "Science Review · Demo", "global"),
        ("New arts center brings creative workshops to the waterfront",
         "A fictional arts center will host classes, performances and open studio days.",
         "The space could give local artists and neighbors more ways to connect.",
         "Harbor City Ledger · Demo", "us"),
        ("Transit agencies explore a simpler regional ticket",
         "A fictional proposal would let riders use one pass across several local services.",
         "A common pass could make trips with multiple connections easier to plan.",
         "Metro News · Demo", "us"),
        ("Schools launch a hands-on climate science exchange",
         "Students in a fictional exchange will compare local weather and conservation projects.",
         "Shared experiments could bring science lessons into students’ communities.",
         "Education Daily · Demo", "global")
    ]

    private static var timestamp: String { ISO8601DateFormatter().string(from: Date()) }
    private static func headline(_ index: Int) -> [String: Any] {
        let item = examples[index]
        return [
            "id": storyIDs[index], "title": item.0, "publisher": item.3,
            "publisherUrl": "https://example.com", "googleNewsUrl": "https://example.com/demo/\(index + 1)",
            "publishedAt": timestamp
        ]
    }
    private static func story(_ index: Int) -> [String: Any] {
        let item = examples[index]
        var story = headline(index)
        story["summary"] = item.1
        story["whyItMatters"] = item.2
        story["scope"] = item.4
        story["headlines"] = [headline(index)]
        story["contextSources"] = [["title": "FairGazette", "url": "https://fairgazette.com/s/demo-story-\(index + 1)"]]
        return story
    }
    private static var metadata: [String: Any] {
        let formatter = ISO8601DateFormatter()
        let now = Date()
        return [
            "fetchedAt": formatter.string(from: now),
            "briefingUpdatedAt": formatter.string(from: now),
            "nextRefreshAt": formatter.string(from: now.addingTimeInterval(300)),
            "reusedBriefing": false, "stale": false, "warning": NSNull(),
            "curated": true, "complete": true
        ]
    }
    static var catalog: [String: Any] {
        var result = metadata
        result["ok"] = true
        var items = examples.indices.map(story)
        if ProcessInfo.processInfo.arguments.contains("-testVoiceScroll") {
            // Leave room after two complete page moves even on the tallest phones.
            items += examples.indices.map { index in
                var copy = story(index)
                copy["id"] = "demo-extra-\(index)"
                return copy
            }
        }
        result["items"] = items
        return result
    }

    private static let titles = [
        "The pilot expands across the city",
        "The neighborhood keeps a smaller system",
        "New storage technology changes the plan",
        "More neighborhoods join the project",
        "The city studies a slower rollout",
        "Households share power during peak hours",
        "Local schools become community energy hubs"
    ]
    private static let summaries = [
        "A successful test could lead other neighborhoods to share solar power and storage.",
        "Residents could continue the pilot while the city gathers more evidence.",
        "New battery options could affect the cost and timing of future projects.",
        "Additional neighborhoods could adapt the model to their own needs.",
        "The city could review costs and reliability before expanding.",
        "Neighbors could coordinate when to store and use locally generated electricity.",
        "Schools could offer shared energy resources and educational programs."
    ]
    private static func path(_ index: Int, depth: Int = 1, parent: String = "root") -> [String: Any] {
        [
            "id": pathIDs[index], "parentId": parent, "depth": depth, "title": titles[index],
            "summary": summaries[index],
            "whyPlausible": "The pilot could provide useful information about how a shared system performs.",
            "keyAssumption": index == 0 ? "Additional neighborhoods can secure funding." :
                index == 1 ? "Residents want to keep the pilot local." : "The project can adapt to new technology.",
            "watchFor": index == 0 ? ["City funding proposals", "Applications from new neighborhoods"] :
                ["Pilot reliability", "Community participation", "Project costs"],
            "lessLikelyIf": "The pilot does not meet the community’s needs.",
            "horizon": depth == 1 ? "Over the next several months" : "After the pilot is reviewed",
            "childIds": [], "status": "ready", "errorMessage": NSNull(), "leafReason": NSNull()
        ]
    }
    private static func selectedPath(_ id: String, parent: String? = nil) -> [String: Any]? {
        guard let index = pathIDs.firstIndex(of: id) else { return nil }
        return index < 3 ? path(index) : path(index, depth: 2, parent: parent ?? pathIDs[0])
    }

    static func display(storyID: String, action: [String: Any]) -> [String: Any] {
        let index = storyIDs.firstIndex(of: storyID) ?? 0
        let selectedStory = story(index)
        let headline = headline(index)
        let currentTime = timestamp
        let sourceID = "demo-source-1"
        let source: [String: Any] = [
            "id": sourceID, "title": "A fictional report about the neighborhood pilot",
            "url": "https://ledger.example/demo/report", "domain": "ledger.example"
        ]
        let utility: [String: Any] = [
            "id": "demo-source-2", "title": "Harbor City Energy · Demo project brief",
            "url": "https://harborenergy.example/demo/storage", "domain": "harborenergy.example"
        ]
        let solar = index == 0
        let summary = solar
            ? "In this fictional pilot, a row of apartment buildings shares power from rooftop panels. At noon, extra electricity flows into a neighborhood battery. After sunset, it helps keep the lights on.\nThe city is tracking how often homes need power from the grid during the evening rush."
            : examples[index].1
        var facts = [["text": examples[index].1, "sourceIds": [sourceID]] as [String: Any]]
        if solar {
            facts.append(["text": "The utility will measure how much stored solar power reaches homes after sunset.",
                          "sourceIds": ["demo-source-2"]])
        }
        let snapshot: [String: Any] = [
            "id": snapshotID, "headline": headline, "capturedAt": currentTime,
            "verificationStatus": "reported", "summary": summary, "facts": facts,
            "uncertainties": [solar ? "The city has yet to publish winter output or the cost per household." : "This is a fictional example."],
            "sources": solar ? [source, utility] : [source]
        ]
        let rootChoices = (0...2).map { path($0) }
        var current: [String: Any]?
        var choices = rootChoices
        var lineage: [[String: Any]] = []
        var comparison: [[String: Any]] = []
        let kind = action["type"] as? String ?? ""
        let parentID = action["parentId"] as? String ?? action["currentNodeId"] as? String
        if kind == "choose_path", let id = action["nodeId"] as? String {
            current = selectedPath(id, parent: parentID)
        } else if kind == "navigate_path", action["target"] as? String == "node",
                  let id = action["nodeId"] as? String {
            current = selectedPath(id, parent: parentID)
        } else if kind == "navigate_path", action["target"] as? String == "parent",
                  let id = action["currentNodeId"] as? String, pathIDs.dropFirst(3).contains(id) {
            current = selectedPath(action["parentId"] as? String ?? pathIDs[0])
        } else if kind == "compare_paths" {
            let ids = action["nodeIds"] as? [String] ?? Array(pathIDs.prefix(3))
            comparison = ids.compactMap { selectedPath($0) }.map { ["node": $0, "lineage": []] }
        }
        if let current {
            let depth = current["depth"] as? Int ?? 1
            if depth > 1, let parent = selectedPath(current["parentId"] as? String ?? pathIDs[0]) { lineage.append(parent) }
            lineage.append(current)
            choices = depth == 1 ? (3...5).map { path($0, depth: 2, parent: current["id"] as? String ?? pathIDs[0]) } : []
        }
        let exploration: [String: Any] = [
            "kind": "exploration", "headline": headline, "graphId": graphID, "snapshot": snapshot,
            "currentNode": current ?? NSNull(), "lineage": lineage, "choices": choices,
            "comparison": comparison, "visitedPaths": [],
            "limits": ["callsUsed": 0, "maxCalls": 10, "nodesUsed": 6, "maxNodes": 64, "maxDepth": 5]
        ]
        let insight: [String: Any]? = ProcessInfo.processInfo.arguments.contains("-demoInsight") ? [
            "title": "What might happen next?",
            "summary": "In this fictional pilot, the first winter could decide whether Harbor City brings shared solar to more homes.",
            "points": ["If batteries cover the evening rush, the city could invite a second neighborhood to join.",
                       "If homes still draw heavily from the grid after sunset, the team may need more storage."],
            "assumptions": ["Residents keep sharing the electricity their rooftops generate."],
            "signals": ["Winter power bills and the next city budget vote."]
        ] : nil
        let series: [String: Any]? = ProcessInfo.processInfo.arguments.contains("-demoSeries") ? [
            "kind": "web_research", "status": "supported", "annual": true,
            "question": "Compare pilot budgets", "findings": (2010...2019).map { year in
                ["text": "\(year) — The fictional pilot had a budget of \(year - 2000) million dollars."]
            }
        ] : nil
        return [
            "headline": headline, "exploration": exploration, "research": series ?? NSNull(), "insight": insight ?? NSNull(),
            "view": "exploration", "revision": 1, "stories": examples.indices.map(story),
            "storyPreview": selectedStory, "storyCatalog": metadata, "storyCatalogId": catalogID,
            "spotlightStoryId": NSNull(), "spotlightPathId": NSNull(), "pendingPathId": NSNull()
        ]
    }
}
#endif
