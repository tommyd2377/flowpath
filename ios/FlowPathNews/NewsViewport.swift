import SwiftUI
import FlowPathKit
import UIKit

// SwiftUI's scrollTo aligns an identified view and cannot move by a viewport
// fraction inside a long section. Keep a reference to the owning scroll view
// so ordinary up/down commands can move by a useful, measurable distance.
private struct ScrollViewAccessor: UIViewRepresentable {
    @Binding var scrollView: UIScrollView?

    func makeUIView(context: Context) -> UIView { UIView(frame: .zero) }

    func updateUIView(_ view: UIView, context: Context) {
        DispatchQueue.main.async {
            var ancestor = view.superview
            while let current = ancestor {
                if let owner = current as? UIScrollView {
                    if scrollView !== owner { scrollView = owner }
                    return
                }
                ancestor = current.superview
            }
        }
    }
}

private let newsSections = ["stories", "StoryOverview", "ConversationInsight", "ResearchUpdate", "EvidencePanel", "ContextNote"]
private let visibleTextSections = ["StoryTitle": "StoryOverview", "StoryParagraph": "StoryOverview",
                                   "InsightTitle": "ConversationInsight", "InsightParagraph": "ConversationInsight",
                                   "ResearchTitle": "ResearchUpdate", "ResearchParagraph": "ResearchUpdate"]

private struct NewsNavigationState: Equatable {
    let view: String
    let storyID: String?
    init(_ display: [String: Any]) {
        let headline = display["headline"] as? [String: Any]
        view = display["view"] as? String ?? "stories"
        storyID = headline?["id"] as? String
    }
}

struct NewsViewport<Content: View>: View {
    @Environment(\.newsTheme) private var theme
    let display: [String: Any]
    let stories: [[String: Any]]
    let busy: Bool
    let voiceActive: Bool
    let speechRevision: Int
    let request: [String: Any]?
    let report: ([String: Any]) -> Void
    let onBrowse: () -> Void
    let onBack: () -> Void
    let content: (Bool) -> Content

    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var briefingAnchors: [ContentAnchor] = []
    @State private var storyAnchors: [ContentAnchor] = []
    @State private var answerAnchors: [ContentAnchor] = []
    @State private var sourcesAnchors: [ContentAnchor] = []
    @State private var showAnswer = false
    @State private var showSources = false
    @State private var turning = false
    @State private var switchingPage = false
    private var transitioning: Bool { switchingPage || turning }
    private var panel: Int { showSources ? 2 : (showAnswer ? 1 : 0) }
    private var readingStory: Bool { latestDisplay["view"] as? String == "exploration" }
    private var anchors: [ContentAnchor] { readingStory ? (showSources ? sourcesAnchors : (showAnswer ? answerAnchors : storyAnchors)) : briefingAnchors }
    private var scrollView: UIScrollView? { readingStory ? (showSources ? sourcesScrollView : (showAnswer ? answerScrollView : storyScrollView)) : briefingScrollView }
    @State private var size: CGSize = .zero
    @State private var briefingScrollView: UIScrollView?
    @State private var storyScrollView: UIScrollView?
    @State private var answerScrollView: UIScrollView?
    @State private var sourcesScrollView: UIScrollView?
    @State private var sequence = 0
    @State private var lastObservation = ""
    @State private var lastRequestID = ""
    @State private var touchRevision = 0
    @State private var highlightedID: String?
    @State private var latestDisplay: [String: Any] = [:]
    @State private var latestBusy = false
    @State private var latestSceneActive = true
    @State private var automaticScroll: Task<Void, Never>?
    @State private var commandScrolling = false
    #if DEBUG
    @State private var debugSectionScrolled = false
    @State private var debugScrollRequestID = ""
    @State private var debugScrollStatus = "ready:0"
    #endif

    init(display: [String: Any], stories: [[String: Any]], busy: Bool, voiceActive: Bool, speechRevision: Int = 0,
         request: [String: Any]?, report: @escaping ([String: Any]) -> Void,
         onBrowse: @escaping () -> Void, onBack: @escaping () -> Void,
         @ViewBuilder content: @escaping (Bool) -> Content) {
        self.display = display
        self.stories = stories
        self.busy = busy
        self.voiceActive = voiceActive
        self.speechRevision = speechRevision
        self.request = request
        self.report = report
        self.onBrowse = onBrowse
        self.onBack = onBack
        self.content = content
    }

    private var contextKey: String { contextKeyForDisplay(latestDisplay) }

