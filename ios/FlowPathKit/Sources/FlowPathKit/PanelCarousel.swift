import SwiftUI
import QuartzCore

/// Keep each panel mounted so it retains its own scroll position.
public struct PanelCarousel<First: View, Second: View, Third: View>: View {
    private let selection: Int
    @Binding private var turning: Bool
    private let first: First
    private let second: Second
    private let third: Third
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var origin: Double
    @State private var destination: Double
    @State private var startedAt: TimeInterval = 0
    @State private var settling: Task<Void, Never>?

    public init(selection: Int, turning: Binding<Bool>,
                @ViewBuilder content: () -> First,
                @ViewBuilder second: () -> Second,
                @ViewBuilder third: () -> Third) {
        self.selection = selection
        self._turning = turning
        self.first = content()
        self.second = second()
        self.third = third()
        let initial = Double(selection)
        self._origin = State(initialValue: initial)
        self._destination = State(initialValue: initial)
    }

    public init(showSecond: Bool, turning: Binding<Bool>,
                @ViewBuilder content: () -> First,
                @ViewBuilder second: () -> Second) where Third == EmptyView {
        self.init(selection: showSecond ? 1 : 0, turning: turning, content: content, second: second, third: { EmptyView() })
    }

    private func position(at now: TimeInterval) -> Double {
        guard turning else { return destination }
        let t = min(1, max(0, (now - startedAt) / 0.8))
        let eased = t < 0.5 ? 4 * t * t * t : 1 - pow(-2 * t + 2, 3) / 2
        return origin + (destination - origin) * eased
    }

    public var body: some View {
        GeometryReader { geometry in
            TimelineView(.animation(paused: !turning || reduceMotion || scenePhase != .active)) { timeline in
                let progress = position(at: timeline.date.timeIntervalSinceReferenceDate)
                let radius = max(120, geometry.size.width * 0.6)
                let perspective = max(950, geometry.size.width * 2)
                let center = CGPoint(x: geometry.size.width / 2, y: geometry.size.height / 2)
                ZStack {
                    face(first, angle: -progress * 120, radius: radius,
                         perspective: perspective, center: center, active: selection == 0)
                    face(second, angle: (1 - progress) * 120, radius: radius,
                         perspective: perspective, center: center, active: selection == 1)
                    face(third, angle: (2 - progress) * 120, radius: radius,
                         perspective: perspective, center: center, active: selection == 2)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .clipped()
            }
        }
        .onChange(of: selection) { _, next in turn(to: next) }
        .onChange(of: reduceMotion) { _, reduced in
            if reduced { turn(to: selection) }
        }
        .onDisappear {
            settling?.cancel()
            origin = Double(selection)
            destination = origin
            turning = false
        }
    }

    private func face<Content: View>(_ content: Content, angle: Double,
                                     radius: CGFloat, perspective: CGFloat, center: CGPoint,
                                     active: Bool) -> some View {
        let radians = angle * .pi / 180
        let depth = radius * (cos(radians) - 1)
        // SwiftUI projects from the top left. Studio rotates around the panel's center.
        var projection = CATransform3DIdentity
        projection.m34 = -1 / perspective
        var transform = CATransform3DConcat(projection, CATransform3DMakeTranslation(center.x, center.y, 0))
        transform = CATransform3DTranslate(transform, radius * sin(radians), 0, depth)
        transform = CATransform3DRotate(transform, radians, 0, 1, 0)
        transform = CATransform3DTranslate(transform, -center.x, -center.y, 0)
        return content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .projectionEffect(ProjectionTransform(transform))
            .opacity(cos(radians) > 0.001 ? 1 : 0)
            .zIndex(Double(depth))
            .allowsHitTesting(active && !turning)
            .accessibilityHidden(!active || turning)
    }

    private func turn(to next: Int) {
        let now = Date.timeIntervalSinceReferenceDate
        let current = position(at: now)
        settling?.cancel()
        // A revolution spans three faces. Turn the shorter way, including
        // when reversing an animation or going directly from Story to Sources.
        let target = Double(next) + ((current - Double(next)) / 3).rounded() * 3
        guard !reduceMotion, current != target else {
            origin = target
            destination = target
            turning = false
            return
        }
        origin = current
        destination = target
        startedAt = now
        turning = true
        settling = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(800))
            guard !Task.isCancelled else { return }
            origin = target
            turning = false
        }
    }
}
