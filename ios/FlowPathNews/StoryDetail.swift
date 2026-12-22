import SwiftUI
import FlowPathKit

private struct SourcesPageKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    var sourcesPage: Bool {
        get { self[SourcesPageKey.self] }
        set { self[SourcesPageKey.self] = newValue }
    }
}

// This view renders the server's fixed story and exploration vocabulary.
// Text from the service is displayed as data, never as executable interface code.
@MainActor
struct StoryDetail: View {
    let display: [String: Any]
    let followUp: Bool

    @Environment(\.sourcesPage) private var sourcesPage
    @Environment(\.newsTheme) private var theme

    private var headline: [String: Any] { detailRecord(display["headline"]) }
    private var exploration: [String: Any] { detailRecord(display["exploration"]) }
    private var research: [String: Any] { detailRecord(display["research"]) }
    private var progress: [String: Any] { detailRecord(display["storyResearch"]) }
    private var insight: [String: Any] { detailRecord(display["insight"]) }
    private var headlineID: String { detailText(headline["id"]) }
    private var preview: [String: Any] {
        let candidate = detailRecord(display["storyPreview"])
        if detailText(candidate["id"]) == headlineID { return candidate }
        return detailRecords(display["stories"]).first { detailText($0["id"]) == headlineID } ?? [:]
    }
    private var snapshot: [String: Any] {
        let partial = detailRecord(progress["snapshot"])
        let candidate = partial.isEmpty ? detailRecord(exploration["snapshot"]) : partial
        return detailText(detailRecord(candidate["headline"])["id"]) == headlineID ? candidate : [:]
    }
    private var sources: [[String: Any]] {
        let captured = detailRecords(snapshot["sources"])
        let headlineSources = detailRecords(preview["headlines"]).enumerated().map { index, item in
            ["id": "report-\(index)", "title": detailText(item["title"]),
             "url": detailText(item["googleNewsUrl"]),
             "domain": URL(string: detailText(item["googleNewsUrl"]))?.host ?? ""]
        }
        if !headlineSources.isEmpty {
            let initial = headlineSources + detailRecords(preview["contextSources"]).enumerated().map { index, item in
                ["id": "context-\(index)", "title": detailText(item["title"]),
                 "url": detailText(item["url"]),
                 "domain": URL(string: detailText(item["url"]))?.host ?? ""]
            }
            let urls = Set(captured.compactMap { detailNonempty($0["url"]) })
            return captured + initial.filter { source in
                guard let url = detailNonempty(source["url"]) else { return false }
                return !urls.contains(url)
            }
        }
        if !captured.isEmpty { return captured }
        let explored = detailRecords(exploration["sources"])
        if !explored.isEmpty { return explored }
        let url = detailNonempty(headline["googleNewsUrl"]) ?? detailNonempty(headline["url"]) ?? ""
        guard !url.isEmpty else { return [] }
        return [["id": "headline", "title": detailText(headline["title"]), "url": url]]
    }
    private var facts: [[String: Any]] {
        if !snapshot.isEmpty { return detailRecords(snapshot["facts"]) }
        if detailRecords(preview["contextSources"]).contains(where: { detailText($0["title"]) == "FairGazette" }) { return [] }
        return detailRecords(preview["headlines"]).enumerated().map { index, item in
            let attribution = [detailText(item["publisher"]), detailDate(detailText(item["publishedAt"]))]
                .filter { !$0.isEmpty }.joined(separator: " · ")
            return ["text": [attribution, detailText(item["title"])].filter { !$0.isEmpty }.joined(separator: ": "),
                    "sourceIds": ["report-\(index)"]]
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 22) {
            if sourcesPage {
                evidenceSection
            } else if followUp {
                if !insight.isEmpty { insightSection }
                else { researchSection }
            } else {
                storyOverview
                if detailText(progress["phase"]) == "failed" && snapshot.isEmpty {
                    detailNote("More context is unavailable",
                               "We couldn’t finish gathering more context. The initial reporting is still available.")
                        .contentAnchor("ContextNote", id: headlineID, text: "More context is unavailable")
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 20)
        .padding(.top, 20)
        .padding(.bottom, 36)
    }

    private var storyOverview: some View {
        let summary = detailNonempty(snapshot["summary"]) ?? detailNonempty(exploration["summary"])
            ?? detailNonempty(preview["summary"]) ?? detailNonempty(preview["whyItMatters"]) ?? ""
        let metadata = snapshot.isEmpty
            ? ["Initial reporting", detailText(headline["publisher"]), detailDate(detailText(headline["publishedAt"]))]
            : ["Reported context", detailDate(detailText(snapshot["capturedAt"]))]
        return VStack(alignment: .leading, spacing: 16) {
            detailEyebrow("THE STORY", icon: "globe.americas")
            Text(detailNonempty(headline["title"]) ?? "An idea worth exploring")
                .font(.system(size: 29, weight: .regular, design: .serif))
                .foregroundStyle(Color.detailText)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityAddTraits(.isHeader)
                .contentAnchor("StoryTitle", id: headlineID, text: detailText(headline["title"]))
            if !summary.isEmpty {
                VStack(alignment: .leading, spacing: 8) {
                    ForEach(Array(detailSummaryParagraphs(summary).enumerated()), id: \.offset) { index, paragraph in
                        detailParagraph(paragraph)
                            .contentAnchor("StoryParagraph", id: "\(headlineID)-\(index)", text: paragraph)
                    }
                }
            }
            if let why = detailNonempty(preview["whyItMatters"]), why != summary {
                detailField("Why it matters", why)
            }
            Text(metadata.filter { !$0.isEmpty }.joined(separator: " · "))
                .font(.caption).foregroundStyle(Color.detailMuted)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(22)
        .background(LinearGradient(colors: [theme.detailStart, theme.detailEnd],
                                   startPoint: .bottomLeading, endPoint: .topTrailing))
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(theme.detailBorder, lineWidth: 1))
        .contentAnchor("storyDetail", id: headlineID, text: [detailText(headline["title"]), summary].joined(separator: " "))
        .contentAnchor("StoryOverview", id: headlineID, text: [detailText(headline["title"]), summary].joined(separator: " "))
    }

    private var insightSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            detailEyebrow("MORE CONTEXT")
            Text(detailNonempty(insight["title"]) ?? "Thinking it through").font(.title3.weight(.semibold)).foregroundStyle(Color.detailText)
                .contentAnchor("InsightTitle", id: headlineID, text: detailText(insight["title"]))
            ForEach(Array(detailSummaryParagraphs(detailText(insight["summary"])).enumerated()), id: \.offset) { index, paragraph in
                detailParagraph(paragraph)
                    .contentAnchor("InsightParagraph", id: "\(headlineID)-summary-\(index)", text: paragraph)
            }
            detailAnchoredList("", detailStrings(insight["points"]), kind: "InsightParagraph", prefix: "\(headlineID)-points")
            detailAnchoredList("Assumptions", detailStrings(insight["assumptions"]), kind: "InsightParagraph", prefix: "\(headlineID)-assumptions")
            detailAnchoredList("Signals to watch", detailStrings(insight["signals"]), kind: "InsightParagraph", prefix: "\(headlineID)-signals")
        }.frame(maxWidth: .infinity, alignment: .leading)
            .padding(20).background(LinearGradient(colors: [theme.detailStart, theme.detailEnd],
                                                   startPoint: .bottomLeading, endPoint: .topTrailing))
            .clipShape(RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(theme.detailBorder, lineWidth: 1))
            .contentAnchor("ConversationInsight", id: headlineID, text: [detailText(insight["title"]), detailText(insight["summary"])].joined(separator: " "))
    }