    private func isVisible(_ anchor: ContentAnchor, fully: Bool = false) -> Bool {
        anchor.isVisible(in: size, fully: fully)
    }

    private func snapshot() -> [String: Any] {
        let cards = anchors.filter { $0.kind == "story" }
        let paths = anchors.filter { $0.kind == "path" }
        let sections = anchors.filter { newsSections.contains($0.kind) }
        // The other face is reachable by voice, but none of its text is visible.
        let available = !readingStory ? ["stories"] : newsSections.filter { kind in
            storyAnchors.contains { $0.kind == kind } || answerAnchors.contains { $0.kind == kind } || sourcesAnchors.contains { $0.kind == kind }
        }
        let visibleSections = sections.filter { isVisible($0) }
        let view = (latestDisplay["view"] as? String) == "exploration" ? "exploration" : "stories"
        let top = anchors.first { $0.kind == "_top" }?.frame.minY ?? 0
        let bottom = anchors.first { $0.kind == "_bottom" }?.frame.maxY ?? size.height
        let primary = visibleSections.max { a, b in
            min(a.frame.maxY, size.height) - max(a.frame.minY, 0) < min(b.frame.maxY, size.height) - max(b.frame.minY, 0)
        }?.kind
        let visiblePaths = paths.filter { isVisible($0) }
        let focusedPath = visiblePaths.first { $0.id == latestDisplay["spotlightPathId"] as? String }?.id
        let focusedStory = cards.first { $0.expanded && isVisible($0) && $0.id == latestDisplay["spotlightStoryId"] as? String }?.id
        var output: [String: Any] = [
            "contextKey": contextKey, "view": view,
            "width": max(1, min(30000, Int(size.width.rounded()))),
            "height": max(1, min(30000, Int(size.height.rounded()))),
            "scrollY": max(0, Int((-top).rounded())), "atTop": top >= -2,
            "atBottom": bottom <= size.height + 2, "hidden": !latestSceneActive,
            "visibleStoryIds": Array(cards.filter { isVisible($0) }.map(\.id).prefix(20)),
            "fullyVisibleStoryIds": Array(cards.filter { isVisible($0, fully: true) }.map(\.id).prefix(20)),
            "visiblePathIds": Array(visiblePaths.map(\.id).prefix(6)),
            "fullyVisiblePathIds": Array(paths.filter { isVisible($0, fully: true) }.map(\.id).prefix(6)),
            "expandedPathIds": Array(visiblePaths.filter(\.expanded).map(\.id).prefix(6)),
            "focusedStoryId": focusedStory as Any? ?? NSNull(),
            "focusedPathId": focusedPath as Any? ?? NSNull(),
            "primarySection": primary as Any? ?? NSNull(), "busy": latestBusy,
            "visibleSections": Array(visibleSections.map(\.kind).prefix(10)),
            "availableSections": available
        ]
        if view == "stories" {
            output["storyCatalogId"] = latestDisplay["storyCatalogId"] as? String
            output["renderedStoryIds"] = Array(cards.map(\.id).prefix(20))
        }
        // Text is sent only when the complete anchored element is visible. This
        // avoids claiming that an offscreen portion of a long section was read.
        var details: [[String: Any]] = []
        for item in anchors where !item.text.isEmpty && isVisible(item, fully: true) {
            let section: String?
            if item.kind == "story", view == "stories" {
                section = "stories"
            } else if let parentSection = visibleTextSections[item.kind] {
                section = parentSection
            } else if anchors.contains(where: { visibleTextSections[$0.kind] == item.kind }) {
                // Child anchors report only the title and paragraphs on screen.
                continue
            } else if newsSections.contains(item.kind) {
                section = item.kind
            } else if item.kind == "path" || item.kind == "source" {
                section = sections.first { $0.frame.contains(item.frame) }?.kind
            } else {
                section = nil
            }
            guard let section else { continue }
            var detail: [String: Any] = [
                "section": section, "kind": item.kind == "source" ? "source" : "text",
                "text": String(item.text.prefix(600))
            ]
            if item.kind == "story" { detail["storyId"] = item.id }
            if item.kind == "path", UUID(uuidString: item.id) != nil { detail["pathId"] = item.id }
            if item.kind == "source", !item.id.isEmpty { detail["sourceIds"] = [String(item.id.prefix(120))] }
            let trial = details + [detail]
            guard trial.count <= 20, let bytes = try? JSONSerialization.data(withJSONObject: trial),
                  let serialized = String(data: bytes, encoding: .utf8),
                  let outer = try? JSONSerialization.data(withJSONObject: [serialized]), outer.count <= 12000 else { break }
            details = trial
        }
        output["visibleContent"] = details
        return output
    }

