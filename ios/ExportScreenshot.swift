// Convert a native simulator PNG into an opaque sRGB App Store screenshot.
// Reject early frames that have only the status bar and a blank launch screen.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let source = URL(fileURLWithPath: CommandLine.arguments[1]) as CFURL
let target = URL(fileURLWithPath: CommandLine.arguments[2]) as CFURL
guard let input = CGImageSourceCreateWithURL(source, nil),
      let image = CGImageSourceCreateImageAtIndex(input, 0, nil),
      let rgb = CGColorSpace(name: CGColorSpace.sRGB),
      let context = CGContext(data: nil, width: image.width, height: image.height,
                              bitsPerComponent: 8, bytesPerRow: image.width * 4, space: rgb,
                              bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue),
      let data = context.data?.assumingMemoryBound(to: UInt8.self) else { exit(1) }
context.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
var light = 0
var dark = 0
for row in stride(from: image.height / 6, to: image.height * 9 / 10, by: 4) {
    for x in stride(from: 0, to: image.width, by: 4) {
        if data[(row * image.width + x) * 4 + 1] > 160 { light += 1 }
        else { dark += 1 }
    }
}
guard light > 1100, dark > 1100, let frame = context.makeImage(),
      let output = CGImageDestinationCreateWithURL(target, UTType.png.identifier as CFString, 1, nil) else { exit(1) }
CGImageDestinationAddImage(output, frame, nil)
guard CGImageDestinationFinalize(output) else { exit(1) }
