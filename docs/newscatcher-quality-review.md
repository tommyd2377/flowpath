# NewsCatcher sample: quality and audience fit

December 30, 2026. Free account created and verified for FlowPath News under Thomas DeVito. The development key is saved only in the ignored local key file; no key value appears in this report.

## Findings from the first three requests

| Check | Outcome | Meaning |
| --- | --- | --- |
| Initial request | HTTP 401 | The pilot mistakenly used legacy Enterprise API documentation. The current API/key header were corrected; no automatic retry occurred. |
| Five-city metropolitan search | One current article, about a Texas senator's committee assignments | Failed local relevance for the requested cities, despite valid source/date metadata. |
| Professional and world search | 50 results, 45 passing mechanical checks | A substantially larger candidate pool for national/professional news; it still needs editorial selection. |

Across the two successful searches, 46 records passed the URL/source/content/language/24-hour checks. Mobile/desktop publisher-family review reduced this to 45 distinct report paths across ten publisher families. Reuters accounted for 21 records, and its same-path mobile/desktop duplicate had different story IDs. Five other links failed the URL policy. These counts describe source metadata, not 45 endorsed stories or independent factual verification.

## Useful candidates for this audience

The returned sample included the following subject matter. Labels below paraphrase the candidate topics rather than reproduce article headlines.

| Candidate topic | Why it fits | Source |
| --- | --- | --- |
| Congressional scrutiny of AI companies | Technology, work and public policy | [Guardian reporting](https://www.theguardian.com/us-news/2026/dec/29/congressional-hearing-ai-musk-zuckerberg-altman-amodei) |
| Snapchat's child-safety settlement | Parents, technology and consumer protection | [New York Times reporting](https://www.nytimes.com/2026/12/30/technology/snapchat-child-safety-claims-penalties.html) |
| Johnson & Johnson's talc litigation settlement | Health, legal accountability and affected families | [Wall Street Journal reporting](https://www.wsj.com/health/pharma/j-j-moves-forward-with-5-5-billion-settlement-over-talc-lawsuits-3e665662) |
| Google's AI-model security breach | Technology and cybersecurity interests | [Reuters reporting](https://mobile.reuters.com/business/what-we-know-about-hack-that-hit-googles-ai-models-2026-12-30) |
| US mining-permit court ruling | Infrastructure, environmental policy and energy | [NPR reporting](https://www.npr.org/2026/12/30/nx-s1-6078862/judge-denies-groups-motion-to-stop-trump-administrations-plan-to-approve-new-mines) |
| Baltimore regulation of smoke shops | Substantive urban public-health and zoning policy | [NPR reporting](https://www.npr.org/2026/12/30/nx-s1-6091343/smoke-shops-vaping-youth-smoking-nicotine-marijuana-kratom-baltimore) |
| US battery manufacturing and ownership changes | Business, clean energy and employment | [Reuters reporting](https://www.reuters.com/world/asia-pacific/samsung-sdi-take-full-control-us-battery-venture-with-stellantis-2026-12-30) |

The Guardian item was accessible for a limited original-source spot check, including its publication timestamp. The NYT and NPR spot checks were inaccessible through the web tool; no access restriction was bypassed. The table is a relevance assessment of provider-returned candidates, not a claim that every article was fully read or fact-checked.

## Approved city-specific follow-up

Tom approved three additional confirmed-free requests, at most 15 free credits and zero cash cost. All three succeeded:

| City query | Current records passing mechanical checks | Publishers returned |
| --- | ---: | ---: |
| New York City | 5 | 3 |
| San Francisco | 17 | 5 |
| Boston | 25 | 4 |

Useful topics included Brooklyn bus/bike-lane policy, New Jersey housing implementation, San Francisco transport/weather disruptions and Boston-area housing. The three-city sample also contained low-priority sports coverage, minor incidents and repeated weather angles. Separate city queries established usable local discovery; they did not establish that every returned result belongs in the briefing or that the same breadth will occur every day.

Across all five successful searches, 93 records passed mechanical checks, spanning 18 publisher families. There were 92 distinct publisher/path combinations and 92 provider story IDs. The known mobile/desktop duplicate and cross-publisher same-story duplicate require distinct deduplication checks; additional editorial consolidation remains necessary.

Bounded, ordinary publisher-page reads confirmed successful access and current publication metadata on four local candidates: Gothamist housing, CBS San Francisco storm coverage, NY1 city service requests and Boston Globe housing. Two timestamps matched exactly, Gothamist differed only by 0.697 seconds, and the Globe timestamp differed by about three hours. Both Globe timestamps were current; the discrepancy should be resolved with publisher metadata when available. The NY1 URL contains 2027 in its path, but the page resolves and its explicit publication timestamp matches the 2026 API timestamp: URL date text alone is not authoritative. No restriction was bypassed.

## Remaining material weaknesses

- The original combined-city query failed. The individual-city follow-up found useful local coverage, with uneven volume and considerable filler. Keep the city queries separate and curate their results.
- Some returned international items were minor local UK news without clear consequences for Americans. These should not fill the general briefing merely because they are fresh.
- Intraday market updates, odd incidents and multiple angles of the same international conflict would need consolidation or omission.
- Culture and arts appeared thin, even though they were requested. A professional-interest feed needs more than technology and finance.
- The pool was concentrated in one wire service. Hostname variants should not inflate publisher diversity or produce duplicate cards.

## Recommendation

NewsCatcher is promising as a structured candidate source. Its generated summaries, publication timestamps and story identifiers are more convenient than asking a general search model to produce the whole feed. The individual-city results support proceeding with local integration, while dependable personalized editions still need integration tests and ongoing coverage monitoring. Unfiltered publication is not recommended.

Keep consequential shared national/global leads. Then select useful metro, professional, science/health and cultural coverage, using the existing device-local profile ordering after the shared leads. Use individual-city queries; the approved New York City, San Francisco and Boston follow-up has now completed. No production integration or deployment has occurred.

## Setup and test boundary

Six requests were made in total: the initial mistaken legacy request returned 401, and five current-API searches succeeded. The documented nominal charge for the successful medium-effort searches is 25 free credits; no payment method, upgrade or cash charge was introduced. The development key remains local only in `.env.newscatcher.local` as `NEWSCATCHER_API_KEY`, permissions 0600 and Git-ignored. No production environment was changed and no deployment occurred.

The on-disk attempt ledger blocks any further request under this pilot's aggregate six-request allowance. Local validation passed all 464 mocked unit/integration tests; lint/typecheck and the production build also passed during preparation. The final city-option checks ran offline and made no provider requests.

## Subsequent integration validation

The production integration now performs separate coverage queries with low-effort retrieval, followed by bounded, tool-free OpenAI selection rather than publishing the raw feed. Its December 30 integrated check returned 120 validated candidates and 28 selected stories across 18 publishers. The reviewed output includes local housing and transit, health policy, AI oversight, film-production logistics, education and major world events. A date-ordering bug found in that check was fixed so overnight supporting sources cannot demote important leads. Replaying the same live material verifies shared leads and the expected local/professional promotions for sample New York, San Francisco and Boston profiles. This validates the inspected sample and data flow, not every future provider report or every possible location. The source replacement release and production checks are tracked in news-source-replacement.md.
