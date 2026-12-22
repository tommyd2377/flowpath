// Render the product gallery from untouched simulator frames and the iOS icon.
// Usage from the repository root: swift ios/StoreGallery.swift <captures> <listing-directory>
import AppKit
import ImageIO
import UniformTypeIdentifiers

guard CommandLine.arguments.count == 3 else { fatalError("Provide capture and output directories") }
let input = URL(fileURLWithPath: CommandLine.arguments[1])
let review = URL(fileURLWithPath: CommandLine.arguments[2])
let output = review.appendingPathComponent("screenshots/Build-20")
let space = CGColorSpace(name: CGColorSpace.sRGB)!
let canvas = CGRect(x: 0, y: 0, width: 1320, height: 2868)
let mid = canvas.midX

func load(_ url: URL) -> CGImage {
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let cg = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fatalError(url.path) }
    return cg
}

let icon = load(URL(fileURLWithPath: "ios/FlowPathNews/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png"))
func color(_ rgb: Int, _ a: CGFloat = 1) -> NSColor {
    NSColor(srgbRed: CGFloat(rgb >> 16) / 255, green: CGFloat(rgb >> 8 & 255) / 255,
            blue: CGFloat(rgb & 255) / 255, alpha: a)
}

// Vertical bounds in a 730-unit reference preview. Each size uses its own
// unscaled screenshot so the crop can end between cards, including at 3x.
struct Scene {
    let name: String
    let lines: [String]
    let large, medium: Range<CGFloat>
    init(_ name: String, _ first: String, _ second: String, _ large: Range<CGFloat>, _ medium: Range<CGFloat>) {
        self.name = name
        lines = [first, second]
        self.large = large
        self.medium = medium
    }
}
let scenes = [
    Scene("00-welcome", "Talk through", "today’s news.", 0..<730, 0..<730),
    Scene("01-briefing", "Pick a story.", "Start talking.", 91..<582, 97..<635),
    Scene("02-story", "Find out why", "it matters.", 84..<551, 92..<620),
    Scene("03-answer", "“What happens", "next?”", 84..<526, 92..<592),
    Scene("04-sources", "Check the", "sources.", 84..<562, 92..<611),
    Scene("05-voices", "Choose from", "seven voices.", 60..<696, 66..<709)
]

