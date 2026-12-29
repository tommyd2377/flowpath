# FlowPath News for iPhone

Open [FlowPathNews.xcodeproj](FlowPathNews.xcodeproj) in Xcode and choose the shared **FlowPathNews** scheme. The SwiftUI application targets iPhone, iOS 17 and newer, in portrait. The distribution bundle identifier is `me.thomasdevito.flowpathnews`. For device testing use the separate test identifier below. The project references the seven existing WAV files in the repository's public/voices directory. Keep that directory beside ios when checking out the project.

## Running the app

In version 1.1, the briefing and story requests use flowpathapp.com. Both iPhone builds use the dedicated News voice service on Google Cloud Run for guest sessions and WebSocket connections. Opening the app can trigger paid ranking when the briefing expires. Opening a story or starting voice may consume additional API usage. The app needs no OpenAI key. Provider selection, instructions, context retention and usage limits belong to the hosted service.

For a fully offline preview use a **Debug** build with the launch argument `-offline`. It uses a fictional briefing, disables voice calls, and isolates preview preferences. The seven bundled voice samples work without a microphone. `-resetPreview` resets only this preview's settings. Release builds exclude this preview and the screenshot shortcuts.

Run the test scheme in Debug on an idle iPhone simulator. For example, after choosing an available destination with `xcrun simctl list devices available`, run this from the repository root.

```sh
xcodebuild -project ios/FlowPathNews.xcodeproj -scheme FlowPathNews \
  -destination 'platform=iOS Simulator,name=iPhone 18 Pro Max,OS=27.2' \
  -parallel-testing-enabled NO test
```

For offline extension UI testing add `-simulateVoice -simulateTimeWarning` to `-offline`, skip the interview, open the briefing and tap the waveform. Confirm **Add 5 minutes** leaves the same call active and the waveform still ends it. This preview simulates confirmation. The socket tests exercise timing and hangup separately. A hosted check needs a server advertising `canExtend`, a compatible iPhone build and explicit live-test approval. On shorter hosts only the warning appears. **Continue conversation** after a stop always starts a new call.

A generic iPhone build can be checked locally without signing or uploading.

```sh
xcodebuild -project ios/FlowPathNews.xcodeproj -scheme FlowPathNews \
  -destination 'generic/platform=iOS' -configuration Release CODE_SIGNING_ALLOWED=NO build
```

## Version 1.1 (20) phone checks

The separate **FlowPath News Test** build uses these command-line overrides at the end of the Xcode build command. Keep the normal app target and installed app intact.

```sh
xcodebuild -project ios/FlowPathNews.xcodeproj -scheme FlowPathNews -configuration Release \
  -destination 'generic/platform=iOS' CURRENT_PROJECT_VERSION=20 PRODUCT_BUNDLE_IDENTIFIER=me.thomasdevito.flowpathnews.test \
  'INFOPLIST_KEY_CFBundleDisplayName=FlowPath News Test' \
  FLOWPATH_NEWS_VOICE_ORIGIN=https://flowpath-news-voice-317729996674.us-east4.run.app \
  SWIFT_ACTIVE_COMPILATION_CONDITIONS=FLOWPATH_DIAGNOSTICS
```

