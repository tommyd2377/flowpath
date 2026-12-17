# iPhone release testing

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

Apple saved the English (U.S.) beta description below and it matched after a reload. The build-specific testing instructions remain local until a build is uploaded. The offline iPhone 18 Pro run passed four model tests and four UI tests, including the two About link checks.

### Beta description

FlowPath News lets you talk through a current news briefing. Choose one of seven AI voices, ask about a story, compare possible outcomes and follow links to the reporting. The app needs an internet connection. No account is required.

### What to test

1. Open a story. Confirm you can read the briefing and preview voices before granting microphone access.
2. Choose a voice and turn on live captions. Tap the waveform, review the sharing prompt and allow microphone access. Ask “What happened in this story?” Check that the reply refers to the headline you chose.
3. Interrupt with “Give me the short version.” Then open a possible next step and ask “What would have to happen for this to play out?” Check whether the answer follows the path now on screen.
4. Tap the waveform to stop. Start another conversation, then put the app in the background. Confirm that the microphone stops and the app waits for you to start again.
5. Try again on headphones if available. If something fails, include the build, iPhone model, iOS version, audio route, the screen you were on and what you expected. Leave out private audio and personal details.

## Private walkthrough for review

After confirming the candidate on a real iPhone, record a short uninterrupted walkthrough with unrelated notifications hidden. Start on the Home Screen, open the app, show the live briefing and voice picker, select a story, show the consent prompts, ask a question, interrupt, compare paths and stop the session. Include a source and the About controls. Check that the recording shows the interactions and captures intelligible audio before relying on it. Keep personal information out of the recording. Re-record if the submitted build changes what a reviewer will see.

## Device checks

- Repeat installation and version verification for any new candidate, including the processed TestFlight build.
- Check first launch, consent acceptance and refusal, microphone permission acceptance and denial, and recovery through Settings.
- Load the briefing, open and refresh stories, explore paths, return to the list and open source links.
- Preview each available voice, select one, start a session and verify the selected voice.
- Test speech recognition, an interruption, and voice awareness of the visible story and current path.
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
