# FlowPath News for iPhone

Open [FlowPathNews.xcodeproj](FlowPathNews.xcodeproj) in Xcode and choose the shared **FlowPathNews** scheme. The SwiftUI application targets iPhone, iOS 17 and newer, in portrait. The distribution bundle identifier is `me.thomasdevito.flowpathnews`. For device testing use the separate test identifier below. The project references the seven existing WAV files in the repository's public/voices directory. Keep that directory beside ios when checking out the project.

## Running the app

Normal launches use the existing HTTPS and WebSocket endpoints at flowpathapp.com. Opening the app can trigger paid ranking when the briefing expires. Opening a story or starting voice may consume additional API usage. The app needs no OpenAI key. Provider selection, instructions, context retention and usage limits belong to the hosted service.

For a fully offline preview use a **Debug** build with the launch argument `-offline`. It uses a fictional briefing, disables voice calls, and isolates preview preferences. The seven bundled voice samples work without a microphone. `-resetPreview` resets only this preview's settings. Release builds exclude this preview and the screenshot shortcuts.

Run the test scheme in Debug on an idle iPhone simulator. For example, after choosing an available destination with `xcrun simctl list devices available`, run this from the repository root.

```sh
xcodebuild -project ios/FlowPathNews.xcodeproj -scheme FlowPathNews \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.2' \
  -parallel-testing-enabled NO test
```

A generic iPhone build can be checked locally without signing or uploading.

```sh
xcodebuild -project ios/FlowPathNews.xcodeproj -scheme FlowPathNews \
  -destination 'generic/platform=iOS' -configuration Release CODE_SIGNING_ALLOWED=NO build
```

## Build 15 phone checks

The separate **FlowPath News Test** build uses these command-line overrides at the end of the Xcode build command. Keep the normal app target and installed app intact.

```sh
xcodebuild -project ios/FlowPathNews.xcodeproj -scheme FlowPathNews -configuration Release \
  -destination 'generic/platform=iOS' CURRENT_PROJECT_VERSION=15 PRODUCT_BUNDLE_IDENTIFIER=me.thomasdevito.flowpathnews.test \
  'INFOPLIST_KEY_CFBundleDisplayName=FlowPath News Test' \
  SWIFT_ACTIVE_COMPILATION_CONDITIONS=FLOWPATH_DIAGNOSTICS
```

- On the briefing, try “Give me more headlines”, then ask for a quick summary. Stay on the list. With one headline highlighted, ask for a deeper comparison. Verify **Story**, **Answer** and **Sources** by swiping and by voice. Sources are also available before a follow-up.
- End the conversation manually. Tap **Continue conversation** and ask about the last answer. Repeat with **Start fresh** to clear prior dialogue. Test the warning about 30 seconds before the hosted limit and confirm the microphone stays off until you choose to reconnect.
- In the optional interview, skip a question and correct an answer. Agree to finish by voice or tap **Finish interview**. Check for a brief saved confirmation without a review sheet. Relaunch and check **About → Your Briefing**. Canceling a retake should keep the previous profile. You can also edit or delete it there. Manual setup and **Read without voice** work without the microphone.
- Check that the screen stays awake during a hands-free interview or news conversation and returns to normal Auto-Lock afterward. Switching apps or locking manually should end the session.
- Check that the wave starts near the upper third of the screen, grows with either speaker and settles between turns. With voice off, hold a headline to preview the summary, lift to dismiss it, and tap to open. A drag should still scroll. With voice on, the highlight should survive a pause and a follow-up, move to a new subject and clear on manual browsing, “let me read” or hangup.
- Open a story and ask for a comparison that requires web research. Check for “Searching the web…” and “Preparing your answer…” above the carousel. Check both panels extend to the bottom and their last lines can scroll above the home indicator. Say “back to the main story” from Answer, then “all stories”, then “back to the original article”. The answer should remain available.
- Wait for the briefing to be ready. Confirm that tapping the waveform moves it to the top as the stories appear. Compare **Open up number five** against the actual fifth headline. Try two separate scroll requests, then **Go back**. Check that saying **Hey** alone leaves the page alone.
- In an ordinary conversation, give a time preference for today. Reopen **Your Briefing** to check that the saved time has stayed the same.

