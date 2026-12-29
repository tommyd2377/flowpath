# Web / iPhone parity handoff

Ready for the coordinated combined release from this shared checkout. The article-selection thread owns the single commit, push and deployment. Application and test source is frozen; the checks below cover the completed integration.

## Scope

- Web selects the existing `single_card` voice mode, enabling the same deeper-answer routing and navigation as iPhone.
- Story, Answer and Sources panels; tabs, keyboard navigation, swipes and separate scroll positions.
- Optional voice interview, manual briefing preferences, local ordering through `orderBriefing` and `briefingGuidance`; no personal profile fields sent in news session guidance.
- Explicit Read without voice; app-level consent and withdrawal; optional captions.
- Five-minute in-memory conversation continuation and Start fresh.
- Light/dark appearance, 12 presets/custom accent and touch previews.
- Public issue reports with operational metadata only, no transcripts/audio/titles. User reviews/copies/prepares Mail; no automatic send.
- Browser wake lock where supported; backgrounding ends voice.

## Extension release constraint

The web client and local HTTP session service support one explicit five-minute extension in the last 30 seconds. Hosted WebSocket transport sends the existing EXTEND operation and only offers it when readiness advertises canExtend. A short host still warns without offering an impossible extension.

The Vercel handler uses `maxDuration = 300` on the existing Hobby plan. The staged 660-second proposal was rejected by the provider; Tom then explicitly approved deploying both sets of changes with five-minute web calls. Actual-deadline checks keep the web extension unavailable. Native Cloud Run voice keeps its existing extension. The coordinating article-selection thread owns the combined commit/push/deployment. No billing, secrets, production environment variables or permission changes are included.

## Final validation

- `npm run check` passed on the frozen combined source: lint, typecheck, 475/475 mocked unit tests and production build.
- Complete fixture browser suite: **94/94 passed**. No retries. Includes Unicode continuation, the explicit 30-story capacity header, personalized catalog acknowledgments before and after an edition change, extension acceptance/decline and ten-minute cutoff, interruption and cleanup, full reporting/citations, privacy withdrawal, wake lock, hold previews, and responsive scrolling down to 320px.
- The coordinating article thread separately reported **60/60 native offline unit tests** passing, including the capacity frame. No physical-device test or install was performed in this parity task.
- Settled desktop and mobile screenshots inspected: `/private/tmp/flowpath-web-parity-light.png` and `/private/tmp/flowpath-web-parity-mobile.png`.
- Logs: `/private/tmp/flowpath-web-parity-final-check.log`, `/private/tmp/flowpath-web-parity-final-browser.log`.
- All browser work used an isolated existing Playwright executable with `VOICE_FIXTURE_MODE=1`, fake audio and mocked providers. No live paid tests, production writes, deployment, commit, push or physical-device install were performed by this parity task.
- Generated `next-env.d.ts` dev/production type-path churn was restored to the original dev paths after the final build; no unrelated generated diff remains.

## Compatibility and release ownership

New web/native clients explicitly advertise 30-story capacity. Older/no-hint voice clients retain a 20-story catalog and can acknowledge it, including personalized ordering from a larger shared pool. Active web voice uses the server-announced order exactly; local profile sorting applies outside that call. The original first three shared headlines remain protected.

The article-selection thread owns the combined commit/push/release using the approved 300-second web handler. Keep billing, credentials and production environment settings unchanged. Live audio/provider behavior remains unverified; the fixture suite establishes client and server logic only.

## Coordinated deployment decision

The staged production deployment of combined commit `f85d974` was rejected because the existing Vercel Hobby plan permits a maximum of 300 seconds. Tom explicitly chose "Deploy both sets with five-minute web calls" in the coordinating article-selection thread. The handler therefore uses `maxDuration = 300`; existing deadline checks suppress the web extension on that host. The native Cloud Run voice service keeps its existing extension. No plan, billing, environment, secrets or permission changes are part of this decision.
