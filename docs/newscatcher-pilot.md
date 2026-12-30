# NewsCatcher quality pilot

Owner: Thomas DeVito. Project: FlowPath News. Approved signup email: the approved project email. Tom explicitly authorized the genuinely free developer account, normal service terms, a least-privilege development API key stored only locally, and at most three confirmed-free API requests. No payment method, trial upgrade, production environment change or additional OpenAI call is authorized by this pilot.

## Setup state

Account verification and sign-in completed in the authorized in-app browser. The dashboard displays Thomas and 10,000 free credits every 30 days; no payment method, paid trial or billing setup was used. NewsCatcher automatically provisioned its single cross-product key. That requested development key is stored as `NEWSCATCHER_API_KEY` in the git-ignored `.env.newscatcher.local`, with file permissions 0600. No new/duplicate key was generated, and no unrelated credential was accessed or changed. The platform did not offer narrower scopes during this flow. The key value and sign-in tokens are not recorded here.

The initial three-request allowance was used, then Tom explicitly approved three more city-specific free requests (maximum 15 free credits). The aggregate six-request allowance is now exhausted. Request 1 mistakenly targeted the legacy v3 Enterprise endpoint from older documentation and received HTTP 401. Requests 2 and 3 used the current News API and succeeded. No automatic retries, OpenAI calls or production changes occurred.

## Prepared test

`scripts/newscatcher-pilot.ts` is offline by default. Its explicit live mode makes at most up to three aggregate, sequential, non-retrying search requests, tracked in an on-disk ledger before dispatch, stopping at the first error:

1. National developments affecting Americans: government, law, housing, economic conditions, healthcare, infrastructure, energy and diplomacy.
2. Metropolitan issues in New York, San Francisco, Boston, Chicago and Washington, DC: housing, transit, schools, public health, climate, business and arts.
3. Professional interests, culture and consequential world affairs: technology, science, medicine, labor, business, film, museums, trade and conflict.

These locations are an evaluation sample, not inferred reader locations or a restriction of future coverage to five cities. The audience brief means substantive city life and professional/cultural relevance, not luxury ads, property listings or celebrity filler. Major public-interest stories still matter regardless of income.

The current API uses `https://api.newscatcherapi.com/news-api/search` with `x-api-key`. Queries use a 24-hour publication window, English, approved source domains, medium ranking effort (five free credits per successful search), news content, one result per provider story, and the free-plan maximum of 50 results. Article timestamps must be explicit ISO datetimes. Legacy `x-api-token`, v3 fields and Boolean search syntax do not apply to this endpoint. The pilot independently checks returned source hostnames, unsafe links, ISO timestamp/freshness, language/content type and duplicate URLs. A provider country filter refers to the publisher's country, not where the reported event occurred; the local query explicitly names places instead.

Private local evaluation files contain only bounded article metadata/previews, saved under git-ignored `data/news-source-pilot/`. They contain no key, raw provider error, full article text or transcript. City/topic matches assist review; they do not prove substantive relevance, source quality or personalization accuracy. The live script never contacts OpenAI and is not wired into the public app.

## Acceptance review

Transport success alone is insufficient. Review the returned sample for at least 30 useful, distinct candidate developments; meaningful US and metropolitan breadth; several credible publishers; professional/cultural material; consequential global coverage; and accurate attribution, dates and links. Inspect duplicates and filler manually. Test source coverage across cities rather than treating New York Times mentions as local New York reporting. Retain the app's shared lead headlines and existing device-local location/profession/interest ranking after the initial leads.

If the free account or endpoint cannot provide this breadth, report the specific shortfall rather than calling the provider a pass. Keep the existing source-replacement deployment hold until the chosen integrated flow has been validated. Production secrets and deployments require their own already-authorized or explicit scope.

## Running after secure local setup

Dry run (no key or network required):

```sh
node --import tsx scripts/newscatcher-pilot.ts
```

Only after confirming the free plan and securely configuring `NEWSCATCHER_API_KEY` in the existing git-ignored local development environment:

```sh
node --import tsx scripts/newscatcher-pilot.ts --run --confirmed-free-plan --lanes=1,2
```

Do not paste the key into chat, source code or shell history. The runner uses the API authentication header, never a query string. It has a fixed endpoint, refuses redirects, bounds response size/time, and stops without retries on failures. The confirmed-free flag records an operator prerequisite; it does not itself establish the provider's plan or prevent charges.

Local validation: lint, typecheck, all 462 mocked unit/integration tests, and production build passed. The pilot itself has three focused mocked tests for bounded queries, article/date validation, and credential/error handling. The ledger blocks requests beyond the approved aggregate allowance.

## Live outcome, December 30, 2026

- The metropolitan query returned one current article, a Texas senator’s committee assignments. Its source/date/URL were valid, but it was not a useful match for the five requested cities. This query failed the local-relevance test.
- The professional/world query returned 50 articles. Forty-five passed source, URL, content/language and 24-hour publication checks; five links failed the URL policy. Together with the metropolitan result, 46 records passed mechanical checks.
- Publisher-family/path review found one Reuters mobile/desktop duplicate despite different provider story IDs. There were 45 distinct report paths across ten publisher families, with Reuters supplying 21 of the 46 records. Provider story IDs alone are not sufficient deduplication.
- Strong potential subject matter included US AI oversight, child online safety, healthcare litigation, chip manufacturing, employment/business developments and major diplomacy. Weak audience matches included minor UK local stories and some incident/market-update filler. Culture and meaningful city-policy coverage were thin.
- The Guardian AI-hearing story was directly accessible for a limited source spot check; its original publication time matched the provider’s timestamp. NYT and NPR spot checks were inaccessible through the web tool, and no access restriction was bypassed. These checks do not establish every factual claim or link’s reader accessibility.
- The dashboard still displayed 10,000 free credits at the post-test read; documentation prices the two successful medium searches at ten credits total. Do not present that display as a settled usage invoice. Cash cost is zero under the confirmed no-payment free account.

Verdict: promising candidate source for national/professional stories, not yet validated for dependable urban personalization or unfiltered publication. The next useful test would separate cities into individual queries instead of packing five cities and many topics into one semantic search. That requires an additional bounded test authorization because the original three requests are already used. Production integration remains on hold.

Local artifacts: `data/news-source-pilot/2026-12-30T15-28-52-574Z/` contains filtered samples and mechanical review; the aggregate attempt ledger is in the same ignored parent directory. No keys or full article bodies are in those artifacts.

Current official API references: https://www.newscatcherapi.com/docs/news/quickstart , https://www.newscatcherapi.com/docs/news/filters , https://www.newscatcherapi.com/docs/news/writing-queries , https://www.newscatcherapi.com/docs/resources/migrate-from-v3 .

## Approved follow-up results

The three additional medium-effort, city-specific searches completed successfully: NYC five current records from three publishers, San Francisco 17 from five, and Boston 25 from four. No URL/date/content/language rejection occurred in those three responses. Four original publisher pages were checked with bounded normal HTTPS reads; all resolved and exposed current publication metadata. One publisher timestamp differed materially from the API timestamp, reinforcing the need for first-party metadata where available.

The five successful current-API requests produced 93 mechanically valid records across 18 publisher families, before editorial deduplication and selection. Source snapshots are in `data/news-source-pilot/2026-12-30T15-34-16-633Z/`, with a combined summary in the parent directory. See `newscatcher-quality-review.md` for the substantive assessment and limitations. The local key and account are ready; this pilot is not wired into the public app and no deployment or production secret change has occurred.
