# FlowPath News iPhone support and privacy

Version 1.1 uses flowpathsupport@icloud.com for user-reviewed reports and public support contact. Verify inbox delivery separately. The support and privacy pages explain the optional report, what technical details include and how to leave them out.

On December 22, 2026, [b26be6c](https://github.com/tommyd2377/flowpath/commit/b26be6c006c1476ceed6f460cb45651da722c661) updated both pages for the News voice host, the five-minute extension and combined reports. Support and Privacy returned HTTP 200 on both flowpathapp.com and news.flowpathapp.com. Check the [in-app pages](../../ios/FlowPathNews/AboutView.swift) against the public text whenever either changes.

Both public pages originally shipped in [9d98203](https://github.com/tommyd2377/flowpath/commit/9d982038cfc6fffeaeb3f9a24f1e821b4772784b) on December 13, 2026. Each returned HTTP 200 without sign-in. The main content matched the local production build and included the [public contact link](https://thomasdevito.me/#contact).

| Public page | Apple field verified after reload |
| --- | --- |
| [Support](https://flowpathapp.com/support) | English (U.S.) Support URL in the iOS 1.0 product page |
| [Privacy policy](https://flowpathapp.com/privacy) | English (U.S.) Privacy Policy URL under App Privacy |

Build 2 links to both from About. The earlier device build does not have those links. Use the [privacy disclosure worksheet](privacy-answers.md) separately for the App Privacy questionnaire.

## Handling a data request

1. Ask for the short support reference in About before the person deletes the app. Avoid requesting the complete installation identifier, recordings or transcripts.
2. Use the reference to locate candidate records. It is the last 12 characters of the installation ID and cannot prove ownership. Verify the request separately before sharing or deleting anything. Escalate ambiguous matches to the publisher.
3. Consider both story selections and visited paths. The maintenance window for research graphs does not cover those separate records. Check provider retention and limitations before promising a deletion date.
4. Keep responses private. Confirm the scope and outcome of any authorized changes before reporting completion.

Review the policy when service providers, retention, consent or sharing change. Keep the public contact route monitored.
