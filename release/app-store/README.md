# FlowPath News iPhone submission materials

## Current release candidate

[FlowPath News 1.0 (14)](../../ios/README.md) passed the unsigned iPhone Release build, 45 unit tests and 10 selected offline UI tests on December 18. This candidate includes opt-in support reports. [Preview the new copy, six screenshots in each size and icon proofs](en-US/preview.html). The current materials are local drafts. They still need a signed device check, Apple validation, upload and listing review.

## Earlier releases

The [native iPhone app](../../ios/README.md) was installed on an iPhone 16e on December 13, 2026. The device reported version 1.0, build 1. The local development archive passed signature verification.

On December 14, 2026, Xcode validated and uploaded [version 1.0, build 2](testing.md). Apple subsequently reported ITMS-90683 and requested a new binary. The correction first passed an unsigned local build using build number 3 and is present in build 14. Apple validation and upload of a replacement are pending.

## App Store Connect draft

On December 13, 2026, [FlowPath News 1.0](https://appstoreconnect.apple.com/apps/6846847508/distribution/ios/version/inflight) showed **Prepare for Submission**. The publisher registered the explicit App ID and created the record. [App Information](https://appstoreconnect.apple.com/apps/6846847508/distribution/info) confirmed the identifiers below. The signed archive and both Xcode configurations match this bundle ID.

| Field | Verified value |
| --- | --- |
| Platform | iOS |
| Name | FlowPath News |
| Primary language | English (U.S.) |
| Bundle ID | `me.thomasdevito.flowpathnews` |
| SKU | `FLOWPATHNEWS-IOS-001` |
| Apple ID | `6846847508` |
| Primary category | News |
| Subtitle | Talk through the news |

### Verified after reopening on December 13

- The English promotional text, description, keywords, marketing URL, copyright and reviewer notes matched the earlier copy. Sign-in required is off.
- [Media Manager](https://appstoreconnect.apple.com/apps/6846847508/distribution/ios/version/inflight/media-manager/iphone) showed five selected screenshots each for the medium and large Dynamic Island displays. The [build 14 gallery](en-US/screenshots/README.md) replaces these older sets.
- The December 13 draft had no attached build. The automatic release option was left at Apple's default. The TestFlight upload did not submit a version for App Review.
- The version page saved [Support](https://flowpathapp.com/support). [App Privacy](https://appstoreconnect.apple.com/apps/6846847508/distribution/privacy) saved the [policy URL](https://flowpathapp.com/privacy). The data collection questionnaire still shows Get Started. Age ratings and content rights remain open. Private reviewer contact fields were left untouched.
- TestFlight → Test Information saved the English (U.S.) [beta description](testing.md#beta-description). The text matched the earlier copy after reload. No invitations were sent.

## Release materials

- [Local listing preview with both screenshot sizes](en-US/preview.html)
- [English product page](en-US/listing.md)
- [Screenshot order and capture procedure](en-US/screenshots/README.md)
- [Proposed review notes and publisher checks](app-review.md)
- [Privacy disclosure worksheet](privacy-answers.md)
- [Physical-device and release checks](testing.md)
- [Public privacy and support pages](public-pages.md)

Compare the saved draft with the final signed build, production service and selected territories before submission. If the UI changes, recheck the selected images against [Apple's screenshot specifications](https://developer.apple.com/help/app-store-connect/reference/app-information/screenshot-specifications/). The version page flagged security assessment and generative AI filing requirements for mainland China. Review these if distributing there.

The app uses third-party news reporting and links. The publisher must determine the permissions and applicable terms for the Google News feeds, publishers, source material, icons and any imagery used in the app or listing. Do not assert rights before that review. Apple's [content rights guidance](https://developer.apple.com/app-store/review/guidelines/#legal) requires authorization for protected material and third-party services.

Do not upload, submit, sign legal declarations or publish from this packet without the user's explicit authorization for those actions.

## Release sequence for the publisher

1. Use the existing FlowPath News record above. Confirm intended countries and release timing with the publisher.
2. Check the signed candidate on an iPhone. Test all production routes, verify microphone behavior, and make a short, private recording of the working end-to-end flow.
3. Confirm that a privacy policy and support page are public and reachable. Review privacy disclosures, source permissions, SDK information and encryption with the actual build.
4. Archive and validate the signed candidate. After an authorized upload, check processing, compliance and TestFlight group assignment separately. Confirm the intended tester received and ran the correct build.
5. Review the product page, including both screenshot sets, their selected order, age rating, category, review contact, reviewer notes, any demo recording and the release option. Save and reopen the version to verify every field.
6. The publisher handles final declarations and submission. If review asks for clarification, check the saved build, notes and attachments again before any resubmission. Track review and public availability separately.
