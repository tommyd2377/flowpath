# News source replacement

December 30, 2026. Release candidate: NewsCatcher retrieval and tool-free OpenAI curation. FairGazette HTTP fetching is removed. The earlier OpenAI-only discovery experiments are not the release implementation.

## Selection and personalization

Ten shared queries cover US national developments, important world news, science/health/work, culture/education, New York, San Francisco, Boston, Chicago, Washington DC and wider US regional reporting. Each asks for English news from approved national, metro and specialist publisher domains, within the previous 24 hours, with provider story collapse and at most 50 results. Queries are generic; saved reader profiles and interview content are not sent to NewsCatcher or shared curation.

The server validates explicit publication timestamps, source hostnames, HTTPS URLs, content type and provider-generated summaries. It excludes routine sports paths, deduplicates publisher mobile/desktop variants and provider story identifiers, and takes a round-robin pool of at most 120 candidates. It never supplies raw article bodies to shared curation.

One Standard, low-reasoning OpenAI request rewrites and selects up to 30 consequential developments. The model returns report identifiers, not invented URLs or dates. These identifiers resolve to validated source links on the server. Malformed, overlapping, ungrounded, stale or unplanned-tool results are rejected without retry. The instructions require original neutral short text, attribution, event consolidation, practical US relevance, significant global news and meaningful local/professional/cultural breadth. Fewer than 30 stories is an acceptable quality outcome.

The first three shared headlines remain common to readers. Existing device-local location, profession and interest scoring orders subsequent stories. Coverage is selected from the shared pool: this does not guarantee a separate edition for every city or occupation. Current clients support 30 stories; older native voice clients retain their negotiated 20-story compatibility path. No iPhone binary update is required for this backend source change. The native About copy is staged only for a future binary.

## Free-plan controls and fallback

The NewsCatcher subscription endpoint is free and must confirm platform_free, one credit per low-effort search, sufficient balance and a 50-result limit before searches run. A durable hourly claim shares retrieval across instances and visitors. Requests are sequential and paced over one second apart. There are no retries. At most ten one-credit searches per hour means at most 7,440 credits in 31 days; atomic reservations additionally stop this app at 240 per UTC day and 8,000 in a rolling 31-day window. Failed/uncertain requests count conservatively. This leaves headroom under the current 10,000-free-credit allowance. Independent account use is outside this app's ledger; a depleted or changed plan stops fetching rather than purchasing credits.

Identical candidate pools reuse saved curation. The existing five-minute catalog guard still prevents concurrent paid curation. If retrieval or curation fails, current cached source lanes can be used and a complete previously curated edition remains readable for up to 72 hours, clearly labeled with its original timestamp. Failures never redate saved news. Historical source credits remain attached to historical saved editions. No synthetic news is substituted.

The server-only NEWSCATCHER_API_KEY belongs on Vercel's data service. Cloud Run reads stories through its existing authenticated Vercel bridge and does not require a second copy. No new cloud resources, billing changes, paid provider plan or voice-session architecture changes are required.

## Validation and release state

Local lint, typecheck, all 464 mocked unit/integration tests and the production build pass. All 98 fully mocked browser checks pass. The iPhone simulator build passes without signing or an Apple upload; the Cloud Run bundle builds from a clean directory containing only the bundle and Dockerfile.

The integrated live check passed: ten low-effort searches plus the free subscription check produced 120 validated candidates, then one tool-free curation returned 28 stories across 18 publishers in 50.3 seconds. The inspected selection includes metro housing/transit, health policy, technology, film production, schools and consequential international events. An overnight supporting report initially demoted lead stories through the old date-first ordering; that was corrected and covered by a regression test. Replaying the live material confirms the intended shared leads and local/professional ranking for New York, San Francisco and Boston example profiles, without another provider call.

The serialized curation request is bounded to 160,000 bytes and output to 9,000 tokens. The original aggregate $1 testing cap remains unchanged. After the local check, the conservative ledger is $0.915400, including the earlier interrupted-request reservation. Tom's instruction to finish follows the explicit remaining allowance of up to 24 free NewsCatcher requests and three OpenAI calls; post-deployment checks must stay within both that request count and the remaining original spend cap. The key is configured only as a sensitive server-side Vercel production variable. Production release and smoke results will be recorded after promotion.

## Provider references

- [Current API and free subscription checks](https://www.newscatcherapi.com/docs/api-reference/subscription/get-subscription-info)
- [Free-plan pricing and commercial data rights](https://www.newscatcherapi.com/pricing)
- [Caching and query quality guidance](https://www.newscatcherapi.com/docs/news/best-practices)

Provider metadata and generated summaries are reporting leads, not independent factual verification. The pilot quality review is recorded separately in newscatcher-quality-review.md. Production claims require a successful integrated live check and observed release verification.

## Boston-area editorial refinement

Reviewing the deployed 24-story edition found credible national coverage but only one Boston-area outage story. The supplied pool also held substantive Greater Boston housing data and a current civic/cultural development. Curation v2 explicitly retains useful local economic, housing, transport, healthcare, education and civic/cultural reporting beyond the shared leads, with a flexible two-to-three distinct developments per represented metro when the reporting supports it. It distinguishes broad housing-market data from single luxury-property anecdotes. The Boston query now covers Greater Boston and Massachusetts state/town policy, commuter transport, healthcare/biotechnology, universities, business and cultural institutions. The request count and free-plan limits are unchanged; no missing local coverage may be invented or padded.
