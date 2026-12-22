import AppKit

let root = "ios/FlowPathNews/Assets.xcassets"
func light(_ input: String, _ output: String, rounded: Bool) {
    let image = NSImage(contentsOfFile: input)!
    let size = Int(image.size.width)
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    let bounds = NSRect(x: 0, y: 0, width: size, height: size)
    if rounded { NSBezierPath(roundedRect: bounds, xRadius: CGFloat(size) * 0.225, yRadius: CGFloat(size) * 0.225).addClip() }
    NSColor.white.setFill()
    bounds.fill()
    let path = NSBezierPath()
    let s = CGFloat(size) / 80
    for points: [(CGFloat, CGFloat)] in [[(20,20),(64,20),(54,30),(20,30)],[(20,35),(57,35),(47,45),(20,45)],[(20,50),(49,50),(39,60),(20,60)]] {
        path.move(to: NSPoint(x: points[0].0*s, y: CGFloat(size)-points[0].1*s))
        for p in points.dropFirst() { path.line(to: NSPoint(x: p.0*s, y: CGFloat(size)-p.1*s)) }
        path.close()
    }
    path.addClip()
    image.draw(in: bounds)
    NSGraphicsContext.restoreGraphicsState()
    let result: NSBitmapImageRep
    if rounded {
        result = bitmap
    } else {
        // Copy the RGB channels to an opaque PNG without recompression.
        let opaque = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 3, hasAlpha: false, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: size * 3, bitsPerPixel: 24)!
        let source = bitmap.bitmapData!
        let dest = opaque.bitmapData!
        for y in 0..<size {
            for x in 0..<size {
                let src = y * bitmap.bytesPerRow + x * 4
                let dst = y * opaque.bytesPerRow + x * 3
                dest[dst] = source[src]
                dest[dst + 1] = source[src + 1]
                dest[dst + 2] = source[src + 2]
            }
        }
        result = opaque
    }
    try! result.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: output))
}
light("\(root)/AppIcon.appiconset/AppIcon-dark.png", "\(root)/AppIcon.appiconset/AppIcon-1024.png", rounded: false)
for scale in 1...3 { light("\(root)/Logo.imageset/Logo-\(scale)x-dark.png", "\(root)/Logo.imageset/Logo-\(scale)x.png", rounded: true) }
