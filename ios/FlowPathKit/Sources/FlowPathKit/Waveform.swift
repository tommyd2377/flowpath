import Combine
import SwiftUI

public extension Color {
    init(hex value: UInt) {
        self.init(.sRGB, red: Double((value >> 16) & 255) / 255,
                  green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
    }
}

/// A voice surface that can host any native experience below its pinned controls.
public struct ConversationLayout<Controls: View, Content: View>: View {
    let controls: Controls
    let content: Content

    public init(@ViewBuilder controls: () -> Controls, @ViewBuilder content: () -> Content) {
        self.controls = controls()
        self.content = content()
    }

    public var body: some View {
        VStack(spacing: 0) {
            controls
            Divider().overlay(Color.white.opacity(0.04))
            content.frame(maxWidth: .infinity, maxHeight: .infinity)
        }
    }
}

/// Evaluate the same curve between meter samples at any display refresh rate.
struct WaveformMotion {
    private var origin: TimeInterval = 0
    private var angle = 0.0
    private var speed = 1.35
    private var start = 0.64
    private var target = 0.64
    private var active = false

    func frame(at time: TimeInterval) -> (angle: Double, strength: Double) {
        let elapsed = max(0, time - origin)
        // Follow syllables quickly during calls, keeping the idle motion unchanged.
        let smoothing = active ? (target > start ? 0.035 : 0.12) : (target > start ? 0.075 : 0.24)
        let strength = target + (start - target) * exp(-elapsed / smoothing)
        return (angle + elapsed * speed, strength)
    }

    mutating func update(level: Float, active: Bool, connecting: Bool, at time: TimeInterval) {
        let nextSpeed = connecting ? 2.8 : 1.35
        // Keep room noise quiet while making speech visibly larger.
        let amplitude = level.isFinite ? sqrt(min(1, max(0, Double(level) - 0.008) * 4)) : 0
        let nextTarget = active ? 0.07 + 0.83 * amplitude : 0.64
        guard target != nextTarget || speed != nextSpeed else { return }
        // Continue from the displayed position, even when the call changes state.
        (angle, start) = frame(at: time)
        origin = time
        speed = nextSpeed
        self.active = active
        target = nextTarget
    }
}

public struct VoiceWaveform: View {
    private let levels: CurrentValueSubject<Float, Never>
    public let active: Bool
    public let connecting: Bool
    public let color: Color
    private let peak: Color
    @State private var motion = WaveformMotion()
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var phase

    public init(levels: CurrentValueSubject<Float, Never>, active: Bool, connecting: Bool,
                color: Color = Color(hex: 0x477AFF), peak: Color = .white) {
        self.levels = levels
        self.active = active
        self.connecting = connecting
        self.color = color
        self.peak = peak
    }

    public var body: some View {
        TimelineView(.animation(paused: reduceMotion || phase != .active)) { timeline in
            let frame = motion.frame(at: timeline.date.timeIntervalSinceReferenceDate)
            Canvas { context, size in
                let angle = reduceMotion ? 0 : frame.angle
                let height = min(56, size.height * 0.48) * frame.strength
                let gradient = Gradient(colors: [color.opacity(0), color, color, peak,
                                                  color, color.opacity(0.75), color.opacity(0)])
                let shade = GraphicsContext.Shading.linearGradient(gradient, startPoint: .zero,
                                                                     endPoint: CGPoint(x: size.width, y: 0))
                for band in (0...5).reversed() {
                    var trace = Path()
                    let offset = Double(band) * 0.18
                    for index in 0...240 {
                        let t = Double(index) / 240
                        let x = t - 0.5
                        let envelope = exp(-21 * x * x)
                        let wave = sin(23 * x + angle + offset) * 0.77
                            + cos(37 * x - angle * 0.57 + offset * 2) * 0.23
                        let y = size.height / 2 + height * envelope * wave * (1 - offset * 0.34)
                        let point = CGPoint(x: t * size.width, y: y)
                        if index == 0 { trace.move(to: point) } else { trace.addLine(to: point) }
                    }
                    context.opacity = band == 0 ? 1 : 0.25 - offset * 0.13
                    context.stroke(trace, with: shade, lineWidth: band == 0 ? 1.8 : 1)
                }
            }
        }
        .onReceive(levels) { update($0) }
        .onChange(of: active) { _, _ in update(levels.value) }
        .onChange(of: connecting) { _, _ in update(levels.value) }
        .accessibilityHidden(true)
    }

    private func update(_ level: Float) {
        motion.update(level: level, active: active, connecting: connecting,
                      at: Date.timeIntervalSinceReferenceDate)
    }
}
