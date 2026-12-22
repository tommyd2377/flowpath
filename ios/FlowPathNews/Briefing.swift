import SwiftUI
import FlowPathKit

struct Briefing: View {
    @Environment(\.newsTheme) private var theme
    @ObservedObject var model: NewsModel
    let busy: Bool
    let voiceActive: Bool
    let speakingStoryID: String?
    let action: ([String: Any]) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            heading
            ForEach(model.stories.indices, id: \.self) { index in
                let story = model.stories[index]
                if let id = story["id"] as? String, let title = story["title"] as? String {
                    PreviewableStory(number: index + 1, story: story, title: title,
                                     focused: speakingStoryID == id, previewEnabled: !voiceActive) {
                        action(["type": "select_story", "storyId": id])
                    }
                    .disabled(model.busy || model.loading)
                    .accessibilityAddTraits(speakingStoryID == id ? .isSelected : [])
                    .accessibilityIdentifier("story-\(index + 1)")
                    .contentAnchor("story", id: id, expanded: speakingStoryID == id, text: title)
                }
            }
        }
        .padding(.horizontal, 18).padding(.top, 20).padding(.bottom, 36)
        .contentAnchor("stories", id: "stories")
    }

    private var heading: some View {
        HStack(alignment: .center) {
            VStack(alignment: .leading, spacing: 6) {
                Text("Top stories").font(.system(.title, design: .serif, weight: .medium))
                    .accessibilityAddTraits(.isHeader)
                if let date = model.updated {
                    let time = date.formatted(date: Calendar.current.isDateInToday(date) ? .omitted : .abbreviated, time: .shortened)
                    Text("Briefing updated \(time)").font(.caption).foregroundStyle(Color.mutedNews)
                }
            }
            Spacer(minLength: 6)
            TimelineView(.periodic(from: .now, by: 1)) { timeline in
                let allowed = model.nextRefresh.map { timeline.date >= $0 } ?? true
                Button { action(["type": "refresh_stories"]) } label: {
                    HStack(spacing: 7) {
                        Group {
                            if model.loading { Text("Updating…") }
                            else if allowed { Text("Refresh") }
                            else if let date = model.nextRefresh {
                                Text("Refresh at \(date.formatted(date: .omitted, time: .standard))")
                            }
                        }.font(.caption).multilineTextAlignment(.trailing)
                        Image(systemName: "arrow.clockwise")
                            .font(.system(size: 14, weight: .semibold)).frame(width: 30, height: 30)
                            .background(theme.accent.opacity(0.1), in: Circle())
                    }
                    .foregroundStyle(allowed ? theme.accent : Color.mutedNews)
                    .frame(minHeight: 44)
                }
                .buttonStyle(.plain)
                .disabled(!allowed || busy || model.loading)
                .accessibilityIdentifier("refresh-stories")
            }
        }.padding(.bottom, 2)
    }
}

private struct PreviewableStory: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let number: Int
    let story: [String: Any]
    let title: String
    let focused: Bool
    let previewEnabled: Bool
    let action: () -> Void
    @State private var pressed = false
    @State private var held = false

    private var previewAnimation: Animation? {
        reduceMotion ? nil : .smooth(duration: 0.32)
    }

    var body: some View {
        Button {
            if held { withAnimation(previewAnimation) { held = false } }
            else { action() }
        } label: {
            StoryCard(number: number, story: story, title: title,
                      focused: focused, previewing: previewEnabled && pressed && held)
        }
        .buttonStyle(StoryPress(previewing: held) { down in
            // The button cancels its press when the scroll view takes over.
            // Keep a completed hold consumed through the release action.
            if down { held = false }
            withAnimation(held ? previewAnimation : nil) { pressed = down }
        })
        .task(id: pressed && previewEnabled) {
            guard pressed && previewEnabled else { return }
            try? await Task.sleep(for: .milliseconds(350))
            guard !Task.isCancelled, pressed else { return }
            withAnimation(previewAnimation) { held = true }
        }
        .accessibilityAction { action() }
    }
}

private struct StoryPress: ButtonStyle {
    let previewing: Bool
    let changed: (Bool) -> Void

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed && !previewing ? 0.75 : 1)
            .onChange(of: configuration.isPressed) { _, down in changed(down) }
    }
}

private struct StoryCard: View {
    @Environment(\.newsTheme) private var theme
    let number: Int
    let story: [String: Any]
    let title: String
    let focused: Bool
    let previewing: Bool
    private let card = Color.newsPair(0xFFFFFF, 0x161E2C)
    private var expanded: Bool { focused || previewing }
    private var scope: String {
        switch story["scope"] as? String {
        case "us": return "U.S. AFFAIRS"
        case "global": return "GLOBAL AFFAIRS"
        default: return "U.S. & WORLD"
        }
    }
    private var credit: String {
        let reports = story["headlines"] as? [[String: Any]] ?? []
        if reports.count > 1 { return "\(reports.count) reports" }
        return story["publisher"] as? String ?? reports.first?["publisher"] as? String ?? ""
    }
    private var published: String {
        guard let value = story["publishedAt"] as? String else { return "" }
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        guard let date = formatter.date(from: value) ?? ISO8601DateFormatter().date(from: value) else { return "" }
        return date.formatted(.dateTime.month(.abbreviated).day())
    }

    var body: some View {
        VStack(alignment: .leading, spacing: focused ? 14 : 11) {
            HStack(spacing: 9) {
                Text(String(format: "%02d", number)).monospacedDigit()
                Text("/").opacity(0.5)
                Text(scope).tracking(1.2)
                Spacer()
                Image(systemName: "arrow.up.right").font(.subheadline)
            }
            .font(.caption2.weight(.semibold)).foregroundStyle(theme.accent)
            // Keep the headline fixed under the reader's finger while the preview
            // reveals the summary. Only voice narration changes the title style.
            VStack(alignment: .leading, spacing: focused ? 14 : 11) {
                Text(title).font(focused ? .system(.title2, design: .serif, weight: .medium) : .headline)
                    .lineSpacing(2).fixedSize(horizontal: false, vertical: true)
                    .foregroundStyle(Color.newsPair(0x152038, 0xF5F7FF))
                if expanded, let summary = story["summary"] as? String, !summary.isEmpty && summary != title {
                    Text(summary).font(.subheadline).lineSpacing(3).lineLimit(4)
                        .foregroundStyle(Color.newsPair(0x394961, 0xC6D0E8))
                        .transition(.opacity)
                }
            }
            .clipped()
            Text([credit, published].filter { !$0.isEmpty }.joined(separator: "  ·  "))
                .font(.caption).foregroundStyle(Color.mutedNews)
        }
        .multilineTextAlignment(.leading)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(focused ? 20 : 17)
        .background(LinearGradient(colors: [card, expanded ? theme.previewFill : card],
                                   startPoint: .bottomLeading, endPoint: .topTrailing))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16)
            .strokeBorder(expanded ? theme.accent : Color.newsPair(0xDAE1EE, 0x273650),
                          lineWidth: expanded ? 2 : 1))
    }
}
