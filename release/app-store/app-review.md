# App Review notes

The December 13 App Store Connect draft used earlier notes with sign-in disabled. The notes below are a local draft for 1.0 (15). Verify them on the release candidate before updating Apple.

## Notes for App Review

FlowPath News needs an internet connection. No sign-in or demo account is required. The screenshots use fictional examples, so the headlines on your device will differ.

1. The voice interview is optional. Choose “Skip for now” and then “Read without voice” when the briefing is ready. You can return to the interview in About → Your Briefing.
2. Tap a headline. At “Explore this story with AI?” choose “Allow story analysis” to share the story with OpenAI. Use Sources to open a publisher link, then return to Story.
3. Tap the waveform, review “Talk with an AI voice?” and choose “Allow and continue”. Allow iOS microphone access. Ask “Why does this story matter?” and interrupt with a follow-up. Ask for a comparison that needs research. When available, swipe between Story, Answer and Sources.
4. During a news conversation, tap the flag to mark an issue. Tap the waveform to end the conversation. Choose “Review marked issue” to inspect the preview, turn off “Include technical details” or discard the mark. Marking an issue sends nothing. You can also open About → Report an issue without using voice.
5. After a conversation, choose “Continue conversation” to use recent context or “Start fresh” to start over. In About, use “Withdraw voice permission” or “Withdraw all AI permissions” to see the corresponding prompt next time. The iOS microphone setting is separate.

## Publisher checks before using these notes

Verify the steps on the exact release candidate, including that a voice session starts on the selected story. Keep private reviewer contact information in the Apple form. Check that all four contact fields, the notes, and any recording remain present after reopening the draft.

The intended guest session limit is five minutes, with a 45-second inactivity timeout. Actual provider or hosting limits can end a connection earlier. Verify both the timer and the experience after interruptions on a physical iPhone before making this claim in the submitted notes.

The app uses the FlowPath backend, FairGazette for grouped story metadata and short summaries, OpenAI for voice and AI-generated story analysis, and linked publisher websites for source reporting. Research may use OpenAI web search. Confirm the provider list, attribution and source links, geographic availability and content permissions against the release build. No login, account creation, subscriptions or in-app purchases are planned.

For review readiness, prepare a short physical-iPhone recording that launches the exact submitted build and demonstrates the consent screen, voice start and stop, interruption, story selection, answers, sources and the issue preview. This is a preparation recommendation based on the FilmPulse review experience. Apple may request different material. Keep the recording private and omit personal information.

Apple asks developers to give reviewers full access and explain non-obvious features in [App Review information](https://developer.apple.com/app-store/review/guidelines/#before-you-submit). Verify that the complete notes and any attachment were saved and included in the intended submission.
