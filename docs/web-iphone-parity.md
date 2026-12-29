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

Tom explicitly approved the runtime change in this chat on December 29. The Vercel route `app/api/session/connect/route.ts` now requests `maxDuration = 660`. This leaves 60 seconds of lifecycle margin around the existing 600-second call maximum. The actual Vercel plan capability remains unverified; provider deployment validation must accept the runtime before promoting the combined release. If rejected, report the blocker without a plan upgrade or silent behavior change. The existing remaining-deadline checks and one-extension backend validation stay in force. The coordinating article-selection thread owns the combined commit/push/deployment after final readiness. Tom also explicitly approved technical cross-thread coordination. No billing, secrets, production environment variables or Cloud Run configuration have been changed by this parity work.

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

The article-selection thread owns the combined commit/push/release. It must validate that Vercel accepts the approved 660-second route runtime before promoting. If the provider rejects it, report the exact blocker without a plan upgrade or silent reduction. Keep billing, credentials and production environment settings unchanged. Live audio/provider behavior and actual ten-minute hosting acceptance remain unverified until separately authorized/verified; the fixture suite establishes client and server logic only.