    private var researchSection: some View {
        let researchSources = detailRecords(research["sources"])
        let annual = research["annual"] as? Bool == true
        let title = annual ? "Year-by-year comparison" : (detailNonempty(research["question"]) ?? "What the latest reporting adds")
        let findings = detailRecords(research["findings"])
        let gaps = detailStrings(research["uncertainties"])
        return VStack(alignment: .leading, spacing: 14) {
            detailEyebrow("MORE CONTEXT", icon: "globe.americas")
            Text(title)
                .font(.title3.weight(.semibold)).foregroundStyle(Color.detailText)
                .contentAnchor("ResearchTitle", id: headlineID, text: title)
            if !detailText(research["researchedAt"]).isEmpty {
                Text(detailDate(detailText(research["researchedAt"]))).font(.caption).foregroundStyle(Color.detailMuted)
            }
            if findings.isEmpty && gaps.isEmpty {
                detailParagraph("I couldn’t verify this answer from the available sources.")
            }
            ForEach(Array(findings.enumerated()), id: \.offset) { index, fact in
                VStack(alignment: .leading, spacing: 6) {
                    detailParagraph(detailText(fact["text"]))
                        .contentAnchor("ResearchParagraph", id: "\(headlineID)-finding-\(index)", text: detailText(fact["text"]))
                    if !annual {
                        let ids = detailStrings(fact["sourceIds"])
                        detailSources(researchSources.filter { ids.contains(detailText($0["id"])) })
                    }
                }
            }
            detailAnchoredList("What this could mean", detailStrings(research["implications"]), kind: "ResearchParagraph", prefix: "\(headlineID)-implications")
            detailAnchoredList("Still open", gaps, kind: "ResearchParagraph", prefix: "\(headlineID)-uncertainties")
        }.frame(maxWidth: .infinity, alignment: .leading)
            .padding(20).background(LinearGradient(colors: [theme.detailStart, theme.detailEnd],
                                                   startPoint: .bottomLeading, endPoint: .topTrailing))
            .clipShape(RoundedRectangle(cornerRadius: 13))
            .overlay(RoundedRectangle(cornerRadius: 13).stroke(theme.detailBorder, lineWidth: 1))
            .contentAnchor("ResearchUpdate", id: headlineID, text: title)
    }

