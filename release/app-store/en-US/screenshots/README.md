# iPhone screenshots for version 1.1 (20)

[Preview both sizes](../preview.html) or [review the full strip](../gallery.png). Use the six PNGs inside each size in [Build-20](Build-20) in this order. Match the display size in [Media Manager](https://appstoreconnect.apple.com/apps/6846847508/distribution/ios/version/inflight/media-manager/iphone) and review the selected order after saving.

| Order | Screen | Caption | 1320 × 2868 | 1206 × 2622 |
| --- | --- | --- | --- | --- |
| 1 | Opening waveform | Talk through today’s news. | [Large](Build-20/1320x2868/00-welcome.png) | [Medium](Build-20/1206x2622/00-welcome.png) |
| 2 | Top stories | Pick a story. Start talking. | [Large](Build-20/1320x2868/01-briefing.png) | [Medium](Build-20/1206x2622/01-briefing.png) |
| 3 | Story and context | Find out why it matters. | [Large](Build-20/1320x2868/02-story.png) | [Medium](Build-20/1206x2622/02-story.png) |
| 4 | Follow-up answer | “What happens next?” | [Large](Build-20/1320x2868/03-answer.png) | [Medium](Build-20/1206x2622/03-answer.png) |
| 5 | Sources and uncertainties | Check the sources. | [Large](Build-20/1320x2868/04-sources.png) | [Medium](Build-20/1206x2622/04-sources.png) |
| 6 | Voice picker | Choose from seven voices. | [Large](Build-20/1320x2868/05-voices.png) | [Medium](Build-20/1206x2622/05-voices.png) |

The opening shot uses the complete first-run screen with the default Light appearance. The waveform sits 65% up from the bottom and the caption fits below the controls. The remaining shots frame crops of the native UI on alternating blue backgrounds. Each size uses its own [native captures](../captures/Build-20). The offline edition uses fictional publishers and stories. Compare the signed release with these screens before uploading. The earlier [Build 15 screenshots](Build-15) show the previous design.

## Reproduce the gallery

From the repository root, use an idle, booted simulator with the corresponding Debug build installed. Set DEVICE to its UDID and SIZE to either 1320x2868 or 1206x2622. The capture script uses the offline edition and terminates the prior simulator app session. Repeat the capture command with the other simulator and size before rendering.

```sh
ios/capture-screenshots.sh "$DEVICE" "/private/tmp/FlowPathNews-captures/$SIZE"
swift ios/StoreGallery.swift /private/tmp/FlowPathNews-captures /private/tmp/FlowPathNews-listing
```

Check for animation frames, cropped text, dates, spelling and crisp edges on both sizes. Inspect every file with `sips -g pixelWidth -g pixelHeight -g hasAlpha`. Check [Apple’s screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) before publishing.

## App icon

The [1024 × 1024 opaque master](../../../../ios/FlowPathNews/Assets.xcassets/AppIcon.appiconset/AppIcon-1024.png) is the source for the iOS app icon. [Xcode builds the additional sizes](https://developer.apple.com/documentation/xcode/configuring-your-app-icon). The [40, 58, 60, 80, 87, 120 and 180 px previews](../icons) are for visual checks outside the asset catalog. The [original dark icon](../../../../ios/FlowPathNews/Assets.xcassets/AppIcon.appiconset/AppIcon-dark.png) ships alongside the default white icon. iOS controls their appearance separately from the app’s own setting. Keep the contact sheet, icon proofs and source captures out of the screenshot slots.
