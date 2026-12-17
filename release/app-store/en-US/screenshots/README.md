# iPhone screenshots

Verified in [Media Manager](https://appstoreconnect.apple.com/apps/6846847508/distribution/ios/version/inflight/media-manager/iphone) on December 13, 2026. After reopening the English (U.S.) version, both Dynamic Island sizes showed five selected images in the order below. The medium group uses 1206 × 2622 and the large group uses 1320 × 2868. No header artwork or preview video was added.

For new captures, use the native app with the offline edition of fictional stories and publishers. Keep the order of briefing, selected story, possible paths, comparison, then voice selection. The voice sheet uses the actual bundled voices. Review every image against the signed version before publishing.

From the repository root, choose an idle booted iPhone simulator with the latest Debug build installed. Set DEVICE to that simulator’s UDID. Capture each size into its own new directory. The script launches only a build with the offline preview and will terminate its prior session.

```sh
ios/capture-screenshots.sh "$DEVICE" "/private/tmp/FlowPathNews-$DEVICE"
```

For the two sizes used in FilmPulse, check portrait PNGs at 1320 × 2868 and 1206 × 2622 pixels. Inspect the status bar, top and bottom safe areas, content, font scaling, dates, and whether each PNG is opaque. Recheck [Apple's screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) at submission time.

## Local review set

[View all ten images](../preview.html) in the local product-page preview. These are December 13 simulator captures using the app's own native views with the offline edition. They include a fictional solar energy story. The third view shows an expanded path and its assumptions. Check the status bar, narrative and screenshot order against the final release build before any upload.

| View | iPhone 18 Pro Max | iPhone 18 Pro |
| --- | --- | --- |
| Briefing | [Large](1320x2868/01-briefing.png) | [Medium](1206x2622/01-briefing.png) |
| Story | [Large](1320x2868/02-story.png) | [Medium](1206x2622/02-story.png) |
| Possible path | [Large](1320x2868/03-explore.png) | [Medium](1206x2622/03-explore.png) |
| Comparison | [Large](1320x2868/04-comparison.png) | [Medium](1206x2622/04-comparison.png) |
| Voice selection | [Large](1320x2868/05-voices.png) | [Medium](1206x2622/05-voices.png) |
