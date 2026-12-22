# iPhone release testing

## December 22, 2026 · 1.1 (20)

- The publisher submitted 1.1 (20). App Store Connect showed **Waiting for Review** after the English (U.S.) [listing](en-US/listing.md) was updated to use the original 1.0 promotional text and description with one revised sentence about the ten-minute limit. What’s New stayed unchanged.

- The publisher checked FlowPath News Test on the iPhone 16e after the headline list fix. The build passed 57 unit tests and seven focused offline UI checks. Preparing the listing did not include a new live voice call.
- Xcode validated and uploaded the signed iPhone release archive to App Store Connect. The app's debug symbols match the release binary. Apple warned that the separate WebRTC framework symbols were missing, which can limit crash reports for that framework.
- Verified the saved English (U.S.) promotional text, description, What's New and App Review notes. Media Manager showed the same six build 20 screenshots in order at both 1320 × 2868 and 1206 × 2622.
- After the publisher saved the encryption answers, App Store Connect cleared the missing compliance notice. The [version draft](https://appstoreconnect.apple.com/apps/6846847508/distribution/ios/version/inflight) reached **Ready for Review** with 1.1 (20) as its only item. The publisher retains the final **Submit for Review** action. Automatic release after approval, territories, pricing and the published privacy answers were unchanged.

## December 22, 2026 · 1.1 (19)

- Xcode updated **FlowPath News Test** on the iPhone 16e from 1.1 (18) to 1.1 (19) and verified the installed version. The App Store app was left alone.
- All 57 unit and 27 offline UI tests passed on an iPhone 16 with iOS 18.5. They cover the preset colors, custom color storage and contrast, the presence of the system picker, interview setup after relaunch, and dismissing the keyboard without closing the report. The simulator still logged a frame warning when the keyboard appeared. The note and preview remained available after dismissal.
- All 462 server tests passed. Simulated searches cover changing a question during a search, unavailable results and failed spoken summaries. Health checks passed on both News sites and the voice host. Check a revised question in a live conversation on the phone and try the custom color spectrum in both appearances before submission.
- The local Release archive passed signature and privacy manifest checks. It contains version 1.1 (19), the App Store bundle ID, the News voice host, seven audio samples, both opaque 1024 px icon variants and the app’s debug symbols. The Test-only transcript option and offline launch flags were absent. Both local screenshot sets have six opaque RGB images, checked at 1320 × 2868 and 1206 × 2622. Apple validation and upload are pending.

## December 22, 2026 · 1.1 (18)

- Xcode installed **FlowPath News Test** in place on the paired iPhone 16e and read back 1.1 (18), previously 1.0 (17). The install left the App Store bundle alone. Launch and live voice testing on the phone remain with the publisher.
- All 56 unit and 27 UI tests passed on an iPhone 16 simulator with iOS 18.5. The offline tests covered switching appearance, choosing all six colors, retaining settings after relaunch, the interview, previews, navigation, the time extension, grouped reports and in-app help. The time and voice responses used test data. Verify the microphone, timing and interruptions on a real call. Check Reduce Motion on the phone.
- The earlier “Invalid frame dimension” warning recurred as the keyboard opened in Your Briefing on iOS 18.5. A focused retest verified that the name field remained above the keyboard and both it and Done were tappable. Done, tapping outside and swiping down all preserved the name. The warning remains unexplained.
- The local signed release archive has the regular app identifier, version 1.1 (18), the dedicated News voice host, seven voice samples, two opaque 1024 px icons and both microphone and camera explanations. Both privacy manifests passed syntax checks. Release omits the Test-only transcript controls and simulation flags. The archive includes the app’s debug symbols. Recheck WebRTC symbols during Apple validation.
- Both sets of [six screenshots](en-US/screenshots/README.md) use offline sample content with the default light appearance. This local verification does not include Apple validation, upload or review.

## December 18, 2026 · 1.0 (14) local checks

- The unsigned Release build includes AppIcon, version 1.0 (14) and both permission explanations. Verify the signed archive and successful processing separately.
- All 45 unit tests and 10 selected offline UI tests passed, including the public report preview, recipient, interview and opening waveform. SwiftUI logged one invalid frame dimension warning in the interview settings test. Recheck that screen on a device.
- Confirm delivery to the monitored support alias and verify the Mail and copy flows on an iPhone before submission. No email was sent during offline testing.

## December 14, 2026 · 1.0 (5) device check

- The paired iPhone 16e reported build 4 before the in-place installation and build 5 afterward. The Release signature passed verification. The install did not launch the app or upload it to Apple.
- All 20 unit tests and seven offline UI tests passed. They cover the hangup confirmation arriving after the event stream closes, actual disconnects, interruption detection, active and idle waveform response, the shared stop control, the pinned progress indicator and the spoken story highlight.
- The shared service change in `18c48ef` removed the second spoken introduction when reporting arrives. All 333 server tests and 89 fixture browser tests passed. GitHub checks passed and the production deployment matched the commit. The public health endpoint reported configured voice and WebSocket transport.
- On the phone, check volume during pauses and interruptions, the waveform for both speakers, and stopping and restarting a conversation. Ask about another story, confirm the highlight follows it and ask a follow-up after the reporting loads. Live speech remains a manual check.

## December 14, 2026 · 1.0 (4) device check

- The paired iPhone 16e reported build 3 before the in-place update and build 4 afterward. The signed Release build passed signature verification. No live conversation was started during installation.
- All 15 unit tests and four offline UI tests passed. A separate iPhone 18 Pro simulator comparison counted waveform Canvas draws with synthetic meter readings every 50 ms. The median interval fell from 50.0 to 16.7 ms idle and from 33.3 to 16.7 ms with simulated speech. These measurements cover drawing callbacks only.
- The tester confirmed the side buttons worked on build 3. Build 4 removes the slider and retains the same audio routing and interruption behavior. Check the buttons, volume stability and waveform on the physical phone.

## December 14, 2026 · 1.0 (3) unsigned local check

- The generated app Info.plist contains the camera and microphone explanations. WebRTC includes camera APIs. FlowPath News uses only the audio track and requests only microphone access.
- The local Release build used `CURRENT_PROJECT_VERSION=3`. Verify the next unused number, check both keys in the signed archive, then validate and upload only with approval.

## December 14, 2026 · 1.0 (2) TestFlight processing issue

- Apple reported ITMS-90683 after upload. The archived build lacks `NSCameraUsageDescription` and its bundled WebRTC framework references camera APIs. Apple requires a replacement binary.
- Local deep code signature verification passed for `me.thomasdevito.flowpathnews`. The app and dSYM arm64 UUIDs match. Both privacy manifests and all seven voice samples are present. Xcode warned that WebRTC.framework lacks a matching dSYM. This limits symbolication of crash frames inside WebRTC.
- The primary icon is named AppIcon. The compiled asset catalog contains the web mark as an opaque 1024 × 1024 icon. The archive also has an iPhone Home Screen icon. [Apple receives the icon with the build](https://developer.apple.com/help/app-store-connect/manage-app-information/add-an-app-icon).
- About now links to support and privacy, with a collapsed support reference. Check both links on a phone. Confirm the voice prompt explains that voice also enables story analysis.
- Xcode 27.2 used automatic signing for Apple validation and upload, with automatic build renumbering disabled. Validation passed. At 8:06 AM Eastern, Xcode confirmed upload success and the start of Apple processing. Check [TestFlight](https://appstoreconnect.apple.com/teams/10516fd3-7963-45a9-8952-2e05fd86fc5c/apps/6846847508/testflight) for build status, export requirements and tester access before device testing.

## December 13, 2026 · 1.0 (1)

| Check | Result |
| --- | --- |
| Physical install | A paired iPhone 16e reported FlowPath News 1.0 (1), `me.thomasdevito.flowpathnews`, after installation. The installation check did not launch the app. |
| Signed Release archive | Xcode Organizer archive “FlowPath News 1.0 (1) - Device QA” passed local deep signature verification. iPhoneOS 27.2 SDK, iOS 17 minimum, seven bundled voice samples. |
| Symbols and privacy files | The arm64 app and its dSYM UUIDs match. Both the app and WebRTC include privacy manifests. No separate WebRTC dSYM was found in the archive. Check for symbol warnings during distribution validation. |
| Screenshots | Five opaque RGB PNGs per size, 1320 × 2868 and 1206 × 2622. Each sequence runs from briefing to voice picker. The examples use the native simulator's fictional briefing. |
| Pending | Physical voice and network tests, Apple distribution validation, upload, processing, TestFlight and App Review. |

## TestFlight information

The earlier beta description was saved on December 13. The text below is proposed for build 14.

### Beta description

Ask a question in the middle of your morning briefing. FlowPath News lets you talk through U.S. and world headlines with an AI news analyst, compare answers with the reporting, and choose from seven voices. A short, optional interview sets your topics and pace. You can also read without the microphone. Internet access is required. No sign-in is needed.

### What to test

1. Try the optional interview or skip ahead to the briefing. Check that you can change your preferences under About → Your Briefing.
2. Choose a voice, preview it and enable live captions. Start with a headline and ask “What changed today?” Check that the reply follows the highlighted story.
3. Interrupt with “Give me the short version.” Then ask a deeper question and swipe through Story, Answer and Sources. Ask to go back to all stories.
4. Tap the flag during a news conversation. End the conversation and review your mark. Try hiding the technical details, copying the preview and discarding the mark. Leave personal information out of any notes.
5. Try Continue conversation and Start fresh. Check that leaving the app stops the microphone. Repeat with headphones if available.

## Private walkthrough for review

After confirming the candidate on a real iPhone, record a short uninterrupted walkthrough with unrelated notifications hidden. Start on the Home Screen, open the app, show the live briefing and voice picker, select a story, show the consent prompts, ask a question, interrupt, show a follow-up answer and stop the session. Include a source and the About controls. Check that the recording shows the interactions and captures intelligible audio before relying on it. Keep personal information out of the recording. Re-record if the submitted build changes what a reviewer will see.

## Device checks

- Repeat installation and version verification for any new candidate, including the processed TestFlight build.
- Check first launch, consent acceptance and refusal, microphone permission acceptance and denial, and recovery through Settings.
- Load the briefing, open and refresh stories, explore answers, return to the list and open source links.
- Preview each available voice, select one, start a session and verify the selected voice.
- Test speech recognition, an interruption, and voice awareness of the visible story and current panel.
- During a reply, use both side buttons to adjust the voice. Listen for volume changes while quiet and when interrupting. Repeat with Bluetooth headphones. Confirm a voice session never asks for camera access.
- Check waveform motion while idle, connecting, talking and scrolling through stories. With Reduce Motion enabled, check that the wave stays in place.
- End and restart a session. Verify the inactivity and maximum-duration limits, while noting any earlier provider cutoff.
- Test incoming calls, headphones, Bluetooth changes, audio interruptions, backgrounding, network loss and reopening the app. Confirm the microphone and connection close appropriately.
- Check small and large iPhone layouts, Dynamic Type, VoiceOver, reduced motion and tappable areas. Test the whole visible area of each button.
- Review behavior when stories fail to load, no internet is available, consent is declined or the microphone is unavailable.

## Release checks

- Validate the production backend, provider access, sources and any applicable usage limits without exposing credentials. Any agent-driven live paid request requires the specific approval and budget in the project rules.
- Capture accurate screenshots from the final native build in Apple's required device sizes. Check the selected images and order in the listing separately from the asset library.
- Prepare complete reviewer notes and, if useful, a physical-device walkthrough recording. Check that notes and attachments actually save.
- Verify the selected build, privacy label, age rating, content rights, support and privacy URLs, availability territories and release setting before the publisher submits.

Apple's [screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/) and [App Review guidelines](https://developer.apple.com/app-store/review/guidelines/) should be rechecked at submission.
