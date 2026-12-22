import XCTest

final class NewsUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-offline", "-resetPreview"]
        if name.contains("testConversationTapArea") || name.contains("testMarkIssue") || name.contains("testInterview") || name.contains("testWelcomeVoice") { app.launchArguments.append("-simulateVoice") }
        if name.contains("testSessionExtension") { app.launchArguments += ["-simulateVoice", "-simulateTimeWarning"] }
        if name.contains("testMarkIssueMultipleMomentsReview") { app.launchArguments.append("-simulateReportSpeech") }
        if name.contains("testVoiceSpotlight") { app.launchArguments += ["-simulateVoice", "-screen", "spotlight"] }
        if name.contains("testStoryProgress") { app.launchArguments += ["-screen", name.contains("Search") ? "searching" : "gathering"] }
        if name.contains("testStoryFollowUp") { app.launchArguments.append("-demoInsight") }
        if name.contains("testVoiceScroll") { app.launchArguments.append("-testVoiceScroll") }
        if name.contains("testVoiceScrollSeries") { app.launchArguments.append("-demoSeries") }
        app.launch()
        XCTAssertTrue(app.buttons["conversation"].waitForExistence(timeout: 15))
        let newWelcomeTest = name.contains("testWelcome") || name.contains("testInterview")
        let screenCapture = name.contains("testStoryProgress") || name.contains("testVoiceSpotlight")
        if !newWelcomeTest && !screenCapture {
            let skip = app.buttons["briefing-skip"]
            if skip.waitForExistence(timeout: 5) { skip.tap() }
            let read = app.buttons["read-briefing"]
            if read.waitForExistence(timeout: 5) { read.tap() }
        }
        if !newWelcomeTest && !name.contains("testStoryProgress") {
            XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 15))
        }
    }

    func testWelcomeSkipAndReadBriefing() {
        let conversation = app.buttons["conversation"]
        XCTAssertFalse(app.buttons["story-1"].exists)
        let initialY = conversation.frame.midY
        let skip = app.buttons["briefing-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 10))
        XCTAssertEqual((conversation.frame.minY + 45) / app.frame.height, 0.35, accuracy: 0.03)
        skip.tap()
        let read = app.buttons["read-briefing"]
        XCTAssertTrue(read.waitForExistence(timeout: 5))
        XCTAssertEqual((conversation.frame.minY + 45) / app.frame.height, 0.35, accuracy: 0.03)
        XCTAssertFalse(app.buttons["story-1"].exists)
        XCTAssertFalse(app.staticTexts["Ask about any headline. You can interrupt at any time."].exists)
        captureScreen("Welcome")
        read.tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["story-1"].label.contains("A fictional pilot"))
        XCTAssertLessThan(conversation.frame.midY, initialY)
        captureScreen("Headlines")
    }

    func testWelcomeVoiceRevealsBriefing() {
        app.buttons["briefing-skip"].tap()
        let conversation = app.buttons["conversation"]
        XCTAssertFalse(app.buttons["story-1"].exists)
        let initialY = conversation.frame.midY
        conversation.tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 10))
        XCTAssertLessThan(conversation.frame.midY, initialY)
    }

    func testInterviewAutoSavesAndOnlyShowsPreferencesFromAbout() {
        let conversation = app.buttons["conversation"]
        XCTAssertFalse(app.buttons["story-1"].exists)
        conversation.tap()
        let finish = app.buttons["finish-interview"]
        XCTAssertTrue(finish.waitForExistence(timeout: 10))
        finish.tap()
        XCTAssertTrue(app.descendants(matching: .any)["briefing-saved"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["read-briefing"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["briefing-save"].exists)
        XCTAssertFalse(app.buttons["briefing-settings"].exists)
        app.buttons["about"].tap()
        app.buttons["briefing-settings"].tap()
        XCTAssertTrue(app.buttons["briefing-save"].waitForExistence(timeout: 10))
        XCTAssertEqual(app.textFields["briefing-name"].value as? String, "Alex")
        app.buttons["briefing-interview"].tap()
        XCTAssertTrue(finish.waitForExistence(timeout: 5))
        conversation.tap()
        XCTAssertTrue(app.buttons["briefing-skip"].waitForExistence(timeout: 5))
        app.buttons["briefing-skip"].tap()
        app.buttons["about"].tap()
        app.buttons["briefing-settings"].tap()
        XCTAssertEqual(app.textFields["briefing-name"].value as? String, "Alex")
        app.buttons["briefing-save"].tap()
        XCTAssertFalse(app.buttons["story-1"].exists)
    }

    func testInterviewCancellationDoesNotSave() {
        let conversation = app.buttons["conversation"]
        conversation.tap()
        XCTAssertTrue(app.buttons["finish-interview"].waitForExistence(timeout: 5))
        XCTAssertEqual(conversation.label, "Cancel interview")
        conversation.tap()
        XCTAssertTrue(app.buttons["briefing-skip"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.buttons["read-briefing"].exists)
        XCTAssertFalse(app.buttons["briefing-save"].exists)
    }

    func testStoryProgressIsAboveStoryAndOutsideStopButton() {
        let status = app.descendants(matching: .any)["story-progress"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertEqual(status.label, "Gathering context…")
        XCTAssertGreaterThanOrEqual(status.frame.minY, app.buttons["conversation"].frame.maxY - 1)
        XCTAssertLessThan(status.frame.maxY, app.buttons["All stories"].frame.minY)
        XCTAssertLessThan(status.frame.maxY, app.frame.height * 0.5)
    }

    func testStoryProgressShowsWebSearchAboveBothPanels() {
        let status = app.descendants(matching: .any)["story-progress"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertEqual(status.label, "Searching the web…")
        XCTAssertLessThan(status.frame.maxY, app.buttons["All stories"].frame.minY)
        XCTAssertGreaterThanOrEqual(status.frame.minY, app.buttons["conversation"].frame.maxY - 1)
    }

    func testHoldToPreviewReleasesWithoutOpeningAndNextTapStillOpens() {
        let story = app.buttons["story-1"]
        let consent = app.alerts["Explore this story with AI?"]
        XCTAssertFalse(story.label.contains("A fictional pilot"))
        story.press(forDuration: 2.4)
        XCTAssertFalse(consent.exists)
        XCTAssertFalse(app.buttons["All stories"].exists)
        XCTAssertFalse(story.label.contains("A fictional pilot"))
        story.tap()
        XCTAssertTrue(consent.waitForExistence(timeout: 5))
    }

    func testVoiceSpotlightFollowsTheRequestedStoryAndClearsOnStop() {
        let focused = app.buttons["story-6"]
        let visible = NSPredicate(format: "isHittable == true AND selected == true")
        let shown = expectation(for: visible, evaluatedWith: focused)
        wait(for: [shown], timeout: 6)
        XCTAssertFalse(app.buttons["story-1"].isSelected)
        XCTAssertTrue(focused.label.contains("A fictional arts center"))
        let list = app.scrollViews.containing(.button, identifier: "story-6").firstMatch
        captureScreen("Speaking headlines")
        XCTAssertEqual(list.frame.maxY, app.frame.maxY, accuracy: 2)
        app.buttons["conversation"].tap()
        XCTAssertFalse(focused.isSelected)
        XCTAssertFalse(focused.label.contains("A fictional arts center"))
        XCTAssertFalse(app.buttons["story-1"].label.contains("A fictional pilot"))
    }

    func testVoiceSpotlightDismissesOnManualBrowsing() {
        let focused = app.buttons["story-6"]
        let visible = NSPredicate(format: "isHittable == true AND selected == true")
        wait(for: [expectation(for: visible, evaluatedWith: focused)], timeout: 6)
        app.scrollViews.firstMatch.swipeDown()
        XCTAssertFalse(focused.isSelected)
        XCTAssertFalse(focused.label.contains("A fictional arts center"))
        XCTAssertEqual(app.buttons["conversation"].label, "End conversation")
    }

    func testVoiceScrollSeriesBackToStoryKeepsAnswerAndFillsScreen() {
        app.buttons["story-1"].tap()
        let consent = app.alerts["Explore this story with AI?"]
        XCTAssertTrue(consent.waitForExistence(timeout: 5))
        consent.buttons["Allow story analysis"].tap()
        let title = "Year-by-year comparison"
        XCTAssertTrue(app.staticTexts[title].waitForExistence(timeout: 5))
        let answer = app.scrollViews.containing(.staticText, identifier: title).firstMatch
        XCTAssertEqual(answer.frame.maxY, app.frame.maxY, accuracy: 2)
        let last = app.staticTexts["2019 — The fictional pilot had a budget of 19 million dollars."]
        answer.swipeUp()
        for _ in 0..<3 where last.frame.maxY > answer.frame.maxY { answer.swipeUp() }
        XCTAssertTrue(last.isHittable)
        XCTAssertLessThanOrEqual(last.frame.maxY, answer.frame.maxY)
        app.buttons["debug-story"].tap()
        let status = app.staticTexts["debug-scroll-status"]
        let complete = expectation(for: NSPredicate(format: "NOT (label BEGINSWITH 'working:')"), evaluatedWith: status)
        wait(for: [complete], timeout: 5)
        XCTAssertTrue(status.label.hasPrefix("ok:"), status.label)
        XCTAssertTrue(app.staticTexts["THE STORY"].isHittable)
        let story = app.scrollViews.containing(.staticText, identifier: "THE STORY").firstMatch
        XCTAssertEqual(story.frame.maxY, app.frame.maxY, accuracy: 2)
        app.segmentedControls.buttons["Sources"].tap()
        XCTAssertTrue(app.staticTexts["Reporting & sources"].waitForExistence(timeout: 5))
        let sources = app.scrollViews.containing(.staticText, identifier: "Reporting & sources").firstMatch
        XCTAssertEqual(sources.frame.maxY, app.frame.maxY, accuracy: 2)
        app.segmentedControls.buttons["Answer"].tap()
        XCTAssertTrue(last.waitForExistence(timeout: 5))
    }

    func testVoiceScrollMovesByPageAndStopsAtBoundary() {
        let status = app.staticTexts["debug-scroll-status"]
        let down = app.buttons["debug-scroll-down"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        let list = app.scrollViews.containing(.button, identifier: "story-1").firstMatch
        XCTAssertEqual(list.frame.maxY, app.frame.maxY, accuracy: 2)

        func request(_ button: XCUIElement, expecting outcome: String) -> Int {
            button.tap()
            let complete = expectation(for: NSPredicate(format: "label BEGINSWITH %@", "\(outcome):"), evaluatedWith: status)
            wait(for: [complete], timeout: 5)
            let fields = status.label.split(separator: ":")
            XCTAssertEqual(fields.first.map(String.init), outcome)
            return fields.count == 2 ? Int(fields[1]) ?? -1 : -1
        }

        let first = request(down, expecting: "ok")
        let second = request(down, expecting: "ok")
        XCTAssertGreaterThan(first, 100)
        XCTAssertGreaterThan(second - first, 100)
        let bottom = request(app.buttons["debug-scroll-bottom"], expecting: "ok")
        XCTAssertGreaterThan(bottom, second)
        let stopped = request(down, expecting: "boundary")
        XCTAssertLessThanOrEqual(abs(stopped - bottom), 2)
        let last = app.buttons["story-16"]
        XCTAssertTrue(last.isHittable)
        // One padded footer clears the home indicator without a second safe-area gap.
        XCTAssertEqual(app.frame.maxY - last.frame.maxY, 37, accuracy: 2)
    }

    func testStoryConsentAndReturnToBriefing() {
        app.buttons["story-1"].tap()
        let consent = app.alerts["Explore this story with AI?"]
        XCTAssertTrue(consent.waitForExistence(timeout: 5))
        consent.buttons["Allow story analysis"].tap()

        let allStories = app.buttons["All stories"]
        XCTAssertTrue(allStories.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["THE STORY"].exists)
        allStories.tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 5))

        // After consent, the tap should slide straight into the story and back.
        app.buttons["story-1"].tap()
        XCTAssertTrue(allStories.waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["THE STORY"].isHittable)
        captureScreen("Story")
        allStories.tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 5))
        XCTAssertFalse(allStories.exists)
    }

    func testStoryFollowUpUsesOneCardAndKeepsSources() {
        app.buttons["story-1"].tap()
        let consent = app.alerts["Explore this story with AI?"]
        XCTAssertTrue(consent.waitForExistence(timeout: 5))
        consent.buttons["Allow story analysis"].tap()
        let followUp = app.staticTexts["What might happen next?"]
        XCTAssertTrue(followUp.waitForExistence(timeout: 5))
        XCTAssertTrue(followUp.isHittable)
        XCTAssertTrue(app.staticTexts["MORE CONTEXT"].exists)
        XCTAssertFalse(app.staticTexts["THE STORY"].exists)
        XCTAssertFalse(app.staticTexts["Possible next steps"].exists)
        captureScreen("Answer")
        app.segmentedControls.buttons["Story"].tap()
        XCTAssertTrue(app.staticTexts["THE STORY"].waitForExistence(timeout: 5))
        XCTAssertFalse(followUp.exists)
        app.segmentedControls.buttons["Sources"].tap()
        let sources = app.staticTexts["Reporting & sources"]
        XCTAssertTrue(sources.waitForExistence(timeout: 5))
        captureScreen("Sources")
        let scroll = app.scrollViews.containing(.staticText, identifier: "Reporting & sources").firstMatch
        scroll.swipeUp()
        // SwiftUI exposes Link as a button on iOS 26 and as a link on iOS 27.
        let source = app.descendants(matching: .any)
            .matching(identifier: "A fictional report about the neighborhood pilot").firstMatch
        XCTAssertTrue(source.waitForExistence(timeout: 5))
        XCTAssertTrue(source.isHittable)
        let position = source.frame.minY
        app.segmentedControls.buttons["Answer"].tap()
        XCTAssertTrue(followUp.waitForExistence(timeout: 5))
        XCTAssertTrue(app.buttons["All stories"].isHittable)
        app.segmentedControls.buttons["Sources"].tap()
        XCTAssertTrue(source.waitForExistence(timeout: 5))
        XCTAssertEqual(source.frame.minY, position, accuracy: 3)
        app.segmentedControls.buttons["Answer"].tap()
        XCTAssertTrue(followUp.waitForExistence(timeout: 5))
        app.buttons["All stories"].tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 5))
    }

    func testSourcesCarouselWithoutAnswer() {
        let credit = app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", "Via FairGazette")).firstMatch
        XCTAssertFalse(credit.exists)
        app.buttons["story-1"].tap()
        let consent = app.alerts["Explore this story with AI?"]
        XCTAssertTrue(consent.waitForExistence(timeout: 5))
        consent.buttons["Allow story analysis"].tap()
        XCTAssertTrue(app.staticTexts["THE STORY"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.segmentedControls.buttons["Answer"].exists)
        XCTAssertFalse(credit.exists)
        app.segmentedControls.buttons["Sources"].tap()
        XCTAssertTrue(app.staticTexts["Reporting & sources"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Original coverage"].waitForExistence(timeout: 5))
        XCTAssertTrue(credit.waitForExistence(timeout: 5))
        if !credit.isHittable { app.swipeUp() }
        XCTAssertTrue(credit.isHittable)
        app.segmentedControls.buttons["Story"].tap()
        XCTAssertTrue(app.staticTexts["THE STORY"].waitForExistence(timeout: 5))
    }

    func testMarkIssueMultipleMomentsReview() {
        let conversation = app.buttons["conversation"]
        for _ in 0..<3 {
            conversation.tap()
            let mark = app.buttons["mark-support-issue"]
            XCTAssertTrue(mark.waitForExistence(timeout: 5))
            XCTAssertTrue(mark.isEnabled)
            mark.tap()
            XCTAssertFalse(mark.isEnabled)
            conversation.tap()
        }

        let review = app.buttons["review-issue"]
        XCTAssertTrue(review.waitForExistence(timeout: 5))
        review.tap()

        let all = app.buttons["issue-select-all"]
        XCTAssertTrue(all.waitForExistence(timeout: 5))
        XCTAssertEqual(all.label, "Deselect All")
        let moments = (0..<3).map { app.buttons["issue-mark-\($0)"] }
        for moment in moments {
            XCTAssertTrue(moment.exists)
            XCTAssertTrue(moment.isSelected)
        }
        let details = app.switches["issue-details"].firstMatch
        XCTAssertTrue(details.exists)
        XCTAssertEqual(details.value as? String, "1")
        let preview = app.staticTexts["issue-preview"].firstMatch
        moments[1].tap()
        XCTAssertFalse(moments[1].isSelected)
        XCTAssertTrue(moments[0].isSelected)
        XCTAssertTrue(moments[2].isSelected)
        XCTAssertEqual(details.value as? String, "1")
        all.tap()
        for moment in moments { XCTAssertTrue(moment.isSelected) }
        XCTAssertEqual(details.value as? String, "1")
        let transcript = app.switches["issue-transcript"].firstMatch
        XCTAssertTrue(transcript.exists)
        app.swipeUp()
        XCTAssertTrue(preview.waitForExistence(timeout: 3))
        XCTAssertTrue(preview.label.contains("Ended by user"))
        XCTAssertTrue(preview.label.contains("Issue 3 of 3"))
        XCTAssertFalse(preview.label.contains("Go back"))
        let copy = app.buttons["copy-issue"]
        XCTAssertTrue(copy.waitForExistence(timeout: 3))
        XCTAssertEqual(copy.label, "Copy All Reports")
        if !transcript.isHittable { app.swipeDown() }
        transcript.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        if !preview.exists { app.swipeUp() }
        XCTAssertTrue(preview.label.contains("You: Go back"))
        XCTAssertTrue(preview.label.contains("Assistant: Here is the story."))
        if !moments[0].isHittable { app.swipeDown() }
        moments[0].tap()
        if !preview.exists { app.swipeUp() }
        XCTAssertFalse(preview.label.contains("Go back"))
        XCTAssertTrue(preview.label.contains("Issue 2 of 2"))
    }

    func testMarkIssueReviewAndDiscardWithoutSending() {
        let conversation = app.buttons["conversation"]
        conversation.tap()
        let flag = app.buttons["mark-support-issue"]
        XCTAssertTrue(flag.waitForExistence(timeout: 5))
        flag.tap()
        XCTAssertFalse(flag.isEnabled)
        XCTAssertEqual(conversation.label, "End conversation")
        XCTAssertFalse(app.buttons["review-issue"].exists)
        conversation.tap()
        let review = app.buttons["review-issue"]
        XCTAssertTrue(review.waitForExistence(timeout: 5))
        review.tap()
        let preview = app.staticTexts["issue-preview"].firstMatch
        XCTAssertTrue(preview.waitForExistence(timeout: 5))
        XCTAssertTrue(preview.label.contains("Ended by user"))
        let details = app.switches["issue-details"].firstMatch
        details.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertFalse(preview.label.contains("Ended by user"))
        let field = app.descendants(matching: .any)["issue-note"].firstMatch
        if !field.isHittable { app.swipeUp() }
        field.tap()
        field.typeText("Review note")
        XCTAssertTrue(app.buttons["issue-keyboard-done"].waitForExistence(timeout: 3))
        captureScreen("Keyboard")
        app.buttons["issue-keyboard-done"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
        XCTAssertTrue(preview.label.contains("Review note"))
        if !app.buttons["discard-issue"].isHittable { app.swipeDown() }
        app.buttons["discard-issue"].tap()
        app.buttons["issue-review-close"].tap()
        XCTAssertTrue(review.waitForNonExistence(timeout: 5))
    }

    func testAboutIssueWithoutVoice() {
        app.buttons["about"].tap()
        app.buttons["report-issue"].tap()
        XCTAssertTrue(app.navigationBars["Report an issue"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.switches["issue-details"].firstMatch.exists)
        XCTAssertEqual(app.staticTexts["issue-recipient"].firstMatch.label, "flowpathsupport@icloud.com")
        XCTAssertTrue(app.buttons["copy-issue"].exists)
        let field = app.descendants(matching: .any)["issue-note"].firstMatch
        field.tap()
        field.typeText("A headline wrapped incorrectly.")
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 3))
        app.staticTexts["One note applies to the whole report. Leave out personal details."].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
        field.tap()
        app.buttons["issue-keyboard-done"].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
        XCTAssertTrue(app.staticTexts["issue-preview"].firstMatch.label.contains("A headline wrapped incorrectly."))
    }

    func testMarkIssueAfterDisconnectRequiresOptIn() {
        let conversation = app.buttons["conversation"]
        conversation.tap()
        conversation.tap()
        app.buttons["about"].tap()
        app.buttons["report-issue"].tap()
        let details = app.switches["issue-details"].firstMatch
        XCTAssertTrue(details.waitForExistence(timeout: 5))
        let preview = app.staticTexts["issue-preview"].firstMatch
        XCTAssertFalse(preview.label.contains("Ended by user"))
        details.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertTrue(preview.label.contains("Ended by user"))
        app.buttons["discard-issue"].tap()
        XCTAssertTrue(details.waitForNonExistence(timeout: 5))
    }

    func testMarkIssueIsOptInAndSeparateFromEndConversation() {
        app.buttons["conversation"].tap()
        XCTAssertFalse(app.buttons["mark-issue"].exists)
        app.buttons["conversation"].tap()
        app.buttons["about"].tap()
        app.buttons["session-diagnostics"].tap()
        let toggle = app.switches["diagnostics-enabled"].firstMatch
        XCTAssertTrue(toggle.waitForExistence(timeout: 5))
        toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5)).tap()
        XCTAssertTrue(app.buttons["mark-diagnostic-issue"].waitForExistence(timeout: 5))
        app.navigationBars.buttons.element(boundBy: 0).tap()
        app.buttons["Done"].tap()
        app.buttons["conversation"].tap()
        let mark = app.buttons["mark-issue"]
        XCTAssertTrue(mark.waitForExistence(timeout: 5))
        mark.tap()
        XCTAssertFalse(mark.isEnabled)
        XCTAssertEqual(app.buttons["conversation"].label, "End conversation")
        app.buttons["conversation"].tap()
    }

    func testAppearanceAndAppColorPersist() {
        let light = app.segmentedControls.buttons["Light"].firstMatch
        let dark = app.segmentedControls.buttons["Dark"].firstMatch
        let picker = app.buttons["voice-picker"]
        let violet = app.buttons["accent-violet"]
        let voice = picker.value as? String
        captureScreen("Briefing")
        app.buttons["about"].tap()
        XCTAssertTrue(light.waitForExistence(timeout: 5))
        XCTAssertTrue(light.isSelected)
        captureScreen("Appearance")
        dark.tap()
        XCTAssertTrue(dark.isSelected)
        app.buttons["Done"].tap()
        XCTAssertTrue(picker.waitForExistence(timeout: 5))
        captureScreen("Dark")
        picker.tap()
        if !violet.isHittable { app.swipeUp() }
        XCTAssertTrue(app.buttons["accent-blue"].isSelected)
        for color in ["indigo", "plum", "coral", "orange", "lime", "cyan", "rose", "amber", "green", "teal", "violet"] {
            let swatch = app.buttons["accent-" + color]
            if !swatch.isHittable { app.swipeUp() }
            swatch.tap()
            XCTAssertTrue(swatch.isSelected)
            XCTAssertFalse(app.buttons["accent-blue"].isSelected)
        }
        let custom = app.descendants(matching: .any)["accent-custom"].firstMatch
        app.swipeUp()
        XCTAssertTrue(custom.isHittable)
        captureScreen("Colors")
        app.buttons["Done"].tap()
        XCTAssertEqual(picker.value as? String, voice)

        app.terminate()
        app.launchArguments = ["-offline"]
        app.launch()
        XCTAssertTrue(app.buttons["about"].waitForExistence(timeout: 10))
        // Skipping once must not hide setup forever for someone without a profile.
        let skip = app.buttons["briefing-skip"]
        XCTAssertTrue(skip.waitForExistence(timeout: 5))
        skip.tap()
        XCTAssertTrue(app.buttons["read-briefing"].waitForExistence(timeout: 5))
        captureScreen("Dark violet")
        app.buttons["about"].tap()
        XCTAssertTrue(dark.waitForExistence(timeout: 5))
        XCTAssertTrue(dark.isSelected)
        light.tap()
        app.buttons["Done"].tap()
        picker.tap()
        if !violet.isHittable { app.swipeUp() }
        XCTAssertTrue(violet.isSelected)
        app.swipeUp()
        captureScreen("Light colors")
        app.buttons["Done"].tap()
        XCTAssertEqual(picker.value as? String, voice)
        captureScreen("Light violet")
        app.buttons["read-briefing"].tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 5))
        captureScreen("Violet briefing")
    }

    func testChooseVoice() {
        let picker = app.buttons["voice-picker"]
        picker.tap()
        let gleam = app.buttons["voice-gleam"]
        XCTAssertTrue(gleam.waitForExistence(timeout: 5))
        gleam.tap()
        app.buttons["Done"].tap()
        XCTAssertTrue(picker.waitForExistence(timeout: 5))
        XCTAssertEqual(picker.value as? String, "Gleam")
    }

    private func captureScreen(_ name: String) {
        let shot = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        shot.name = name
        shot.lifetime = .keepAlways
        add(shot)
    }

    func testAboutSupportAndPrivacyStayInsideSheet() {
        app.buttons["about"].tap()
        for (identifier, title, heading) in [
            ("support-link", "Support", "Get help"),
            ("privacy-policy-link", "Privacy policy", "Briefings and story choices")
        ] {
            let card = app.buttons[identifier]
            XCTAssertTrue(card.waitForExistence(timeout: 5))
            if !card.isHittable { app.swipeUp() }
            XCTAssertTrue(card.isHittable)
            if identifier == "support-link" { captureScreen("About") }
            card.tap()
            let bar = app.navigationBars[title]
            XCTAssertTrue(bar.waitForExistence(timeout: 5))
            XCTAssertTrue(app.staticTexts[heading].waitForExistence(timeout: 3))
            captureScreen(title)
            bar.buttons.firstMatch.tap()
            XCTAssertTrue(app.navigationBars["About"].waitForExistence(timeout: 5))
        }
        app.buttons["Done"].tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 5))
    }

    func testAboutOpensAndCloses() {
        app.buttons["about"].tap()
        let done = app.buttons["Done"]
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["support-link"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["privacy-policy-link"].exists)
        done.tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 5))
    }

    func testSessionExtensionKeepsStopControlAndRemovesOffer() {
        let conversation = app.buttons["conversation"]
        conversation.tap()
        let offer = app.buttons["extend-session"]
        XCTAssertTrue(offer.waitForExistence(timeout: 3))
        XCTAssertTrue(offer.isHittable)
        XCTAssertTrue(app.staticTexts["voice-warning"].exists)
        offer.tap()
        XCTAssertTrue(app.staticTexts["5 minutes added"].waitForExistence(timeout: 2))
        XCTAssertFalse(offer.exists)
        XCTAssertFalse(app.staticTexts["voice-warning"].exists)
        XCTAssertEqual(conversation.label, "End conversation")
        conversation.tap()
        XCTAssertEqual(conversation.label, "Start conversation")
        XCTAssertFalse(app.staticTexts["5 minutes added"].exists)
    }

    func testConversationTapArea() {
        let conversation = app.buttons["conversation"]
        for (target, offset) in [
            ("waveform", CGVector(dx: 0.50, dy: 0.33)),
            ("gap", CGVector(dx: 0.50, dy: 0.67)),
            ("stop icon", CGVector(dx: 0.34, dy: 0.76)),
            ("end label", CGVector(dx: 0.56, dy: 0.76))
        ] {
            conversation.tap()
            XCTAssertEqual(app.buttons.matching(identifier: "conversation").count, 1)
            XCTAssertEqual(conversation.label, "End conversation")
            if target == "waveform" {
                app.buttons["Show captions"].tap()
                XCTAssertTrue(app.buttons["Hide captions"].exists)
                XCTAssertEqual(conversation.label, "End conversation")
            }
            conversation.coordinate(withNormalizedOffset: offset).tap()
            XCTAssertEqual(conversation.label, "Start conversation", target)
        }
    }

    func testDecliningVoiceConsentDoesNotStartConversation() {
        let conversation = app.buttons["conversation"]
        XCTAssertTrue(conversation.waitForExistence(timeout: 5))
        XCTAssertTrue(conversation.isEnabled)
        conversation.tap()

        let consent = app.alerts["Talk with an AI voice?"]
        XCTAssertTrue(consent.waitForExistence(timeout: 5))
        consent.buttons["Cancel"].tap()
        XCTAssertTrue(conversation.waitForExistence(timeout: 5))
        XCTAssertEqual(conversation.label, "Start conversation")
        XCTAssertFalse(app.buttons["End conversation"].exists)
        XCTAssertFalse(app.buttons["Cancel connection"].exists)
        XCTAssertFalse(app.alerts.firstMatch.exists)
        let system = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let microphoneAlert = system.alerts.matching(NSPredicate(format: "label CONTAINS[c] %@", "microphone")).firstMatch
        XCTAssertFalse(microphoneAlert.exists)
    }

    func testWelcomeBriefingKeyboardDismissalPreservesDraft() {
        app.buttons["briefing-settings"].tap()
        let name = app.textFields["briefing-name"]
        XCTAssertTrue(name.waitForExistence(timeout: 5))
        name.tap()
        name.typeText("Alex")
        let done = app.buttons["briefing-keyboard-done"]
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        XCTAssertTrue(done.isHittable)
        XCTAssertTrue(name.isHittable)
        XCTAssertGreaterThan(name.frame.height, 0)
        XCTAssertLessThanOrEqual(name.frame.maxY, app.keyboards.firstMatch.frame.minY)
        captureScreen("Briefing keyboard")
        done.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
        XCTAssertEqual(name.value as? String, "Alex")
        name.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.staticTexts["Shape a briefing around your interests and the time you have."].tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
        XCTAssertEqual(name.value as? String, "Alex")
        name.tap()
        XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 5))
        app.staticTexts["Shape a briefing around your interests and the time you have."].swipeDown()
        XCTAssertTrue(app.keyboards.firstMatch.waitForNonExistence(timeout: 3))
        XCTAssertEqual(name.value as? String, "Alex")
    }
}
