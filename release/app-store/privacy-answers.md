# Privacy disclosure worksheet

This worksheet is not a completed App Store privacy label or legal assessment. Determine the actual data practices for the final native app, FlowPath production backend and each third-party service before answering in App Store Connect. Apple requires developers to account for relevant third-party practices as well as their own. See [App Privacy Details](https://developer.apple.com/app-store/app-privacy-details/) and [privacy guidance](https://developer.apple.com/app-store/review/guidelines/#privacy).

## Optional issue reports in 1.1 (20)

The [report screen](../../ios/FlowPathNews/IssueReport.swift) keeps marks in memory. The user selects one or more marked moments to review in a single report and chooses whether to include technical details, copy the text or send an email. No report is transmitted automatically. The public build’s technical timeline includes fixed labels, relative times, session extension outcomes, screen names and story positions. It excludes interview events, audio, transcripts, screenshots, headlines and identifiers. People can type their own notes.

Before release, confirm the support inbox, who can access it, retention and deletion practices, and the public privacy page. Check email address, customer support content and diagnostics against Apple's [optional disclosure criteria](https://developer.apple.com/app-store/app-privacy-details/). An optional send button alone does not settle disclosure. Review the separate voice and briefing flows as well.

## Implemented in the iPhone project

The app uses UserDefaults for the installation UUID, appearance, app color, voice choice, captions and AI permissions. A normal launch requests a shared briefing. The first AI story request and the first voice session present consent prompts. An idle user can withdraw permission in About. The app requests microphone access only when starting voice. It stops the session on backgrounding and clears its caption text when the voice ends. Live screen awareness sends structured details about this app's visible content. It does not capture device screenshots.

The app manifest lists UserDefaults reason CA92.1 and does not declare tracking. The pinned WebRTC framework also ships its own privacy manifest. These files do not settle the App Store data collection answers. Confirm the server and provider practices below.

## Evidence for the 1.0 (2) worksheet

| Source | Observed behavior | What to establish before answering Apple |
| --- | --- | --- |
| [NewsModel](../../ios/FlowPathNews/NewsModel.swift) | The app generates and persists a random installation UUID. Requests to the briefing and exploration endpoints send it in the X-Voice-Installation header. | Check identifier use, linkage, retention and logging even for a reader who never starts voice. |
| [Exploration service](../../lib/exploration-server.ts) and [storage](../../lib/atlas/server/generation-cache.ts) | The server stores the headline, focused and visited paths, and selected story under the installation ID. | Review product interaction and identifier disclosures. The 90-day cleanup for registered graphs does not establish a deletion schedule for the separate voice_stories and voice_selections tables. Confirm an actual removal process. |
| [Consent prompts](../../ios/FlowPathNews/FlowPathNewsApp.swift) and [About](../../ios/FlowPathNews/AboutView.swift) | Voice consent also enables story analysis. Users can revoke voice alone or all AI access. About links to the policy and support and shows a short installation reference on request. | Withdrawal affects future use. Verify the [manual data request process](public-pages.md) separately from consent. |
| [Voice connection](../../ios/FlowPathKit/Sources/FlowPathKit/VoiceConnection.swift) and [socket](../../ios/FlowPathKit/Sources/FlowPathKit/VoiceSocket.swift) | Voice uses a guest session, WebRTC and a control channel with session and installation IDs. The archived WebRTC 159.0.0 framework contains its own privacy manifest. | Check audio, transcripts and diagnostics with the backend and providers. Evaluate [export compliance](https://developer.apple.com/help/app-store-connect/manage-app-information/overview-of-export-compliance/) for the embedded library before setting any exemption flag. |

## Flows to verify

- **Voice and transcripts** — Determine what audio, transcript fragments, conversation context and voice-session identifiers are sent to OpenAI or the FlowPath service. Verify what is retained by each provider, for how long and under which configuration. Do not claim audio or transcripts are never retained without evidence.
- **Story interaction** — Check whether selected stories, questions, visible screen context, generated analysis and source links leave the device. Determine whether any can identify or be linked to a visitor.
- **Identifiers and diagnostics** — Inventory guest or installation identifiers, IP addresses, device information, crash reports and server logs. Identify their purpose, retention, access controls and whether they are used for tracking.
- **Local preferences** — Confirm how voice choice, captions, consent and selected stories are stored on the iPhone, and what happens when the app is removed.
- **Third parties** — Confirm the data flows involving OpenAI, Vercel, database hosting, FairGazette, publisher sites and any other service used by the final build. Consult the actual configuration and provider terms before describing retention. [OpenAI's data controls](https://developers.openai.com/api/docs/guides/your-data) describe available controls, and do not establish which controls this project uses.
- **User choices** — Verify the consent screen precedes sending personal data to third-party AI. Verify what happens when consent or microphone permission is declined, how consent is revisited, and whether an accessible privacy policy explains these choices. Apple requires disclosure and explicit permission for sharing personal data with third-party AI under [guideline 5.1.2](https://developer.apple.com/app-store/review/guidelines/#privacy).
- **Privacy label and age rating** — Complete Apple's questionnaires based on the verified release. Record the actual types, purposes, linkage and tracking answers, including third-party SDK behavior. Confirm treatment of news content and AI interactions in the current age-rating questionnaire.
- **Encryption and rights** — Verify the app's encryption configuration and answer Apple's export-compliance questions accurately. Confirm rights for third-party content in every intended territory before completing Apple's content-rights declaration.

The existing web app documents live voice and an independently hosted backend. It also describes saved research snapshots and a bounded cache. The native app may handle data differently, so these notes are starting points for an audit rather than final answers.