    private var observationKey: String {
        guard voiceActive, !transitioning else { return "" }
        let state = snapshot()
        guard JSONSerialization.isValidJSONObject(state),
              let data = try? JSONSerialization.data(withJSONObject: state, options: [.sortedKeys]),
              let value = String(data: data, encoding: .utf8) else { return "" }
        return "\(voiceActive):\(value)"
    }

    private func emitObservation(force: Bool = false) {
        guard voiceActive, !transitioning, latestSceneActive, contextKey == contextKeyForDisplay(display), size.width > 0, size.height > 0 else { return }
        let key = observationKey
        guard force || key != lastObservation else { return }
        lastObservation = key
        sequence += 1
        report(["type": "observation", "sequence": sequence, "screen": snapshot()])
    }

    private func emit(_ id: String, outcome: String) {
        let screen = snapshot()
        #if DEBUG
        if id == debugScrollRequestID {
            debugScrollStatus = "\(outcome):\(screen["scrollY"] as? Int ?? 0)"
        }
        #endif
        report(["requestId": id, "outcome": outcome, "screen": screen])
    }

    private func scroll(_ id: String, using proxy: ScrollViewProxy, anchor: UnitPoint = .top) {
        if reduceMotion { proxy.scrollTo(id, anchor: anchor) }
        else { withAnimation(.easeInOut(duration: 0.25)) { proxy.scrollTo(id, anchor: anchor) } }
    }

    private func cancelAutomaticScroll() {
        automaticScroll?.cancel()
        automaticScroll = nil
        if commandScrolling, let scrollView {
            scrollView.setContentOffset(scrollView.contentOffset, animated: false)
        }
        commandScrolling = false
    }

    // Wait for the new section to be laid out. Touching the scroll view or
    // receiving a voice navigation command cancels the pending movement.
    private func showSection(_ kind: String, id: String?, using proxy: ScrollViewProxy) {
        cancelAutomaticScroll()
        let initialTouch = touchRevision
        automaticScroll = Task { @MainActor in
            for _ in 0..<40 {
                try? await Task.sleep(for: .milliseconds(50))
                guard !Task.isCancelled, initialTouch == touchRevision, latestSceneActive,
                      scrollView?.isTracking != true else { return }
                if let destination = anchors.first(where: { $0.kind == kind && (id == nil || $0.id == id) }) {
                    scroll(destination.scrollID, using: proxy)
                    return
                }
            }
        }
    }

    #if DEBUG
    private func debugScroll(_ direction: String, section: String? = nil, using proxy: ScrollViewProxy) {
        let id = UUID().uuidString
        debugScrollRequestID = id
        debugScrollStatus = "working:0"
        var scroll = ["direction": direction]
        scroll["section"] = section
        let command: [String: Any] = ["requestId": id, "contextKey": contextKey, "scroll": scroll]
        Task { await handle(command, using: proxy) }
    }

    private func showDebugSectionIfAvailable(using proxy: ScrollViewProxy) {
        let args = ProcessInfo.processInfo.arguments
        guard !debugSectionScrolled, args.contains("-offline"),
              let index = args.firstIndex(of: "-section"), args.indices.contains(index + 1) else { return }
        let section = args[index + 1]
        guard ["ConversationInsight", "EvidencePanel"].contains(section),
              anchors.contains(where: { $0.kind == section }) else { return }
        debugSectionScrolled = true
        showSection(section, id: nil, using: proxy)
    }
    #endif

