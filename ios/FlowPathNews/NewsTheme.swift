import FlowPathKit
import SwiftUI
import UIKit

extension Color {
    static func newsPair(_ light: UInt, _ dark: UInt) -> Color {
        Color(uiColor: UIColor { traits in
            let rgb = traits.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat((rgb >> 16) & 255) / 255,
                           green: CGFloat((rgb >> 8) & 255) / 255,
                           blue: CGFloat(rgb & 255) / 255, alpha: 1)
        })
    }

    static let ink = newsPair(0xF6F8FC, 0x10141D)
    static let mutedNews = newsPair(0x56657B, 0xA2AFC5)
    static let newsCard = newsPair(0xFFFFFF, 0x161F30)
    static let newsBody = newsPair(0x334159, 0xD5DDEE)
    static let detailMuted = newsPair(0x435169, 0xA5B3CC)
    static let detailText = newsPair(0x142037, 0xE4EAFA)
    static let newsStop = newsPair(0xBF323E, 0xFF979B)
}

/// Text uses a deeper shade than the waveform on pale backgrounds.
struct NewsTheme: RawRepresentable, Hashable {
    let rawValue: String
    private let text: UInt
    private let bright: UInt
    private let pastel: UInt
    private let chosen: UInt

    // Preserve existing AppStorage values and keep each preset tuned for both appearances.
    static let blue = NewsTheme("blue", 0x2556B9, 0x477AFF, 0x9CB9FF)
    static let presets: [NewsTheme] = [
        .blue,
        NewsTheme("violet", 0x6838B7, 0x965BFA, 0xC9ACFF),
        NewsTheme("rose", 0xAF2D64, 0xEB518C, 0xFFA8CA),
        NewsTheme("amber", 0x934B00, 0xDB811B, 0xFFC57B),
        NewsTheme("green", 0x206C43, 0x29A766, 0x84DDAA),
        NewsTheme("teal", 0x006C73, 0x12A6B0, 0x72DBDB),
        NewsTheme("indigo", 0x4243B3, 0x6166E9, 0xABAFFF),
        NewsTheme("plum", 0x902692, 0xC054CA, 0xF1A7F2),
        NewsTheme("coral", 0xB52E34, 0xF65D57, 0xFFA89D),
        NewsTheme("orange", 0xA6410C, 0xED772E, 0xFFB58B),
        NewsTheme("lime", 0x486812, 0x88B52B, 0xC2E879),
        NewsTheme("cyan", 0x00638C, 0x189FDB, 0x86D9FF)
    ]

    private init(_ name: String, _ text: UInt, _ bright: UInt, _ pastel: UInt, chosen: UInt? = nil) {
        self.rawValue = name
        self.text = text
        self.bright = bright
        self.pastel = pastel
        self.chosen = chosen ?? bright
    }

    init?(rawValue: String) {
        if let preset = Self.presets.first(where: { $0.rawValue == rawValue }) {
            self = preset
        } else if rawValue.count == 7, rawValue.hasPrefix("#"), rawValue.dropFirst().allSatisfy(\.isHexDigit),
                  let rgb = UInt(rawValue.dropFirst(), radix: 16) {
            self.init(rgb: rgb)
        } else {
            return nil
        }
    }

    init?(color: Color) {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        guard UIColor(color).getRed(&r, green: &g, blue: &b, alpha: &a) else { return nil }
        func byte(_ value: CGFloat) -> UInt { UInt((min(1, max(0, value)) * 255).rounded()) }
        self.init(rgb: byte(r) << 16 | byte(g) << 8 | byte(b))
    }

    private init(rgb: UInt) {
        // Keep the exact picker value. Adjust only the displayed shades for contrast.
        func shade(toward end: UInt, while needsAdjustment: (Double) -> Bool) -> UInt {
            var result = rgb
            for step in 1...20 {
                guard needsAdjustment(Self.luminance(result)) else { break }
                result = Self.blend(rgb, end, by: Double(step) / 20)
            }
            return result
        }
        let middle = Self.luminance(rgb) < 0.13
            ? shade(toward: 0xFFFFFF) { $0 < 0.13 } : shade(toward: 0) { $0 > 0.32 }
        self.init(String(format: "#%06X", UInt32(rgb)), shade(toward: 0) { $0 > 0.13 },
                  middle, shade(toward: 0xFFFFFF) { $0 < 0.49 }, chosen: rgb)
    }

