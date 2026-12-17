// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "FlowPathKit",
    platforms: [.iOS(.v17)],
    products: [.library(name: "FlowPathKit", targets: ["FlowPathKit"])],
    dependencies: [.package(url: "https://github.com/stasel/WebRTC.git", exact: "159.0.0")],
    targets: [.target(name: "FlowPathKit", dependencies: [.product(name: "WebRTC", package: "WebRTC")])]
)