    private var evidenceSection: some View {
        let storySources = sources.filter { detailSafeURL($0["url"]) != nil }
        let providers = storySources.filter { detailText($0["id"]).hasPrefix("context-") }
        let articles = storySources.filter { detailText($0["id"]).hasPrefix("report-") }
        let evidence = storySources.filter { !detailText($0["id"]).hasPrefix("report-") && !detailText($0["id"]).hasPrefix("context-") }
        let researchSources = detailRecords(research["sources"]).filter { detailSafeURL($0["url"]) != nil }
        let existingURLs = Set(storySources.compactMap { detailNonempty($0["url"]) })
        let additionalSources = researchSources.filter {
            guard let url = detailNonempty($0["url"]) else { return false }
            return !existingURLs.contains(url)
        }
        return VStack(alignment: .leading, spacing: 16) {
            Text("Reporting & sources").foregroundStyle(Color.detailText).font(.headline)
            VStack(alignment: .leading, spacing: 16) {
                detailFacts(facts, sourceList: sources)
                detailList("What remains uncertain", detailStrings(snapshot["uncertainties"]))
                detailSources(evidence)
                if !additionalSources.isEmpty {
                    Text("Follow-up research").foregroundStyle(Color.detailText).font(.subheadline.weight(.semibold))
                    detailSources(additionalSources)
                }
                if !articles.isEmpty || !providers.isEmpty {
                    Text("Original coverage").foregroundStyle(Color.detailText).font(.subheadline.weight(.semibold))
                    detailSources(articles)
                    detailSources(providers)
                }
                if storySources.isEmpty && additionalSources.isEmpty {
                    detailParagraph("Sources will appear here when reporting is available.")
                }
            }
        }
        .tint(theme.detailAccent)
        .padding(18)
        .background(LinearGradient(colors: [theme.detailStart, theme.detailEnd],
                                   startPoint: .bottomLeading, endPoint: .topTrailing))
        .clipShape(RoundedRectangle(cornerRadius: 13))
        .overlay(RoundedRectangle(cornerRadius: 13).stroke(theme.detailBorder, lineWidth: 1))
        .contentAnchor("EvidencePanel", id: headlineID, expanded: true, text: "Reporting & sources")
    }
}


private func detailRecord(_ value: Any?) -> [String: Any] { value as? [String: Any] ?? [:] }
private func detailRecords(_ value: Any?) -> [[String: Any]] { value as? [[String: Any]] ?? [] }
private func detailText(_ value: Any?) -> String { value as? String ?? "" }
private func detailNonempty(_ value: Any?) -> String? {
    let text = detailText(value).trimmingCharacters(in: .whitespacesAndNewlines)
    return text.isEmpty ? nil : text
}
private func detailStrings(_ value: Any?) -> [String] { value as? [String] ?? [] }
// Break long summaries into readable, individually observable paragraphs. This
// keeps screen context tied to text that can fit within the visible viewport.
private func detailSummaryParagraphs(_ text: String) -> [String] {
    let sentences = text.split(whereSeparator: { $0 == "\n" }).map(String.init)
    return sentences.flatMap { paragraph -> [String] in
        let words = paragraph.split(whereSeparator: \.isWhitespace).map(String.init)
        var result: [String] = []
        var current = ""
        for word in words {
            if current.count + word.count + 1 > 230 && !current.isEmpty {
                result.append(current)
                current = ""
            }
            current += (current.isEmpty ? "" : " ") + word
            if current.count >= 150 && word.last.map({ ".!?".contains($0) }) == true {
                result.append(current)
                current = ""
            }
        }
        if !current.isEmpty { result.append(current) }
        return result
    }
}
private func detailDate(_ value: String) -> String {
    guard !value.isEmpty else { return "" }
    let parser = ISO8601DateFormatter()
    parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let date = parser.date(from: value) ?? ISO8601DateFormatter().date(from: value)
    guard let date else { return "" }
    return date.formatted(date: .abbreviated, time: .shortened)
}
private func detailSafeURL(_ value: Any?) -> URL? {
    guard let parts = URLComponents(string: detailText(value)), parts.scheme?.lowercased() == "https",
          let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil else { return nil }
    return parts.url
}

