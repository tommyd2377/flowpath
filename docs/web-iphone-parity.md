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

## Shared voice backend

The website, article selection and saved research remain on Vercel. Current web voice connects directly to the existing Cloud Run News voice service used by iPhone, with one explicit five-minute extension and a ten-minute maximum. This supersedes the interim five-minute-only web fallback, at Tom's explicit request. The legacy Vercel socket handler remains at 300 seconds for older clients; no Vercel upgrade is needed.

The browser prepares an anonymous session through the same-origin Vercel guest endpoint. Its Secure/HttpOnly/Strict cookie stays intact; a separate memory-only marker travels in the Cloud Run WebSocket subprotocol, never a URL or cross-site cookie. Cloud Run validates exact first-party production origins for this path. Native clients retain their same-origin cookie path. Markers grant no account authentication. No operator credentials, IAM, billing, environment settings or browser permissions are changed.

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

The article-selection thread owns the combined commit/push/release using the shared Cloud Run voice backend and compatible 300-second legacy Vercel handler. Keep billing, credentials and production environment settings unchanged. Live audio/provider behavior remains unverified; the fixture suite establishes client and server logic only.


## Direct transport validation

The shared transport follow-up passed all 477 mocked unit tests, lint, typecheck and production build. Eighteen focused browser checks passed, including an actual browser WebSocket to the intercepted Cloud Run URL, extension/hangup, parity and 30-story personalization. The earlier complete browser suite passed 94/94, and the native offline suite passed 60/60. Cloud Run integration tests reject foreign origins and invalid markers before any mocked provider call and retain the native guest-cookie path. No live paid API tests were performed.
