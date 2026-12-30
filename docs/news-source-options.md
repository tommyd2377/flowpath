# Free news-source candidates

Public official documentation checked December 30, 2026. No accounts, keys, subscriptions or production environment settings were created or changed. Advertised quotas/rights are not evidence of API reliability or complete publisher-content rights.

| Source | Published free access | Fit for FlowPath News |
| --- | --- | --- |
| NewsCatcher | 10,000 credits/30 days; basic search one credit, Everything five credits/page up to 100 articles; commercial data rights advertised | Strongest new API candidate. Localized coverage, source metadata and generated summaries. Terms distinguish provider-generated data from third-party text/headlines/snippets; inspect the exact returned fields before choosing the display/cache design. Requires a user-configured account/key. |
| Currents | 250 requests/day, 20 results/request, 30-day history, 300-character preview, country/category/source/date filters | Useful discovery prototype. Free temporary caching and customer-facing AI summaries/derivative products are not included by default; separate terms are needed for this app's current workflow. |
| NewsMCP | Advertises keyless 20 calls/hour, up to 20 clustered stories/call | Worth evaluation, not a release dependency yet. Cloud-agent key requirements and overlapping provider terms need clarification. Event start time is not an article publication time. |
| GDELT | Public news discovery/data tools | Possible supplementary discovery. Its current data page warns of API errors during the Spanner transition and points users to temporary ngrams; unsuitable as our only fallback. |
| GNews | 100 requests/day, 10 results/request, 12-hour delay | Free plan is noncommercial; unsuitable for this public production workflow without a different agreement. |
| NewsData.io | 200 credits/day, 12-hour delay | Free pricing identifies testing/personal projects. Delayed coverage is a poor primary source for a current briefing. |
| Guardian Open Platform | 500 calls/day, one/second | Developer access is noncommercial. Also one newsroom rather than a broad US/local source pool. |
| Unzoi | Advertises 1,000 credits/month and commercial use | An unverified prospect: published terms contain placeholders. Do not depend on it for release without clarification and operational tests. |

Recommendation: evaluate NewsCatcher first as a structured candidate feed, retaining OpenAI for original summarization, editorial grouping and selective web research. OpenAI web search has demonstrated useful retrieval, but the current low-cost-model checks have not demonstrated dependable broad daily-edition coverage. A combined design should retain multiple sources and the saved-edition fallback, rather than replacing one single dependency with another.

Quota planning matters: one one-credit request every five minutes is 8,640 credits in a 30-day month; three such queries are 25,920. A five-credit, 100-article retrieval every 30 minutes would use 7,200 credits/month. These are shared backend polling estimates, not per-reader allowances or guarantees of sufficient coverage. Source caching and update intervals must be chosen deliberately.

Official references:

- https://www.newscatcherapi.com/pricing
- https://www.newscatcherapi.com/news-api
- https://www.newscatcherapi.com/company/legal/terms-and-conditions
- https://currentsapi.services/en/free-news-api
- https://currentsapi.services/en/product/price
- https://newsmcp.com/docs
- https://newsmcp.com/terms
- https://blog.gdeltproject.org/data-tools/
- https://gnews.io/pricing
- https://newsdata.io/pricing
- https://open-platform.theguardian.com/access/
- https://www.unzoi.com/free-news-api/
- https://www.unzoi.com/legal/terms/

Public publisher RSS feeds were technically current in a read-only probe, but public availability is not blanket permission for this app's uses. NPR's feed expressly says personal use only. No feed prototype is included in the release tree, and no publisher material was republished by the probe.