- Light with blue accents is the default. Switch to Dark in **About → Appearance**, then tap the voice name and choose one of the 12 presets or **Custom color** under **App color**. Verify the accent on Story, Answer and Sources. Relaunch to verify both settings persist on the device and the voice stays selected. Test the Home Screen’s Light and Dark icon appearances separately. iOS chooses the icon independently of the in-app setting.
- Confirm the welcome screen keeps the wave 65% up the screen and goes straight from **Tap the waveform to begin** to **Read without voice**. Test the hold preview and the story slide with Reduce Motion on and off.
- With voice on and off, scroll the headlines. Cards should scroll through the bottom edge, and the last card should rest fully above the home indicator.
- On the briefing, try “Give me more headlines”, then ask for a quick summary. Stay on the list. With one headline highlighted, ask for a deeper comparison. Verify **Story**, **Answer** and **Sources** by swiping and by voice. Sources are also available before a follow-up.
- End the conversation manually. Tap **Continue conversation** and ask about the last answer. Repeat with **Start fresh** to clear prior dialogue. Test the warning about 30 seconds before the hosted limit and confirm the microphone stays off until you choose to reconnect.
- With no saved profile, choose **Skip for now**. The interview should stay out of the way for the current run and be offered again after a full relaunch.
- In the optional interview, skip a question and correct an answer. Agree to finish by voice or tap **Finish interview**. Check for a brief saved confirmation without a review sheet. Relaunch and check **About → Your Briefing**. Canceling a retake should keep the previous profile. You can also edit or delete it there. Manual setup and **Read without voice** work without the microphone.
- Check that the screen stays awake during a hands-free interview or news conversation and returns to normal Auto-Lock afterward. Switching apps or locking manually should end the session.
- Check that the wave starts near the upper third of the screen, grows with either speaker and settles between turns. With voice off, hold a headline to preview the summary, lift to dismiss it, and tap to open. A drag should still scroll. With voice on, the highlight should survive a pause and a follow-up, move to a new subject and clear on manual browsing, “let me read” or hangup.
- Open a story and ask for a comparison that requires web research. Check for “Searching the web…” and “Preparing your answer…” above the carousel. Check both panels extend to the bottom and their last lines can scroll above the home indicator. Say “back to the main story” from Answer, then “all stories”, then “back to the original article”. The answer should remain available.
- Wait for the briefing to be ready. Confirm that tapping the waveform moves it to the top as the stories appear. Compare **Open up number five** against the actual fifth headline. Try two separate scroll requests, then **Go back**. Check that saying **Hey** alone leaves the page alone.
- In an ordinary conversation, give a time preference for today. Reopen **Your Briefing** to check that the saved time has stayed the same.

The saved profile lives in a protected app-support directory excluded from backups. Voice interview audio and temporary transcripts are processed by OpenAI. Interview text is excluded from issue reports. The app keeps the first three stories and ranks the remaining headlines from the shared edition of up to 30 stories on the phone. City or region matches receive extra weight, with common metro aliases and related topic matching for profession, interests and goals. Local coverage depends on the available shared stories; no per-user local feed is fetched. Only the resulting ID order, preferred depth and available minutes accompany a personalized voice session. Interviews stay capped at five minutes. When the server offers an extension during a news conversation, tap **Add 5 minutes** near 4:30. Check that the story and conversation continue through minute five, then end by minute ten. A quiet minute can trigger the 45-second idle timeout.

## Reporting issues

### Public reports

Tap **Mark issue** during a news conversation, then **Review marked issue** after ending it. A mark keeps up to 90 seconds of prior activity and ten seconds afterward. Up to five marks remain in memory until discarded, sent to Mail, cleared by permission withdrawal or the process exits. If the voice ends before you mark anything, open **About → Report an issue** within 90 seconds to opt into recent details. You can also write a report without a call.

Mark three moments and open **Review marked issues**. All marks start selected. Deselect one, then use **Select All** to include every mark in chronological order. An unmarked last conversation is a separate opt-in choice. The category and note apply to the entire report. The details switch remembers your choice for marks while the app is running. If details are off, add a note before copying or opening Mail.

Type a note. Tap outside the field or use **Done** above the keyboard. The note and report preview should stay visible. **Close** dismisses the review.

Check that the preview, **Copy All Reports** and **Review in Mail** use the same report. A copy expires in ten minutes on this device. Mail addresses the draft to flowpathsupport@icloud.com. Cancel without sending. Copying, canceling and saving drafts should keep the marks. A successful send removes only the included snapshots.

Details include versions, elapsed time, extension outcome, screen events and story positions. Try opening an article, asking for all headlines, then saying “Can you go back?” and check that the same story reopens. Compare the phone’s screen with the events in the report. Public reports omit audio, transcripts, article titles, screenshots and device IDs.

### News Test conversation text

In the separate News Test build, the ordinary flag also keeps nearby transcript fragments in memory, even with onscreen captions and developer recording off. After choosing the moments to report, turn on **Include conversation text**. Verify both speakers appear in the preview. Changing the selection turns this option off. This is separate from the optional developer recorder below. Interviews are excluded from both.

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

The updated News app advertises `storyLimit: 30` in its voice handshake and acknowledges all 30 rendered IDs. The deployed backend defaults older installed clients to a 20-story voice catalog, preserving startup and any valid 20-ID personalized order. Reading can still receive the shared edition of up to 30. Distribute a new app build for the stronger local matching and full 30-story voice experience.
