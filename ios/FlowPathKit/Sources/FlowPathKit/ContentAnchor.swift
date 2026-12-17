import SwiftUI

// Positions are measured in the ScrollView's coordinate space, which excludes
// the fixed voice controls. A rendered item is reported only after layout.
public struct ContentAnchor: Equatable {
    public var kind: String
    public var id: String
    public var expanded: Bool
    public var text: String
    public var frame: CGRect
    public var scrollID: String { "flow:\(kind):\(id)" }

    public func isVisible(in size: CGSize, fully: Bool = false) -> Bool {
        let rect = frame
        guard size.width > 0, size.height > 0, rect.width > 0, rect.height > 0,
              rect.maxX > 0, rect.minX < size.width else { return false }
        if fully { return rect.minX >= -1 && rect.maxX <= size.width + 1 && rect.minY >= -1 && rect.maxY <= size.height + 1 }
        return min(rect.maxY, size.height) - max(rect.minY, 0) >= min(32, rect.height)
    }
}

public struct ContentAnchorKey: PreferenceKey {
    public static var defaultValue: [ContentAnchor] = []
    public static func reduce(value: inout [ContentAnchor], nextValue: () -> [ContentAnchor]) {
        value.append(contentsOf: nextValue())
    }
}

private struct ContentHighlightKey: EnvironmentKey {
    static let defaultValue: String? = nil
}

public extension EnvironmentValues {
    var contentHighlight: String? {
        get { self[ContentHighlightKey.self] }
        set { self[ContentHighlightKey.self] = newValue }
    }
}

private struct ContentAnchorModifier: ViewModifier {
    @Environment(\.contentHighlight) private var highlight
    let kind: String
    let id: String
    let expanded: Bool
    let text: String
    private var identifier: String { "flow:\(kind):\(id)" }

    func body(content: Content) -> some View {
        content
            .id(identifier)
            .background {
                GeometryReader { geometry in
                    Color.clear.preference(key: ContentAnchorKey.self, value: [ContentAnchor(
                        kind: kind, id: id, expanded: expanded,
                        text: String(text.prefix(600)), frame: geometry.frame(in: .named("flowViewport"))
                    )])
                }
            }
            .overlay {
                if highlight == identifier {
                    RoundedRectangle(cornerRadius: 12)
                        .stroke(Color(red: 0.45, green: 0.64, blue: 1), lineWidth: 2)
                        .allowsHitTesting(false)
                        .accessibilityHidden(true)
                }
            }
    }
}

public extension View {
    func contentAnchor(_ kind: String, id: String, expanded: Bool = false, text: String = "") -> some View {
        modifier(ContentAnchorModifier(kind: kind, id: id, expanded: expanded, text: text))
    }
}