private extension StoryDetail {
    func detailEyebrow(_ text: String, icon: String? = nil) -> some View {
        HStack(spacing: 7) {
            if let icon { Image(systemName: icon) }
            Text(text).tracking(1.2)
        }.font(.caption2.weight(.medium)).foregroundStyle(theme.detailAccent)
    }
    func detailParagraph(_ text: String) -> some View {
        Text(text).font(.subheadline).foregroundStyle(Color.detailMuted)
            .lineSpacing(5).fixedSize(horizontal: false, vertical: true)
    }
    @ViewBuilder func detailField(_ title: String, _ text: String) -> some View {
        if !text.isEmpty {
            VStack(alignment: .leading, spacing: 5) {
                Text(title).font(.caption.weight(.semibold)).foregroundStyle(theme.detailAccent)
                detailParagraph(text)
            }
        }
    }
    @ViewBuilder func detailList(_ title: String, _ values: [String]) -> some View {
        if !values.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if !title.isEmpty { Text(title).font(.caption.weight(.semibold)).foregroundStyle(theme.detailAccent) }
                ForEach(Array(values.enumerated()), id: \.offset) { _, value in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("•").foregroundStyle(theme.detailAccent)
                        detailParagraph(value)
                    }
                }
            }
        }
    }
    @ViewBuilder func detailAnchoredList(_ title: String, _ values: [String], kind: String, prefix: String) -> some View {
        if !values.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if !title.isEmpty { Text(title).font(.caption.weight(.semibold)).foregroundStyle(theme.detailAccent) }
                ForEach(Array(values.enumerated()), id: \.offset) { index, value in
                    HStack(alignment: .firstTextBaseline, spacing: 8) {
                        Text("•").foregroundStyle(theme.detailAccent)
                        detailParagraph(value)
                    }
                    .contentAnchor(kind, id: "\(prefix)-\(index)", text: value)
                }
            }
        }
    }
    @ViewBuilder func detailFacts(_ facts: [[String: Any]], sourceList: [[String: Any]]) -> some View {
        ForEach(Array(facts.enumerated()), id: \.offset) { _, fact in
            VStack(alignment: .leading, spacing: 6) {
                detailParagraph(detailText(fact["text"]))
                let ids = detailStrings(fact["sourceIds"])
                detailSources(sourceList.filter { ids.contains(detailText($0["id"])) })
            }
        }
    }
    @ViewBuilder func detailSources(_ sources: [[String: Any]]) -> some View {
        ForEach(Array(sources.enumerated()), id: \.offset) { _, source in
            if let url = detailSafeURL(source["url"]) {
                let credit = url.host == "fairgazette.com" && url.path.hasPrefix("/s/")
                let label = credit ? "Via FairGazette" : detailNonempty(source["domain"]) ?? url.host ?? "Source"
                Link(destination: url) {
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(label)
                        Image(systemName: "arrow.up.right").font(.caption2)
                    }.font(.caption.weight(.medium)).foregroundStyle(theme.detailAccent)
                }
                .accessibilityLabel(credit ? label : detailNonempty(source["title"]) ?? url.host ?? "Source")
                .contentAnchor("source", id: detailText(source["id"]), text: detailNonempty(source["domain"]) ?? url.host ?? "Source")
            }
        }
    }
    func detailNote(_ title: String, _ message: String) -> some View {
        HStack(alignment: .top, spacing: 13) {
            RoundedRectangle(cornerRadius: 1).fill(theme.wave).frame(width: 3)
            VStack(alignment: .leading, spacing: 8) {
                Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(theme.detailAccent)
                detailParagraph(message)
            }.frame(maxWidth: .infinity, alignment: .leading)
        }.fixedSize(horizontal: false, vertical: true).padding(.vertical, 14).padding(.trailing, 14)
            .background(Color.newsCard).clipShape(RoundedRectangle(cornerRadius: 10))
    }
}
