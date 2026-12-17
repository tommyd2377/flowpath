import XCTest

final class NewsUITests: XCTestCase {
    private var app: XCUIApplication!

    override func setUpWithError() throws {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-offline", "-resetPreview"]
        if name.contains("testConversationTapArea") || name.contains("testMarkIssue") || name.contains("testInterviewReview") || name.contains("testWelcomeVoice") { app.launchArguments.append("-simulateVoice") }
        if name.contains("testVoiceSpotlight") { app.launchArguments += ["-simulateVoice", "-screen", "spotlight"] }
        if name.contains("testStoryProgress") { app.launchArguments += ["-screen", "gathering"] }
        if name.contains("testStoryFollowUp") { app.launchArguments.append("-demoInsight") }
        if name.contains("testVoiceScroll") { app.launchArguments.append("-testVoiceScroll") }
        app.launch()
        XCTAssertTrue(app.buttons["conversation"].waitForExistence(timeout: 15))
        let newWelcomeTest = name.contains("testWelcome") || name.contains("testInterviewReview")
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
        XCTAssertEqual((conversation.frame.minY + 45) / app.frame.height, 0.31, accuracy: 0.045)
        skip.tap()
        let read = app.buttons["read-briefing"]
        XCTAssertTrue(read.waitForExistence(timeout: 5))
        XCTAssertEqual((conversation.frame.minY + 45) / app.frame.height, 0.31, accuracy: 0.045)
        XCTAssertFalse(app.buttons["story-1"].exists)
        read.tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 10))
        XCTAssertFalse(app.buttons["story-1"].label.contains("A fictional pilot"))
        XCTAssertLessThan(conversation.frame.midY, initialY)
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

    func testInterviewReviewAndSave() {
        let conversation = app.buttons["conversation"]
        XCTAssertFalse(app.buttons["story-1"].exists)
        conversation.tap()
        let review = app.buttons["review-answers"]
        XCTAssertTrue(review.waitForExistence(timeout: 10))
        review.tap()
        let save = app.buttons["briefing-save"]
        XCTAssertTrue(save.waitForExistence(timeout: 10))
        save.tap()
        XCTAssertTrue(app.buttons["read-briefing"].waitForExistence(timeout: 10))
        app.buttons["briefing-settings"].tap()
        XCTAssertTrue(app.buttons["briefing-save"].waitForExistence(timeout: 10))
        app.buttons["Cancel"].tap()
        XCTAssertFalse(app.buttons["story-1"].exists)
    }

    func testStoryProgressIsAboveStoryAndOutsideStopButton() {
        let status = app.descendants(matching: .any)["story-progress"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))
        XCTAssertEqual(status.label, "Gathering context…")
        XCTAssertGreaterThanOrEqual(status.frame.minY, app.buttons["conversation"].frame.maxY - 1)
        XCTAssertLessThan(status.frame.maxY, app.buttons["All stories"].frame.minY)
        XCTAssertLessThan(status.frame.maxY, app.frame.height * 0.5)
    }

    func testVoiceSpotlightFollowsTheRequestedStoryAndClearsOnStop() {
        let focused = app.buttons["story-6"]
        let visible = NSPredicate(format: "isHittable == true AND selected == true")
        let shown = expectation(for: visible, evaluatedWith: focused)
        wait(for: [shown], timeout: 6)
        XCTAssertFalse(app.buttons["story-1"].isSelected)
        XCTAssertTrue(focused.label.contains("A fictional arts center"))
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

    func testVoiceScrollMovesByPageAndStopsAtBoundary() {
        let status = app.staticTexts["debug-scroll-status"]
        let down = app.buttons["debug-scroll-down"]
        XCTAssertTrue(status.waitForExistence(timeout: 5))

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
    }

    func testStoryFollowUpUsesOneCardAndKeepsSources() {
        app.buttons["story-1"].tap()
        let consent = app.alerts["Explore this story with AI?"]
        XCTAssertTrue(consent.waitForExistence(timeout: 5))
        consent.buttons["Allow story analysis"].tap()
        XCTAssertTrue(app.staticTexts["THE STORY"].waitForExistence(timeout: 5))
        XCTAssertFalse(app.staticTexts["Possible next steps"].exists)
        let scroll = app.scrollViews.firstMatch
        let followUp = app.staticTexts["What might happen next?"]
        for _ in 0..<5 where !followUp.isHittable { scroll.swipeUp() }
        XCTAssertTrue(followUp.isHittable)
        XCTAssertTrue(app.staticTexts["MORE CONTEXT"].exists)
        let sources = app.staticTexts["Reporting & sources"]
        for _ in 0..<5 where !sources.isHittable { scroll.swipeUp() }
        XCTAssertTrue(sources.isHittable)
        sources.tap()
        XCTAssertTrue(app.links["A fictional report about the neighborhood pilot"].waitForExistence(timeout: 5))
        for _ in 0..<5 where !app.buttons["All stories"].isHittable { scroll.swipeDown() }
        app.buttons["All stories"].tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 5))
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

    func testAboutOpensAndCloses() {
        app.buttons["about"].tap()
        let done = app.buttons["Done"]
        XCTAssertTrue(done.waitForExistence(timeout: 5))
        XCTAssertTrue(app.descendants(matching: .any)["support-link"].exists)
        XCTAssertTrue(app.descendants(matching: .any)["privacy-policy-link"].exists)
        done.tap()
        XCTAssertTrue(app.buttons["story-1"].waitForExistence(timeout: 5))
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
}