    private static func luminance(_ rgb: UInt) -> Double {
        func linear(_ shift: Int) -> Double {
            let value = Double((rgb >> shift) & 255) / 255
            return value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(16) + 0.7152 * linear(8) + 0.0722 * linear(0)
    }

    fileprivate var pickerColor: Color { Color(hex: chosen) }
    fileprivate var checkColor: Color { Self.luminance(bright) > 0.18 ? .black : .white }

    var accent: Color { .newsPair(text, pastel) }
    var wave: Color { Color(hex: bright) }
    var wavePeak: Color { .newsPair(text, 0xFFFFFF) }
    var detailAccent: Color { self == .blue ? .newsPair(text, 0xA6BFFF) : accent }
    var detailStart: Color { .newsPair(0xFFFFFF, 0x151D2D) }
    var detailEnd: Color { wash(0.085, blueDark: 0x1A2850, darkAmount: 0.20) }
    var detailBorder: Color { wash(0.24, blueDark: 0x334A70, darkAmount: 0.42) }
    var previewFill: Color { wash(0.12, blueDark: 0x1C305A, darkAmount: 0.27) }

    private static func blend(_ base: UInt, _ tint: UInt, by ratio: Double) -> UInt {
        var result: UInt = 0
        for shift in [0, 8, 16] {
            let from = Double((base >> shift) & 255)
            let to = Double((tint >> shift) & 255)
            result |= UInt((from + (to - from) * ratio).rounded()) << shift
        }
        return result
    }

    private func wash(_ amount: Double, blueDark: UInt, darkAmount: Double) -> Color {
        .newsPair(Self.blend(0xFFFFFF, bright, by: amount),
                  self == .blue ? blueDark : Self.blend(0x161E2C, bright, by: darkAmount))
    }
}

private struct NewsThemeKey: EnvironmentKey {
    static let defaultValue = NewsTheme.blue
}

extension EnvironmentValues {
    var newsTheme: NewsTheme {
        get { self[NewsThemeKey.self] }
        set { self[NewsThemeKey.self] = newValue }
    }
}

struct NewsColorPicker: View {
    @Binding var selection: NewsTheme

    var body: some View {
        Section {
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 0), count: 6), spacing: 2) {
                ForEach(NewsTheme.presets, id: \.self) { option in
                    let selected = selection == option
                    Button {
                        selection = option
                    } label: {
                        Circle().fill(option.wave)
                            .frame(width: 28, height: 28)
                            .overlay {
                                if selected {
                                    Image(systemName: "checkmark").font(.system(size: 14, weight: .bold))
                                        .foregroundStyle(option.checkColor)
                                    Circle().strokeBorder(option.accent, lineWidth: 2).frame(width: 38, height: 38)
                                }
                            }
                            .frame(minWidth: 44, maxWidth: .infinity, minHeight: 44).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(option.rawValue.capitalized)
                    .accessibilityIdentifier("accent-\(option.rawValue)")
                    .accessibilityAddTraits(selected ? .isSelected : [])
                }
            }
            .padding(.vertical, 3)
            .listRowInsets(EdgeInsets(top: 4, leading: 8, bottom: 4, trailing: 8))
            ColorPicker("Custom color", selection: Binding(
                get: { selection.pickerColor },
                set: { if let color = NewsTheme(color: $0) { selection = color } }
            ), supportsOpacity: false)
            .accessibilityIdentifier("accent-custom")
        } header: {
            HStack {
                Text("App color")
                Spacer()
                Text(selection.rawValue.hasPrefix("#") ? "Custom" : selection.rawValue.capitalized).foregroundStyle(selection.accent)
            }
        }
    }
}