func gradient(_ c: CGContext, _ colors: [NSColor], _ start: CGPoint, _ end: CGPoint) {
    let g = CGGradient(colorsSpace: space, colors: colors.map(\.cgColor) as CFArray, locations: nil)!
    c.drawLinearGradient(g, start: start, end: end, options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
}

func ribbon(_ c: CGContext, light: Bool, y: CGFloat, phase: CGFloat, height: CGFloat) {
    c.saveGState()
    for i in 0...12 {
        let t = CGFloat(i) / 12
        let path = CGMutablePath()
        for x in stride(from: CGFloat(-4), through: 1324, by: 4) {
            let u = x / 1320
            let angle = 2 * CGFloat.pi * (u * 1.12 + phase + t * 0.22)
            let p = CGPoint(x: x, y: y + height * (sin(angle) * 0.74 + 0.25 * sin(angle * 1.68) + 0.43 * t))
            if x < 0 { path.move(to: p) } else { path.addLine(to: p) }
        }
        c.addPath(path)
        c.setLineWidth(i == 0 ? 5 : 2)
        c.setStrokeColor(color(light ? 0x2962ed : 0x76b5ff, i == 0 ? 0.55 : 0.24).cgColor)
        c.strokePath()
    }
    c.restoreGState()
}

func text(_ value: String, size: CGFloat, weight: NSFont.Weight, ink: NSColor) -> NSAttributedString {
    NSAttributedString(string: value, attributes: [.font: NSFont.systemFont(ofSize: size, weight: weight),
        .kern: -size * 0.034, .foregroundColor: ink])
}
func headline(_ scene: Scene, centerY: CGFloat, dark: Bool) {
    let inks = [color(dark ? 0xf8fbff : 0x0c1e41), color(dark ? 0x84baff : 0x2454de)]
    let raw = scene.lines.map { text($0, size: 144, weight: .heavy, ink: inks[0]).size().width }.max()!
    let size = 144 * min(1, 1170 / raw)
    for (i, line) in scene.lines.enumerated() {
        let label = text(line, size: size, weight: .heavy, ink: inks[i])
        let y = centerY + (CGFloat(i) - 0.5) * size * 1.02
        label.draw(at: CGPoint(x: (mid - label.size().width / 2).rounded(), y: (y - label.size().height / 2).rounded()))
    }
}

func place(_ image: CGImage, in rect: CGRect, radius: CGFloat, context c: CGContext) {
    c.saveGState()
    c.addPath(CGPath(roundedRect: rect, cornerWidth: radius, cornerHeight: radius, transform: nil))
    c.clip()
    c.translateBy(x: rect.minX, y: rect.maxY)
    c.scaleBy(x: 1, y: -1)
    c.draw(image, in: CGRect(origin: .zero, size: rect.size))
    c.restoreGState()
}

func render(_ scene: Scene, index: Int, width: Int, height: Int) throws {
    let folder = "\(width)x\(height)"
    let file = "\(folder)/\(scene.name).png"
    let image = load(input.appendingPathComponent(file))
    precondition(image.width == width && image.height == height)
    let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                        space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    ctx.interpolationQuality = .high
    ctx.translateBy(x: 0, y: CGFloat(height))
    ctx.scaleBy(x: CGFloat(width) / canvas.width, y: -CGFloat(height) / canvas.height)
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: true)
    defer { NSGraphicsContext.restoreGraphicsState() }
    let dark = !index.isMultiple(of: 2)
    if index == 0 {
        // Preserve the welcome screen and its exact wave position. Only the
        // unused lower area carries the first caption.
        place(image, in: canvas, radius: 0, context: ctx)
        gradient(ctx, [color(0xF6F8FC, 0), color(0xDCEBFF), color(0x96BFFF)],
                 CGPoint(x: 0, y: 1760), CGPoint(x: 0, y: 2900))
        ribbon(ctx, light: true, y: 2645, phase: 0.13, height: 221)
        headline(scene, centerY: 2150, dark: false)
    } else {
        let bg = dark ? [0x080f20, 0x132754, 0x235ed0] : [0xf6fbff, 0xcce5ff, 0x87adfb]
        gradient(ctx, bg.map { color($0) }, CGPoint(x: 60, y: 100), CGPoint(x: 1250, y: 2910))
        ribbon(ctx, light: !dark, y: 1020, phase: CGFloat(index) * 0.19, height: 270)
        ribbon(ctx, light: !dark, y: 2530, phase: CGFloat(index) * 0.25, height: 282)
        let wordmark = text("FlowPath News", size: 77, weight: .bold, ink: color(dark ? 0xf7fbff : 0x0c1e41))
        let left = (mid - (wordmark.size().width + 121) / 2).rounded()
        place(icon, in: CGRect(x: left, y: 106, width: 100, height: 100), radius: 23, context: ctx)
        wordmark.draw(at: CGPoint(x: left + 121, y: 156 - wordmark.size().height / 2))
        headline(scene, centerY: 440, dark: dark)
        let window = width == 1320 ? scene.large : scene.medium
        let top = (window.lowerBound / 730 * CGFloat(height)).rounded()
        let bottom = (window.upperBound / 730 * CGFloat(height)).rounded()
        let crop = image.cropping(to: CGRect(x: 0, y: top, width: CGFloat(width), height: bottom - top))!
        let w = min(1192, 2020 * CGFloat(width) / (bottom - top))
        let h = w * (bottom - top) / CGFloat(width)
        let frame = CGRect(x: mid - w / 2, y: 1700 - h / 2, width: w, height: h)
        let edge = CGPath(roundedRect: frame, cornerWidth: 80, cornerHeight: 80, transform: nil)
        ctx.saveGState()
        ctx.setShadow(offset: CGSize(width: 0, height: -27), blur: 64, color: color(0x031437, 0.36).cgColor)
        ctx.addPath(edge)
        ctx.setFillColor(color(0x0f141d).cgColor)
        ctx.fillPath()
        ctx.restoreGState()
        place(crop, in: frame, radius: 80, context: ctx)
        ctx.addPath(edge)
        ctx.setStrokeColor(color(0xffffff, dark ? 0.32 : 0.55).cgColor)
        ctx.setLineWidth(5)
        ctx.strokePath()
    }
    try save(ctx, to: output.appendingPathComponent(file))
    print(file)
}

func save(_ ctx: CGContext, to url: URL) throws {
    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
    let png = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
    CGImageDestinationAddImage(png, ctx.makeImage()!, nil)
    precondition(CGImageDestinationFinalize(png))
}

for (width, height) in [(1320, 2868), (1206, 2622)] {
    for (i, scene) in scenes.enumerated() {
        try render(scene, index: i, width: width, height: height)
    }
}

// Review files live outside both screenshot upload directories.
func proof(_ width: Int, _ height: Int) -> CGContext {
    let c = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                      bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
    c.interpolationQuality = .high
    return c
}
let strip = proof(2122, 769)
strip.setFillColor(color(0x0c111d).cgColor)
strip.fill(CGRect(x: 0, y: 0, width: strip.width, height: strip.height))
for (i, scene) in scenes.enumerated() {
    let frame = load(output.appendingPathComponent("1320x2868/\(scene.name).png"))
    strip.draw(frame, in: CGRect(x: 26 + 348 * i, y: 26, width: 330, height: 717))
}
try save(strip, to: review.appendingPathComponent("gallery.png"))
precondition(icon.width == 1024 && icon.height == 1024)
for side in [40, 58, 60, 80, 87, 120, 180] {
    let c = proof(side, side)
    c.draw(icon, in: CGRect(x: 0, y: 0, width: side, height: side))
    try save(c, to: review.appendingPathComponent("icons/AppIcon-\(side).png"))
}