    private func handle(_ command: [String: Any], using proxy: ScrollViewProxy) async {
        guard let id = command["requestId"] as? String, UUID(uuidString: id) != nil,
              id != lastRequestID else { return }
        if command["scroll"] != nil || command["detail"] != nil { cancelAutomaticScroll() }
        lastRequestID = id
        let expectedContext = command["contextKey"] as? String ?? ""
        let startingTouch = touchRevision
        try? await Task.sleep(for: .milliseconds(80))
        guard !Task.isCancelled else { return }
        guard expectedContext == contextKey else { emit(id, outcome: "view_changed"); return }
        guard latestSceneActive else { emit(id, outcome: "hidden"); return }
        if let scroll = command["scroll"] as? [String: Any], scroll["direction"] as? String == "section",
           let target = scroll["section"] as? String {
            let sources = target == "EvidencePanel"
            let next = ["ConversationInsight", "ResearchUpdate"].contains(target)
            if (next || sources || ["StoryOverview", "ContextNote"].contains(target)), (sources != showSources || (!sources && next != showAnswer)) {
                guard startingTouch == touchRevision else { emit(id, outcome: "interrupted"); return }
                showSources = sources
                if !sources { showAnswer = next }
                // Give the carousel time to start its turn before checking the new face.
                try? await Task.sleep(for: .milliseconds(80))
            }
        }
        // A screen receipt should describe the face that actually settled.
        for _ in 0..<24 {
            if !transitioning { break }
            try? await Task.sleep(for: .milliseconds(50))
            guard !Task.isCancelled else { return }
        }
        guard !Task.isCancelled, id == lastRequestID else { return }
        guard latestSceneActive else { emit(id, outcome: "hidden"); return }
        guard expectedContext == contextKey else { emit(id, outcome: "view_changed"); return }
        guard !transitioning, startingTouch == touchRevision else { emit(id, outcome: "interrupted"); return }
        if let detail = command["detail"] as? [String: Any],
           let section = detail["section"] as? String, let phrase = detail["phrase"] as? String {
            let matches = anchors.filter {
                ($0.kind == section || visibleTextSections[$0.kind] == section)
                    && isVisible($0, fully: true) && $0.text.contains(phrase)
            }
            let childMatches = matches.filter { visibleTextSections[$0.kind] == section }
            let candidates = childMatches.isEmpty ? matches : childMatches
            guard candidates.count == 1, let match = candidates.first else {
                emit(id, outcome: "section_unavailable"); return
            }
            highlightedID = match.scrollID
            try? await Task.sleep(for: .milliseconds(100))
            guard !Task.isCancelled else { return }
            guard latestSceneActive else { highlightedID = nil; emit(id, outcome: "hidden"); return }
            guard expectedContext == contextKey else { highlightedID = nil; emit(id, outcome: "view_changed"); return }
            emit(id, outcome: "ok")
            let currentHighlight = match.scrollID
            Task { @MainActor in
                try? await Task.sleep(for: .seconds(6))
                if highlightedID == currentHighlight { highlightedID = nil }
            }
            return
        }
        if let catalog = command["catalog"] as? [String: Any],
           let catalogID = catalog["id"] as? String, let ids = catalog["storyIds"] as? [String], let first = ids.first {
            if let top = anchors.first(where: { $0.kind == "story" && $0.id == first }), !isVisible(top) {
                scroll(top.scrollID, using: proxy)
            }
            for _ in 0..<30 {
                guard !Task.isCancelled else { return }
                guard latestSceneActive else { emit(id, outcome: "hidden"); return }
                guard expectedContext == contextKey, latestDisplay["storyCatalogId"] as? String == catalogID else { emit(id, outcome: "view_changed"); return }
                guard startingTouch == touchRevision else { emit(id, outcome: "interrupted"); return }
                let cards = anchors.filter { $0.kind == "story" }
                if cards.map(\.id) == ids, let target = cards.first(where: { $0.id == first }), isVisible(target) {
                    emit(id, outcome: "ok"); return
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
            emit(id, outcome: "section_unavailable"); return
        }
        if let pathID = command["pathId"] as? String {
            for _ in 0..<30 {
                guard !Task.isCancelled else { return }
                guard latestSceneActive else { emit(id, outcome: "hidden"); return }
                guard expectedContext == contextKey, latestDisplay["spotlightPathId"] as? String == pathID else { emit(id, outcome: "view_changed"); return }
                guard startingTouch == touchRevision else { emit(id, outcome: "interrupted"); return }
                if let target = anchors.first(where: { $0.kind == "path" && $0.id == pathID && $0.expanded }), isVisible(target) {
                    emit(id, outcome: "ok"); return
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
            emit(id, outcome: "section_unavailable"); return
        }
        guard let spec = command["scroll"] as? [String: Any], let direction = spec["direction"] as? String else {
            // A return can arrive in the same frame as its display update.
            // Wait until the scroll view has replaced the article with cards.
            if latestDisplay["view"] as? String == "stories" {
                for _ in 0..<15 {
                    guard !Task.isCancelled else { return }
                    guard expectedContext == contextKey else { emit(id, outcome: "view_changed"); return }
                    if anchors.contains(where: { $0.kind == "story" && isVisible($0) }) { break }
                    try? await Task.sleep(for: .milliseconds(50))
                }
                guard latestSceneActive, anchors.contains(where: { $0.kind == "story" && isVisible($0) }) else {
                    emit(id, outcome: "section_unavailable"); return
                }
            }
            if latestDisplay["view"] as? String == "exploration" {
                let headline = latestDisplay["headline"] as? [String: Any]
                let storyID = headline?["id"] as? String
                for _ in 0..<30 {
                    guard !Task.isCancelled, id == lastRequestID else { return }
                    guard latestSceneActive else { emit(id, outcome: "hidden"); return }
                    guard expectedContext == contextKey, contextKey == contextKeyForDisplay(display) else { emit(id, outcome: "view_changed"); return }
                    guard startingTouch == touchRevision else { emit(id, outcome: "interrupted"); return }
                    let expected = showSources ? ["EvidencePanel"] : (showAnswer ? ["ConversationInsight", "ResearchUpdate"] : ["StoryOverview"])
                    if let storyID, anchors.contains(where: { expected.contains($0.kind) && $0.id == storyID && isVisible($0) }) {
                        emit(id, outcome: "ok"); return
                    }
                    try? await Task.sleep(for: .milliseconds(50))
                }
                emit(id, outcome: "section_unavailable"); return
            }
            emit(id, outcome: "ok"); return
        }
        if ["down", "up", "top", "bottom"].contains(direction) {
            guard let scrollView, scrollView.bounds.height > 0 else {
                emit(id, outcome: "section_unavailable"); return
            }
            let initial = scrollView.contentOffset
            let minY = -scrollView.adjustedContentInset.top
            let maxY = max(minY, scrollView.contentSize.height - scrollView.bounds.height + scrollView.adjustedContentInset.bottom)
            let requested = initial.y + (direction == "down" ? 1 : -1) * scrollView.bounds.height * 0.85
            let destination = direction == "top" ? minY : direction == "bottom" ? maxY : min(max(requested, minY), maxY)
            guard abs(destination - initial.y) > 1 else { emit(id, outcome: "boundary"); return }
            commandScrolling = true
            let steps = reduceMotion ? 1 : 12
            for step in 1...steps {
                guard !Task.isCancelled, id == lastRequestID else { commandScrolling = false; return }
                guard latestSceneActive else { commandScrolling = false; emit(id, outcome: "hidden"); return }
                guard expectedContext == contextKey, contextKey == contextKeyForDisplay(display) else {
                    commandScrolling = false; emit(id, outcome: "view_changed"); return
                }
                guard startingTouch == touchRevision, !scrollView.isTracking, !scrollView.isDragging,
                      self.scrollView === scrollView, scrollView.window != nil else {
                    commandScrolling = false; emit(id, outcome: "interrupted"); return
                }
                let progress = CGFloat(step) / CGFloat(steps)
                let eased = progress * progress * (3 - 2 * progress)
                scrollView.setContentOffset(CGPoint(x: initial.x, y: initial.y + (destination - initial.y) * eased), animated: false)
                if !reduceMotion { try? await Task.sleep(for: .milliseconds(20)) }
            }
            try? await Task.sleep(for: .milliseconds(100))
            guard !Task.isCancelled, id == lastRequestID else { commandScrolling = false; return }
            guard latestSceneActive else { commandScrolling = false; emit(id, outcome: "hidden"); return }
            guard expectedContext == contextKey, contextKey == contextKeyForDisplay(display) else {
                commandScrolling = false; emit(id, outcome: "view_changed"); return
            }
            guard startingTouch == touchRevision, !scrollView.isTracking, !scrollView.isDragging,
                  self.scrollView === scrollView, scrollView.window != nil else {
                commandScrolling = false; emit(id, outcome: "interrupted"); return
            }
            if abs(scrollView.contentOffset.y - destination) > 2 {
                let currentMin = -scrollView.adjustedContentInset.top
                let currentMax = max(currentMin, scrollView.contentSize.height - scrollView.bounds.height + scrollView.adjustedContentInset.bottom)
                let corrected = min(max(destination, currentMin), currentMax)
                scrollView.setContentOffset(CGPoint(x: initial.x, y: corrected), animated: false)
                try? await Task.sleep(for: .milliseconds(100))
            }
            commandScrolling = false
            guard !Task.isCancelled, id == lastRequestID else { return }
            guard latestSceneActive else { emit(id, outcome: "hidden"); return }
            guard expectedContext == contextKey, contextKey == contextKeyForDisplay(display) else { emit(id, outcome: "view_changed"); return }
            guard startingTouch == touchRevision, !scrollView.isTracking, !scrollView.isDragging,
                  self.scrollView === scrollView, scrollView.window != nil else { emit(id, outcome: "interrupted"); return }
            let movement = scrollView.contentOffset.y - initial.y
            let expected = destination - initial.y
            let tolerance = direction == "top" || direction == "bottom" ? 2 : max(2, abs(expected) * 0.1)
            let progressed = movement * expected > 0 && abs(movement - expected) <= tolerance
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            SessionDiagnostics.shared.record(.result, fields: [
                "event": "measured scroll", "requestId": id, "direction": direction,
                "before": String(Int(initial.y.rounded())), "after": String(Int(scrollView.contentOffset.y.rounded())),
                "distance": String(Int(movement.rounded())), "result": progressed ? "ok" : "interrupted"
            ])
            #endif
            emit(id, outcome: progressed ? "ok" : "interrupted")
            return
        }
        // The new face can finish animating before SwiftUI delivers its layout.
        // Wait for this article's measurements, never those of a previous face.
        if direction == "section", let section = spec["section"] as? String,
           ["StoryOverview", "ConversationInsight", "ResearchUpdate", "EvidencePanel"].contains(section),
           let storyID = NewsNavigationState(latestDisplay).storyID {
            for _ in 0..<20 {
                guard !Task.isCancelled, id == lastRequestID else { return }
                guard latestSceneActive else { emit(id, outcome: "hidden"); return }
                guard expectedContext == contextKey else { emit(id, outcome: "view_changed"); return }
                guard startingTouch == touchRevision else { emit(id, outcome: "interrupted"); return }
                if !turning && anchors.contains(where: { $0.kind == section && $0.id == storyID && $0.frame.height > 0 }) { break }
                try? await Task.sleep(for: .milliseconds(50))
            }
            guard !turning, anchors.contains(where: { $0.kind == section && $0.id == storyID && $0.frame.height > 0 }) else {
                emit(id, outcome: "section_unavailable"); return
            }
        }
        let candidates = anchors.filter { (latestDisplay["view"] as? String) == "exploration" ? newsSections.contains($0.kind) : $0.kind == "story" }
            .sorted { $0.frame.minY < $1.frame.minY }
        var target: ContentAnchor?
        switch direction {
        case "section": target = anchors.first { $0.kind == spec["section"] as? String }
        case "next_section": target = candidates.first { $0.frame.minY > 24 }
        case "previous_section": target = candidates.last { $0.frame.minY < -24 }
        default: break
        }
        guard let destination = target else { emit(id, outcome: direction == "section" ? "section_unavailable" : "boundary"); return }
        scroll(destination.scrollID, using: proxy)
        try? await Task.sleep(for: .milliseconds(reduceMotion ? 100 : 450))
        guard !Task.isCancelled else { return }
        guard latestSceneActive else { emit(id, outcome: "hidden"); return }
        guard expectedContext == contextKey else { emit(id, outcome: "view_changed"); return }
        guard startingTouch == touchRevision else { emit(id, outcome: "interrupted"); return }
        let current = anchors.first { $0.scrollID == destination.scrollID }
        emit(id, outcome: current.map { isVisible($0) } == true ? "ok" : "interrupted")
    }

    private func page(_ answer: Bool, briefing: Bool = false, sources: Bool = false, using proxy: ScrollViewProxy) -> some View {
        let owner = briefing ? $briefingScrollView : (sources ? $sourcesScrollView : (answer ? $answerScrollView : $storyScrollView))
        return ScrollView {
            VStack(spacing: 0) {
                Color.clear.frame(height: 1).contentAnchor("_top", id: briefing ? "briefing-top" : (sources ? "sources-top" : (answer ? "answer-top" : "top")))
                content(answer).environment(\.sourcesPage, sources)
                Color.clear.frame(height: 1).contentAnchor("_bottom", id: briefing ? "briefing-bottom" : (sources ? "sources-bottom" : (answer ? "answer-bottom" : "bottom")))
            }
            .background(ScrollViewAccessor(scrollView: owner)
                .frame(width: 0, height: 0))
        }
        .environment(\.contentHighlight, highlightedID)
        .coordinateSpace(name: "flowViewport")
        .simultaneousGesture(DragGesture(minimumDistance: 2).onChanged { drag in
            touchRevision += 1
            if abs(drag.translation.height) >= 16 { onBrowse() }
            cancelAutomaticScroll()
        })
        .onPreferenceChange(ContentAnchorKey.self) { value in
            // The outgoing list can still publish measurements after the article
            // mounts. Never let it replace the Story face's geometry, or vice versa.
            if briefing { briefingAnchors = value }
            else if sources { sourcesAnchors = value }
            else if answer { answerAnchors = value }
            else { storyAnchors = value }
            #if DEBUG
            if showSources == sources && (sources || showAnswer == answer) { showDebugSectionIfAvailable(using: proxy) }
            #endif
        }
    }

    private var backControl: some View {
        Button(action: onBack) {
            Label("All stories", systemImage: "arrow.left")
                .font(.subheadline.weight(.medium))
                .frame(minHeight: 44)
        }
        .foregroundStyle(theme.accent)
        .accessibilityHint("Return to the news briefing")
    }

    private func panelPicker(hasAnswer: Bool) -> some View {
        Picker("Story view", selection: Binding(get: { panel }, set: { next in
            touchRevision += 1
            cancelAutomaticScroll()
            showSources = next == 2
            if next != 2 { showAnswer = next == 1 }
        })) {
            Text("Story").tag(0)
            if hasAnswer { Text("Answer").tag(1) }
            Text("Sources").tag(2)
        }
        .pickerStyle(.segmented)
        .frame(minHeight: 44)
    }

    private func storyControls(hasAnswer: Bool) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack {
                backControl.fixedSize()
                Spacer(minLength: 12)
                panelPicker(hasAnswer: hasAnswer).frame(width: 225)
            }.fixedSize(horizontal: true, vertical: false)
            VStack(alignment: .leading, spacing: 0) {
                backControl
                panelPicker(hasAnswer: hasAnswer)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
    }

    var body: some View {
        let detail = display["view"] as? String == "exploration"
        let key = followUpKey(display)
        return VStack(spacing: 0) {
            if detail {
                storyControls(hasAnswer: !key.isEmpty)
                    .transition(reduceMotion ? .identity : .move(edge: .trailing).combined(with: .opacity))
            }
            viewport(detail: detail, key: key)
                // Measure the list and story panels to the screen edge. Their
                // content padding keeps the final item above the home indicator.
                .ignoresSafeArea(.container, edges: .bottom)
        }
        // Both pages are mounted during the slide. Wait to confirm the new screen
        // to voice, cancelling the previous wait if the reader navigates again.
        .onChange(of: detail) { _, _ in switchingPage = !reduceMotion }
        .task(id: detail) {
            guard !reduceMotion else { switchingPage = false; return }
            try? await Task.sleep(for: .seconds(newsPageDuration))
            if !Task.isCancelled { switchingPage = false }
        }
    }

    private func viewport(detail: Bool, key: String) -> some View {
        GeometryReader { geometry in
            ScrollViewReader { proxy in
                ZStack {
                    if detail {
                        PanelCarousel(selection: panel, turning: $turning) {
                            page(false, using: proxy)
                        } second: {
                            if !key.isEmpty { page(true, using: proxy).id(key) }
                        } third: {
                            page(false, sources: true, using: proxy)
                        }
                        .background(Color.ink)
                        .transition(reduceMotion ? .identity : .move(edge: .trailing))
                        .zIndex(1)
                    } else {
                        page(false, briefing: true, using: proxy)
                            .transition(reduceMotion ? .identity : .offset(x: -geometry.size.width * 0.25).combined(with: .opacity))
                    }
                }
                .clipped()
                .onAppear {
                    size = geometry.size
                    latestDisplay = display
                    latestBusy = busy
                    latestSceneActive = scenePhase == .active
                }
                .onChange(of: geometry.size) { _, value in size = value }
                .onChange(of: busy) { _, value in latestBusy = value }
                .onChange(of: scenePhase) { _, value in
                    latestSceneActive = value == .active
                    if latestSceneActive { emitObservation(force: true) }
                    else { cancelAutomaticScroll() }
                }
                .onChange(of: contextKeyForDisplay(display)) { _, _ in
                    cancelAutomaticScroll()
                    latestDisplay = display
                }
                .onChange(of: NewsNavigationState(display)) { old, new in
                    latestDisplay = display
                    guard new.view == "exploration" else {
                        if old.view != new.view { showSection("_top", id: "briefing-top", using: proxy) }
                        return
                    }
                    if old.storyID != new.storyID || old.view != new.view {
                        showSources = false
                        showSection("_top", id: "top", using: proxy)
                    }
                }
                .onChange(of: display["storyCatalogId"] as? String) { _, _ in latestDisplay = display }
                .onChange(of: display["spotlightStoryId"] as? String, initial: true) { _, value in
                    latestDisplay = display
                    if let value {
                        // Follow a new story cue independently of when audio playback begins.
                        showSection("story", id: value, using: proxy)
                    }
                }
                .onChange(of: display["spotlightPathId"] as? String) { _, value in
                    latestDisplay = display
                    if let value {
                        cancelAutomaticScroll()
                        scroll("flow:path:\(value)", using: proxy)
                    }
                }
                .onChange(of: key, initial: true) { previous, next in
                    latestDisplay = display
                    if next.isEmpty {
                        answerAnchors = []
                        answerScrollView = nil
                    } else {
                        cancelAutomaticScroll()
                    }
                    showAnswer = !next.isEmpty
                    if !next.isEmpty && next != previous { showSources = false }
                    #if DEBUG
                    let args = ProcessInfo.processInfo.arguments
                    if !next.isEmpty && args.contains("-offline") && args.contains("-openEvidence") {
                        showSources = true
                    }
                    #endif
                }
                .task(id: observationKey) {
                    try? await Task.sleep(for: .milliseconds(200))
                    guard !Task.isCancelled else { return }
                    emitObservation()
                }
                .task(id: voiceActive) {
                    guard voiceActive else { return }
                    while !Task.isCancelled {
                        try? await Task.sleep(for: .seconds(5))
                        guard !Task.isCancelled else { return }
                        emitObservation(force: true)
                    }
                }
                .onChange(of: speechRevision) { _, _ in emitObservation(force: true) }
                .task(id: request?["requestId"] as? String) {
                    if let request { await handle(request, using: proxy) }
                }
                .onChange(of: voiceActive) { _, active in
                    if !active { lastObservation = ""; sequence = 0; lastRequestID = "" }
                }
                .onDisappear { cancelAutomaticScroll() }
                #if DEBUG
                .overlay(alignment: .bottomTrailing) {
                    if ProcessInfo.processInfo.arguments.contains("-offline"),
                       ProcessInfo.processInfo.arguments.contains("-testVoiceScroll") {
                        VStack(spacing: 4) {
                            Text(debugScrollStatus).accessibilityIdentifier("debug-scroll-status")
                            Button("Test down") { debugScroll("down", using: proxy) }
                                .accessibilityIdentifier("debug-scroll-down")
                            Button("Test bottom") { debugScroll("bottom", using: proxy) }
                                .accessibilityIdentifier("debug-scroll-bottom")
                            if detail {
                                Button("Test story") { debugScroll("section", section: "StoryOverview", using: proxy) }
                                    .accessibilityIdentifier("debug-story")
                            }
                        }
                        .padding(8)
                        .background(.regularMaterial)
                    }
                }
                #endif
            }
        }
    }
}

func followUpKey(_ display: [String: Any]) -> String {
    let insight = display["insight"] as? [String: Any] ?? [:]
    let research = display["research"] as? [String: Any] ?? [:]
    guard display["view"] as? String == "exploration" else { return "" }
    let current: [String: Any]
    if let summary = insight["summary"] as? String, !summary.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        current = insight
    } else if insight.isEmpty, research["kind"] as? String == "web_research",
              let findings = research["findings"] as? [[String: Any]],
              findings.contains(where: { !(($0["text"] as? String) ?? "").isEmpty })
                || ["partial", "unavailable"].contains(research["status"] as? String ?? "") {
        current = research
    } else { return "" }
    guard !current.isEmpty, JSONSerialization.isValidJSONObject(current),
          let data = try? JSONSerialization.data(withJSONObject: current, options: [.sortedKeys]),
          let key = String(data: data, encoding: .utf8) else { return "" }
    return (NewsNavigationState(display).storyID ?? "") + ":" + key
}

func contextKeyForDisplay(_ display: [String: Any]) -> String {
    let headline = display["headline"] as? [String: Any]
    let exploration = display["exploration"] as? [String: Any]
    let node = exploration?["currentNode"] as? [String: Any]
    return [String((display["revision"] as? Int) ?? 0), (display["view"] as? String) ?? "stories",
            (headline?["id"] as? String) ?? "",
            (display["pendingPathId"] as? String) ?? (node?["id"] as? String) ?? ""].joined(separator: ":")
}