The saved profile lives in a protected app-support directory excluded from backups. Voice interview audio and temporary transcripts are processed by OpenAI. Interview text is excluded from issue reports. The app keeps the first three stories and ranks the remaining headlines on the phone. Only the resulting ID order, preferred depth and available minutes accompany a personalized voice session. Each session still has a five-minute maximum.

## Reporting issues

### Public reports

With developer diagnostics off, tap **Mark issue** during a news conversation, then **Review marked issue** after ending it. A mark keeps up to 90 seconds of prior activity and ten seconds afterward. Up to five marks remain in memory until discarded, sent to Mail, cleared by permission withdrawal or the process exits. If the voice ends before you mark anything, open **About → Report an issue** within 90 seconds to opt into recent details. You can also write a report without a call.

Check the preview with and without technical details. It should show only the chosen category, optional note and, when included, app and iOS versions, screen names and timed event labels. The timeline excludes interview activity, audio, transcripts, headlines, screenshots and identifiers. **Copy report** expires after ten minutes on this iPhone. With Mail set up, verify **Review in Mail** opens a draft addressed to flowpathsupport@icloud.com and cancel it without sending. Without Mail, check that the address and copy option are available. Confirm inbox delivery separately before release.

### Developer diagnostics

The local test build includes diagnostics through `SWIFT_ACTIVE_COMPILATION_CONDITIONS=FLOWPATH_DIAGNOSTICS`. Normal Release builds omit those controls. The offline simulator shortcuts still require Debug.

1. In About → Diagnostics, enable **Record diagnostics** before starting a conversation. This setting starts off on each app launch.
2. Start inside a story. Try “scroll down” twice, “show me the sources,” then “take me back to all the articles.” Check the list, ask about the second story and open it. A drag should interrupt voice scrolling. Reaching an edge should be reported accurately.
3. Ask “What might happen next?” and then for a comparison. A single **More context** card should update, with **Reporting & sources** still available.
4. Tap **Mark issue** during a problem or use About → Diagnostics within 90 seconds of disconnecting. Look for the session end reason. The app saves up to 90 seconds of prior events and 10 seconds afterward, or until the conversation ends. It keeps up to 12 reports for seven days, with cleanup when the recorder refreshes. No audio or screenshots are saved.
5. Open a saved report in About → Diagnostics. Match request and turn IDs to compare the phone's observations with the analyst context, tool calls, measured movement and results. Conversation text is omitted from the preview and share output unless you enable **Include conversation text**. Review before sharing. Delete reports there when done.
6. While the voice is speaking, ask it to open the highlighted story or return to all stories. Ask a substantive follow-up about a highlighted story and check the story and follow-up card appear. A report records whether the phone received a card and any discarded display revision.

## Reuse for Studio

- **FlowPathKit** is a local Swift package. VoiceConnection coordinates the configured guest endpoint, WebSocket, SDP exchange, caption preferences, connection cleanup and duration. VoiceMedia manages WebRTC, iOS audio routes, permission, interruptions and levels. VoicePicker uses named audio resources from the host app.
- **ConversationLayout** pins the host's controls above a dynamic area of native SwiftUI views. VoiceWaveform renders audio levels and respects Reduce Motion. Studio can supply its own controls, palette, selectable voices and lower views.
- **FlowPathNews** owns the briefing, refresh timestamps, story analysis, consent and the News service's action and display formats. FlowPathKit’s ContentAnchor measures visible native elements inside the flowViewport coordinate space. NewsViewport maps them to structured acknowledgements for the voice service. No screenshot or device-wide screen recording is needed.
- A Studio host needs its own configuration, data permissions and adapter mapping its allowed components and actions to the shared module. Executable code is never loaded from a creator prompt.

## Distribution

See the [release packet](../release/app-store/README.md) and [screenshot procedure](../release/app-store/en-US/screenshots/README.md). An unsigned device build and a simulator run are separate from real-device audio verification, TestFlight and App Review.
