import AVFoundation
import XCTest
import SwiftUI
@testable import FlowPathNews
@testable import FlowPathKit

final class StoryNarrationTests: XCTestCase {
    func testConversationHistoryMergesFragmentsAndBoundsUTF8AndRoles() {
        var memory = ConversationMemory()
        memory.append(role: "system", delta: "untrusted")
        memory.append(role: "user", delta: "Tell")
        memory.append(role: "user", delta: " me more")
        XCTAssertEqual(memory.history, [["role": "user", "text": "Tell me more"]])
        for i in 0..<12 { memory.append(role: i.isMultiple(of: 2) ? "assistant" : "user", delta: String(i)) }
        XCTAssertEqual(memory.history.count, 8)
        XCTAssertEqual(memory.history.first?["text"], "4")
        for role in ["assistant", "user", "assistant"] {
            memory.append(role: role, delta: String(repeating: "🌎", count: 1000))
        }
        XCTAssertEqual(memory.history.count, 2)
        XCTAssertEqual(memory.history.last?["text"]?.utf8.count, 3200)
        XCTAssertTrue(JSONSerialization.isValidJSONObject(memory.payload))
        XCTAssertTrue(ConversationMemory().history.isEmpty)
    }

    func testResumeOnlyRestoresAnAnswerForTheSameStoryUntilNewResults() {
        let memory = ConversationMemory()
        let previous: [String: Any] = ["headline": ["id": "one"], "insight": ["summary": "Prior"]]
        var state: [String: Any] = ["view": "exploration", "headline": ["id": "two"]]
        XCTAssertNil(memory.keepingAnswer(in: state, previous: previous)["insight"])
        state["headline"] = ["id": "one"]
        XCTAssertEqual((memory.keepingAnswer(in: state, previous: previous)["insight"] as? [String: String])?["summary"], "Prior")
        state["insight"] = ["summary": "Updated"]
        XCTAssertEqual((memory.keepingAnswer(in: state, previous: previous)["insight"] as? [String: String])?["summary"], "Updated")
        XCTAssertNil(memory.continuation(resuming: false, display: state)["answer"])
        let answer = memory.continuation(resuming: true, display: state)["answer"] as? [String: Any]
        XCTAssertEqual(answer?["storyId"] as? String, "one")
        XCTAssertEqual((answer?["insight"] as? [String: String])?["summary"], "Updated")
        state["insight"] = ["summary": String(repeating: "🌎", count: 3001)]
        XCTAssertNil(memory.continuation(resuming: true, display: state)["answer"])
    }

    func testSearchWithNoCitedFiguresStillShowsTheFinalExplanation() {
        var research: [String: Any] = ["kind": "web_research", "findings": []]
        XCTAssertTrue(followUpKey(["view": "exploration", "research": research]).isEmpty)
        research["status"] = "partial"
        research["uncertainties"] = ["No comparable figures available."]
        XCTAssertFalse(followUpKey(["view": "exploration", "research": research]).isEmpty)
        XCTAssertTrue(followUpKey(["view": "stories", "research": research]).isEmpty)
    }

    func testPlaybackStartsHighlightAndStoryChangeReplacesIt() {
        var voice = StoryNarration()
        voice.cue("one", revision: 0)
        XCTAssertNil(voice.highlightedID)
        voice.activity(playback: true)
        XCTAssertEqual(voice.highlightedID, "one")
        voice.activity(playback: false)
        XCTAssertEqual(voice.highlightedID, "one")
        voice.cue("one", revision: 0)
        XCTAssertEqual(voice.highlightedID, "one")
        voice.cue("two", revision: 0)
        XCTAssertEqual(voice.highlightedID, "two")
        voice.cue(nil, revision: 1)
        XCTAssertNil(voice.highlightedID)
    }

    func testMicrophoneOverlapAndPlaybackPausesDoNotLoseStory() {
        var meter = VoiceActivity()
        var voice = StoryNarration()
        voice.cue("one", revision: 0)
        for time in [0.0, 0.1, 0.2, 0.3] {
            let state = meter.sample(input: 0.06, output: 0.2, now: time)
            if time > 0 { XCTAssertTrue(state.inputActive) }
            voice.activity(playback: state.outputActive)
            XCTAssertEqual(voice.highlightedID, "one")
        }
        voice.activity(playback: meter.sample(input: 0, output: 0, now: 1.6).outputActive)
        XCTAssertEqual(voice.highlightedID, "one")
        voice.activity(playback: meter.sample(input: 0.3, output: 0, now: 60).outputActive)
        XCTAssertEqual(voice.highlightedID, "one")
        voice.activity(playback: true)
        XCTAssertEqual(voice.highlightedID, "one")
        voice.narration(nil, revision: 0)
        voice.activity(playback: false)
        voice.activity(playback: true)
        XCTAssertNil(voice.highlightedID)
        voice.narration("one", revision: 0)
        XCTAssertEqual(voice.highlightedID, "one")
        voice.cue("two", revision: 1)
        voice.narration(nil, revision: 0)
        voice.narration("one", revision: 1)
        XCTAssertEqual(voice.highlightedID, "two")
    }

    @MainActor
    func testNewsColorsRoundTripAndKeepReadableAccents() throws {
        XCTAssertEqual(NewsTheme.presets.count, 12)
        XCTAssertEqual(NewsTheme(rawValue: "blue"), .blue)
        XCTAssertNil(NewsTheme(rawValue: "#00ff"))
        XCTAssertNil(NewsTheme(rawValue: "#zzzzzz"))
        let custom = try ["#000000", "#FFFFFF", "#FFFF00", "#C121EC", "#008899"].map {
            try XCTUnwrap(NewsTheme(rawValue: $0))
        }
        XCTAssertEqual(NewsTheme(color: Color(hex: 0xC121EC)), custom[3])
        for theme in NewsTheme.presets + custom {
            XCTAssertEqual(NewsTheme(rawValue: theme.rawValue), theme)
            for style in [UIUserInterfaceStyle.light, .dark] {
                let color = UIColor(theme.accent).resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
                var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
                XCTAssertTrue(color.getRed(&r, green: &g, blue: &b, alpha: &a))
                func linear(_ v: CGFloat) -> CGFloat { v <= 0.04045 ? v / 12.92 : pow((v + 0.055) / 1.055, 2.4) }
                let l = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
                let contrast = style == .light ? 1.05 / (l + 0.05) : (l + 0.05) / 0.065
                XCTAssertGreaterThanOrEqual(contrast, 4.5, theme.rawValue)
            }
        }
    }

    @MainActor
    func testOnlyActiveWebResearchHasSearchProgress() {
        XCTAssertEqual(NewsVoice.progress(for: ["busy": true, "stage": "searching"]), "Searching the web…")
        XCTAssertEqual(NewsVoice.progress(for: ["busy": true, "message": "Searching the web…"]), "Searching the web…")
        XCTAssertEqual(NewsVoice.progress(for: ["busy": true, "stage": "summarizing"]), "Preparing your answer…")
        XCTAssertNil(NewsVoice.progress(for: ["busy": true, "message": "Exploring the story…"]))
        XCTAssertNil(NewsVoice.progress(for: ["busy": false, "stage": "searching"]))
        XCTAssertEqual(NewsVoice.searchEvent(for: ["stage": "superseded"]), .searchReplaced)
        XCTAssertEqual(NewsVoice.searchEvent(for: ["stage": "unavailable"]), .searchFailed)
        XCTAssertNil(NewsVoice.progress(for: ["busy": true, "stage": "unavailable"]))
        XCTAssertNil(NewsVoice.progress(for: ["busy": true, "stage": "superseded"]))
    }

    func testExplicitDismissalAndBrowsingRetireCuesEvenAcrossRepeatedDisplays() {
        var voice = StoryNarration()
        voice.cue("one", revision: 0)
        voice.activity(playback: true)
        voice.narration(nil, revision: 0)
        XCTAssertNil(voice.highlightedID)
        voice.cue("one", revision: 0)
        XCTAssertNil(voice.highlightedID)
        voice.cue("two", revision: 0)
        XCTAssertEqual(voice.highlightedID, "two")
        voice.dismiss()
        voice.cue("two", revision: 0)
        XCTAssertNil(voice.highlightedID)
        voice.cue("two", revision: 1)
        XCTAssertEqual(voice.highlightedID, "two")
    }
}

final class WaveformMotionTests: XCTestCase {
    func testAudioMovesBetweenReadingsWithoutJumping() {
        var motion = WaveformMotion()
        motion.update(level: 0, active: true, connecting: false, at: 0)
        let quiet = motion.frame(at: 2).strength
        motion.update(level: 1, active: true, connecting: false, at: 2)
        XCTAssertEqual(motion.frame(at: 2).strength, quiet, accuracy: 1e-9)
        let frames = (0...6).map { motion.frame(at: 2 + Double($0) / 120).strength }
        for (a, b) in zip(frames, frames.dropFirst()) { XCTAssertLessThan(a, b) }
        let peak = motion.frame(at: 2.05).strength
        XCTAssertEqual(peak, quiet + (0.90 - quiet) * (1 - exp(-0.05 / 0.035)), accuracy: 1e-6)
        motion.update(level: 0, active: true, connecting: false, at: 2.05)
        XCTAssertEqual(motion.frame(at: 2.05).strength, peak, accuracy: 1e-9)
        XCTAssertEqual(motion.frame(at: 2.17).strength, 0.07 + (peak - 0.07) / exp(1.0), accuracy: 1e-6)
    }

    func testActiveWaveformRespondsToSoftSpeechAndReturnsToOriginalPlaceholder() {
        var motion = WaveformMotion()
        motion.update(level: 1, active: false, connecting: false, at: 0)
        XCTAssertEqual(motion.frame(at: 1).strength, 0.64)
        motion.update(level: 0.005, active: true, connecting: false, at: 1)
        let quiet = motion.frame(at: 3).strength
        XCTAssertEqual(quiet, 0.07, accuracy: 1e-6)
        motion.update(level: 0.024, active: true, connecting: false, at: 3)
        XCTAssertGreaterThan(motion.frame(at: 3.05).strength, 0.20)
        motion.update(level: 1, active: true, connecting: false, at: 3.05)
        XCTAssertEqual(motion.frame(at: 4).strength, 0.90, accuracy: 1e-6)
        motion.update(level: 0, active: false, connecting: false, at: 4)
        XCTAssertEqual(motion.frame(at: 4.24).strength, 0.64 + (0.90 - 0.64) / exp(1.0), accuracy: 1e-6)
        XCTAssertEqual(motion.frame(at: 8).strength, 0.64, accuracy: 1e-6)
    }

    func testCallTransitionsKeepWavePositionAtDifferentFrameRates() {
        var motion = WaveformMotion()
        for (time, connecting, active) in [(1.0, true, false), (2.0, false, true), (3.0, false, false)] {
            let before = motion.frame(at: time)
            motion.update(level: 0.2, active: active, connecting: connecting, at: time)
            XCTAssertEqual(motion.frame(at: time).angle, before.angle, accuracy: 1e-9)
            XCTAssertEqual(motion.frame(at: time).strength, before.strength, accuracy: 1e-9)
            for hz in [30.0, 60.0, 120.0] {
                let next = motion.frame(at: time + 1 / hz)
                XCTAssertEqual(next.angle - before.angle, (connecting ? 2.8 : 1.35) / hz, accuracy: 1e-9)
            }
        }
    }
}

@MainActor
final class VoiceSocketTests: XCTestCase {
    func testWarningUsesServerDeadlineAndIncludesSetupTime() {
        func warning(_ ms: Double?, _ elapsed: Double) -> Double {
            let deadline = 100 + VoiceConnection.remainingSeconds(remainingMs: ms, fallbackSeconds: 300)
            return VoiceConnection.warningDelay(deadline: deadline, now: 100 + elapsed)
        }
        XCTAssertEqual(warning(270_000, 12), 228)
        XCTAssertEqual(warning(20_000, 4), 0)
        XCTAssertEqual(warning(nil, 5), 265)
        XCTAssertEqual(warning(.nan, 5), 265)
        XCTAssertEqual(warning(600_000, 5), 265)
    }

    func testOnlyTimelyConfirmedExtensionAddsAtMostFiveMinutes() {
        let accepted = #"{"ok":true,"extended":true,"remainingMs":330000}"#
        func result(_ body: String, at time: Double = 270, status: Int = 200) -> Double? {
            VoiceConnection.extensionDeadline(response: .init(status: status, body: body), deadline: 300, now: time)
        }
        XCTAssertEqual(result(accepted), 600)
        XCTAssertEqual(result(accepted, at: 278), 600)
        XCTAssertEqual(VoiceConnection.warningDelay(deadline: 600, now: 278), 292)
        XCTAssertNil(result(accepted, at: 269))
        XCTAssertNil(result(accepted, at: 300))
        XCTAssertNil(result(accepted, status: 409))
        XCTAssertNil(result(#"{"ok":true,"extended":false,"remainingMs":320000}"#))
        XCTAssertNil(result(#"{"ok":true,"extended":true,"remainingMs":330001}"#))
        XCTAssertNil(result(#"{"ok":true,"extended":true,"remainingMs":500}"#))
        XCTAssertNil(result(#"{"ok":1,"extended":true,"remainingMs":320000}"#))
        XCTAssertNil(result("invalid"))
    }

    func testServerEndReasonAcceptsKnownReasonsAndRejectsUnknownValues() {
        XCTAssertEqual(VoiceConnection.serverEndReason("idle"), "idle")
        XCTAssertEqual(VoiceConnection.serverEndReason("session_limit"), "session_limit")
        XCTAssertEqual(VoiceConnection.serverEndReason("provider"), "provider")
        XCTAssertEqual(VoiceConnection.serverEndReason("unexpected data"), "server")
        XCTAssertEqual(VoiceConnection.serverEndReason(nil), "server")
    }
    private final class Transport: VoiceWebSocket {
        private let inbox = AsyncStream<URLSessionWebSocketTask.Message>.makeStream()
        private var streamID = ""
        var hangupStatus: Int? = 204
        var lastStart: [String: Any] = [:]
        var operations: [String] = []
        var ignoreExtension = false
        var onExtend: (() -> Void)?
        var onStop: (() -> Void)?

        func resume() {}
        func cancel(with closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
            inbox.continuation.finish()
        }

        func receive() async throws -> URLSessionWebSocketTask.Message {
            for await message in inbox.stream { return message }
            throw VoiceSocketError.connection
        }

        func endEvents() {
            inbox.continuation.yield(.string(#"{"id":"\#(streamID)","end":true}"#))
        }

        func send(_ message: URLSessionWebSocketTask.Message) async throws {
            guard case .string(let text) = message,
                  let frame = try JSONSerialization.jsonObject(with: Data(text.utf8)) as? [String: Any],
                  let id = frame["id"] as? String else { throw VoiceSocketError.connection }
            operations.append(frame["operation"] as? String ?? "")
            switch frame["operation"] as? String {
            case "EXTEND":
                XCTAssertEqual(Set(frame.keys), ["id", "operation", "sessionId", "installationId"])
                XCTAssertEqual(frame["sessionId"] as? String, lastStart["sessionId"] as? String)
                XCTAssertEqual(frame["installationId"] as? String, lastStart["installationId"] as? String)
                onExtend?()
                if !ignoreExtension {
                    let reply = #"{"ok":true,"extended":true,"remainingMs":321000}"#
                    let response: [String: Any] = ["id": id, "status": 200, "body": reply]
                    let bytes = try JSONSerialization.data(withJSONObject: response)
                    inbox.continuation.yield(.string(String(decoding: bytes, as: UTF8.self)))
                }
            case "POST":
                lastStart = frame
                inbox.continuation.yield(.string(#"{"id":"\#(id)","status":200}"#))
            case "EVENTS":
                streamID = id
                inbox.continuation.yield(.string(#"{"id":"\#(id)","status":200,"stream":true}"#))
            case "DELETE":
                onStop?()
                endEvents()
                if let hangupStatus {
                    inbox.continuation.yield(.string(#"{"id":"\#(id)","status":\#(hangupStatus)}"#))
                } else {
                    inbox.continuation.finish()
                }
            default: throw VoiceSocketError.connection
            }
        }
    }

    private func open(_ transport: Transport) async throws -> VoiceSocket {
        let endpoint = URL(string: "wss://voice.invalid")!
        let socket = VoiceSocket(endpoint: endpoint, origin: endpoint, installationID: "test", sessionID: "test")
        socket.open(transport)
        let response = try await socket.request("EVENTS")
        XCTAssertEqual(response.status, 200)
        return socket
    }

    #if DEBUG
    func testHiddenCaptionStreamReachesMarkedReportWithoutDeveloperRecording() async throws {
        let transport = Transport()
        let socket = try await open(transport)
        defer { socket.close() }
        _ = try await socket.request("POST", body: "fixture", captions: false, newsMode: "single_card",
                                     continuation: ["history": []])
        let voice = NewsVoice()
        voice.prepareTestCall().attachTestCall(socket: socket, remaining: 300)
        let fragment = #"data: {"type":"caption","fragment":{"role":"user","delta":"Go back","start_ms":1,"end_ms":100}}"#
        socket.onChunk?(String(fragment.prefix(23)))
        socket.onChunk?(String(fragment.dropFirst(23)) + "\n\n")
        voice.issues.mark()
        let reply = #"data: {"type":"caption","fragment":{"role":"assistant","delta":"Here is your previous story.","start_ms":101,"end_ms":500}}"#
        socket.onChunk?(reply + "\n\n")
        XCTAssertEqual(voice.caption, "")
        let ended = expectation(description: "test call closed")
        transport.onStop = { ended.fulfill() }
        voice.stop()
        await fulfillment(of: [ended], timeout: 2)
        let report = SupportReport(category: .navigation, note: "", snapshots: voice.issues.marks, includeConversation: true)
        XCTAssertTrue(report.body.contains("You: Go back"))
        XCTAssertTrue(report.body.contains("Assistant: Here is your previous story."))
        XCTAssertTrue(report.body.contains("Ended by user"))
        XCTAssertEqual(transport.operations, ["EVENTS", "POST", "DELETE"])
    }

    func testStopDuringExtensionCannotReviveCall() async throws {
        for reason in ["user", "background", "withdrawn"] {
            let transport = Transport()
            let socket = try await open(transport)
            defer { socket.close() }
            _ = try await socket.request("POST", body: "fixture", newsMode: "single_card")
            let endpoint = URL(string: "https://voice.invalid")!
            let voice = VoiceConnection(configuration: .init(origin: endpoint, socketEndpoint: endpoint,
                                                              guestEndpoint: nil, durationSeconds: 300))
            var notices: [VoiceConnection.TimeNotice] = []
            var results: [VoiceConnection.ExtensionResult] = []
            voice.onExtensionResult = { results.append($0) }
            let ended = expectation(description: "DELETE after " + reason)
            transport.onStop = { ended.fulfill() }
            transport.onExtend = { voice.stop(reason: reason) }
            voice.onTimeNotice = { notice in
                notices.append(notice)
                if notice == .offer { voice.extendSession(); voice.extendSession() }
            }
            voice.attachTestCall(socket: socket, remaining: 21)
            await fulfillment(of: [ended], timeout: 2)
            XCTAssertEqual(notices, [.offer, .requesting])
            XCTAssertEqual(results, [.interrupted])
            XCTAssertFalse(voice.active)
            XCTAssertEqual(transport.operations, ["EVENTS", "POST", "EXTEND", "DELETE"])
        }
    }

    func testConfirmedExtensionReplacesWarningAndOriginalTimer() async throws {
        let transport = Transport()
        let socket = try await open(transport)
        defer { socket.close() }
        _ = try await socket.request("POST", body: "fixture", newsMode: "single_card")
        let endpoint = URL(string: "https://voice.invalid")!
        let voice = VoiceConnection(configuration: .init(origin: endpoint, socketEndpoint: endpoint,
                                                          guestEndpoint: nil, durationSeconds: 300))
        let added = expectation(description: "time added")
        var results: [VoiceConnection.ExtensionResult] = []
        voice.onExtensionResult = { results.append($0) }
        let ended = expectation(description: "confirmed stop")
        transport.onStop = { ended.fulfill() }
        var notices: [VoiceConnection.TimeNotice] = []
        voice.onTimeNotice = { notice in
            notices.append(notice)
            if notice == .offer { voice.extendSession() }
            if notice == .added { added.fulfill() }
        }
        voice.attachTestCall(socket: socket, remaining: 0.5)
        await fulfillment(of: [added], timeout: 2)
        try await Task.sleep(for: .milliseconds(650))
        XCTAssertTrue(voice.active)
        voice.extendSession()
        XCTAssertEqual(notices, [.offer, .requesting, .added])
        XCTAssertEqual(results, [.added])
        voice.stop()
        await fulfillment(of: [ended], timeout: 2)
        XCTAssertEqual(transport.operations, ["EVENTS", "POST", "EXTEND", "DELETE"])
    }
    #endif

    func testExtensionUsesOneCallAndStillAllowsConfirmedStop() async throws {
        for ignore in [false, true] {
            let transport = Transport()
            transport.ignoreExtension = ignore
            let socket = try await open(transport)
            defer { socket.close() }
            _ = try await socket.request("POST", body: "fixture", newsMode: "single_card")
            let response = try? await socket.request("EXTEND")
            XCTAssertEqual(response?.status, ignore ? nil : 200)
            socket.prepareForHangup()
            let late = try? await socket.request("EXTEND")
            XCTAssertNil(late)
            let ended = try await socket.request("DELETE")
            XCTAssertEqual(ended.status, 204)
            XCTAssertEqual(transport.operations, ["EVENTS", "POST", "EXTEND", "DELETE"])
        }
    }

    func testSingleCardStartOnlyRequestsDiagnosticsWhenEnabled() async throws {
        for enabled in [false, true] {
            let transport = Transport()
            let socket = try await open(transport)
            defer { socket.close() }
            _ = try await socket.request("POST", body: "fixture", captions: false,
                                         newsMode: "single_card", diagnostics: enabled)
            XCTAssertEqual(transport.lastStart["newsMode"] as? String, "single_card")
            XCTAssertEqual(transport.lastStart["diagnostics"] as? Bool, enabled ? true : nil)
            XCTAssertEqual(transport.lastStart["captions"] as? Bool, false)
        }
    }

    func testUpdatedNewsClientAdvertisesThirtyStoryCapacity() async throws {
        let transport = Transport()
        let socket = try await open(transport)
        defer { socket.close() }
        _ = try await socket.request("POST", body: "fixture", newsMode: "single_card", storyLimit: 30)
        XCTAssertEqual(transport.lastStart["storyLimit"] as? Int, 30)
    }

    func testInterviewUsesDedicatedStartMode() async throws {
        let transport = Transport()
        let socket = try await open(transport)
        defer { socket.close() }
        _ = try await socket.request("POST", body: "fixture", newsMode: "single_card", briefing: ["mode": "interview", "autoSave": true])
        let briefing = try XCTUnwrap(transport.lastStart["briefing"] as? [String: Any])
        XCTAssertEqual(briefing["mode"] as? String, "interview")
        XCTAssertEqual(briefing["autoSave"] as? Bool, true)
        XCTAssertNil(transport.lastStart["diagnostics"])
        XCTAssertNil(transport.lastStart["continuation"])
    }

    func testResumeSendsOnlyTheBoundedHistoryWithoutDiagnostics() async throws {
        let transport = Transport()
        let socket = try await open(transport)
        defer { socket.close() }
        var memory = ConversationMemory()
        memory.focusedStoryID = "story_123"
        memory.append(role: "user", delta: "Tell me more")
        _ = try await socket.request("POST", body: "fixture", newsMode: "single_card", continuation: memory.payload)
        let sent = try XCTUnwrap(transport.lastStart["continuation"] as? [String: Any])
        XCTAssertEqual(sent["history"] as? [[String: String]], memory.history)
        XCTAssertEqual(sent["focusedStoryId"] as? String, memory.focusedStoryID)
        XCTAssertNil(transport.lastStart["diagnostics"])
    }

    func testPreviousSessionScreenIsDroppedUntilCurrentDisplayArrives() {
        let report: [String: Any] = ["type": "observation", "screen": [
            "view": "stories", "contextKey": "2:stories::", "storyCatalogId": "new"
        ]]
        XCTAssertFalse(NewsVoice.acceptsScreen(report, context: nil, catalog: nil))
        XCTAssertFalse(NewsVoice.acceptsScreen(report, context: "1:stories::", catalog: "new"))
        XCTAssertFalse(NewsVoice.acceptsScreen(report, context: "2:stories::", catalog: "old"))
        XCTAssertTrue(NewsVoice.acceptsScreen(report, context: "2:stories::", catalog: "new"))
        XCTAssertTrue(NewsVoice.acceptsScreen(["requestId": "reply"], context: nil, catalog: nil))
    }

    func testHangupWaitsForActualStatusAfterEventsEnd() async throws {
        for status in [204, 502] {
            let transport = Transport()
            transport.hangupStatus = status
            let socket = try await open(transport)
            defer { socket.close() }
            socket.onDisconnect = { XCTFail("Ending EVENTS interrupted DELETE") }
            socket.prepareForHangup()
            let result = try await socket.request("DELETE")
            XCTAssertEqual(result.status, status)
        }
    }

    func testLostSocketDuringHangupDoesNotConfirmStop() async throws {
        let transport = Transport()
        transport.hangupStatus = nil
        let socket = try await open(transport)
        defer { socket.close() }
        socket.prepareForHangup()
        do {
            _ = try await socket.request("DELETE")
            XCTFail("Lost connection was treated as confirmation")
        } catch VoiceSocketError.connection {}
    }

    func testUnexpectedEndStillDisconnects() async throws {
        let transport = Transport()
        let socket = try await open(transport)
        defer { socket.close() }
        let disconnected = expectation(description: "Unexpected stream end")
        socket.onDisconnect = { disconnected.fulfill() }
        transport.endEvents()
        await fulfillment(of: [disconnected], timeout: 2)
    }
}

final class VoiceInterruptionTests: XCTestCase {
    @MainActor
    func testVoicePlaybackUsesSpeakerByDefaultAndSupportsBluetoothCalls() {
        let config = VoiceMedia.conversationConfiguration()
        XCTAssertEqual(config.category, AVAudioSession.Category.playAndRecord.rawValue)
        XCTAssertEqual(config.mode, AVAudioSession.Mode.voiceChat.rawValue)
        XCTAssertTrue(config.categoryOptions.contains(.defaultToSpeaker))
        XCTAssertTrue(config.categoryOptions.contains(.allowBluetoothHFP))
        XCTAssertFalse(config.categoryOptions.contains(.mixWithOthers))
    }

    func testVoiceLibraryPrivacyDescriptionsAreIncluded() throws {
        for key in ["NSMicrophoneUsageDescription", "NSCameraUsageDescription"] {
            let description = try XCTUnwrap(Bundle.main.object(forInfoDictionaryKey: key) as? String)
            XCTAssertFalse(description.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
    }

    func testFastReplyIsReportedWhileInputSettles() {
        var voice = VoiceActivity()
        XCTAssertTrue(voice.sample(input: 0.023, output: 0, now: 0).inputActive)
        let reply = voice.sample(input: 0, output: 0.015, now: 0.1)
        XCTAssertTrue(reply.outputActive)
    }

    func testQuietInterruptionIsReportedDuringPlayback() {
        var voice = VoiceActivity()
        XCTAssertFalse(voice.sample(input: 0.025, output: 0.12, now: 0).inputActive)
        let overlap = voice.sample(input: 0.024, output: 0.12, now: 0.05)
        XCTAssertTrue(overlap.inputActive && overlap.outputActive)
        XCTAssertTrue(voice.sample(input: 0, output: 0, now: 0.3).inputActive)
        let pause = voice.sample(input: 0, output: 0, now: 0.46)
        XCTAssertFalse(pause.inputActive)
        XCTAssertTrue(pause.outputActive)
        XCTAssertFalse(voice.sample(input: 0, output: 0, now: 1.26).outputActive)
    }

    func testSpeakerBleedAndOneClickDoNotInterrupt() {
        var voice = VoiceActivity()
        for (index, input) in [Float(0.024), 0.023, 0.12, 0, 0.021].enumerated() {
            let state = voice.sample(input: input, output: 0.4, now: Double(index) * 0.05)
            XCTAssertFalse(state.inputActive)
        }
    }

    func testSustainedOutputRemainsActiveAfterInterruption() {
        var voice = VoiceActivity()
        _ = voice.sample(input: 0.08, output: 0.09, now: 0)
        let speaking = voice.sample(input: 0.08, output: 0.09, now: 0.05)
        XCTAssertTrue(speaking.inputActive && speaking.outputActive)
        XCTAssertTrue(voice.sample(input: 0.06, output: 0.1, now: 0.12).outputActive)
        let reply = voice.sample(input: 0, output: 0.1, now: 0.55)
        XCTAssertFalse(reply.inputActive)
        XCTAssertTrue(reply.outputActive)
    }

    func testMeterUsesFreshAudioAndHandlesUnavailableOrResetCounters() {
        var meter = VoiceMeter()
        XCTAssertEqual(meter.level(energy: 0, duration: 0, fallback: 0.05), 0.05)
        XCTAssertEqual(meter.level(energy: 0.000045, duration: 0.05, fallback: 0), 0.03, accuracy: 0.0001)
        XCTAssertEqual(meter.level(energy: 0.000045, duration: 0.05, fallback: 0.1), 0)
        XCTAssertEqual(meter.level(energy: 0, duration: 0, fallback: 0.04), 0.04)
        XCTAssertEqual(meter.level(energy: nil, duration: nil, fallback: 0.01), 0.01)
    }

    func testSlowAcknowledgmentKeepsShortInterruptionAndFinalState() {
        var updates = VoiceActivityUpdates()
        let assistant = VoiceActivity.State(inputActive: false, outputActive: true)
        let both = VoiceActivity.State(inputActive: true, outputActive: true)
        XCTAssertTrue(updates.observe(assistant))
        XCTAssertEqual(updates.next, assistant)
        XCTAssertTrue(updates.observe(both))
        XCTAssertFalse(updates.observe(both))
        XCTAssertTrue(updates.observe(assistant))
        XCTAssertEqual(updates.next, assistant)
        updates.acknowledge()
        XCTAssertEqual(updates.next, both)
        updates.acknowledge()
        XCTAssertEqual(updates.next, assistant)
        updates.acknowledge()
        XCTAssertNil(updates.next)
    }

    func testOverlappingCaptionsKeepUsersWordsUntilTheReply() {
        var captions = CaptionTracker()
        XCTAssertEqual(captions.append(role: "assistant", delta: "One", start: 0, end: 800), "One")
        XCTAssertEqual(captions.append(role: "user", delta: "Wait", start: 700, end: 1000), "Wait")
        XCTAssertEqual(captions.append(role: "assistant", delta: " more", start: 800, end: 950), "Wait")
        XCTAssertEqual(captions.append(role: "user", delta: ", why?", start: 1000, end: 1300), "Wait, why?")
        XCTAssertNil(captions.append(role: "user", delta: "old", start: 100, end: 200))
        XCTAssertEqual(captions.append(role: "assistant", delta: "Because", start: 1400, end: 1600), "Because")
    }
}

@MainActor
final class NewsModelTests: XCTestCase {
    private func defaults() -> UserDefaults {
        let name = "FlowPathNewsTests.\(UUID().uuidString)"
        return UserDefaults(suiteName: name)!
    }
    private func json(_ object: [String: Any]) -> Data {
        try! JSONSerialization.data(withJSONObject: object)
    }
    private func catalog(_ id: String, _ next: String = "2026-12-13T12:05:00Z") -> [String: Any] {
        ["ok": true, "complete": true, "fetchedAt": "2026-12-13T12:00:00Z",
         "briefingUpdatedAt": "2026-12-13T12:00:00Z", "nextRefreshAt": next,
         "items": [["id": id, "title": "A sample story"]]]
    }

    func testCatalogRequiresCompleteUsableDataAndRetainsNewestEdition() async throws {
        var count = 0
        let model = NewsModel(offline: false, defaults: defaults()) { [self] request, publish in
            XCTAssertEqual(request.url?.path, "/api/stories")
            XCTAssertEqual(request.value(forHTTPHeaderField: "Origin"), "https://flowpathapp.com")
            XCTAssertNotNil(request.value(forHTTPHeaderField: "X-Voice-Installation"))
            count += 1
            if count == 1 {
                try publish(json(["ok": true, "complete": false]))
                try publish(json(catalog("first-story")))
            } else {
                try publish(json(catalog("older-story", "2026-12-13T12:04:00Z")))
            }
        }
        await model.load()
        XCTAssertEqual(model.stories.first?["id"] as? String, "first-story")
        XCTAssertNotNil(model.nextRefresh)
        XCTAssertNotNil(model.updated)
        XCTAssertNil(model.error)
        await model.load()
        XCTAssertEqual(model.stories.first?["id"] as? String, "first-story")
        XCTAssertFalse(model.loading)
    }

    func testExplorationPublishesPartialAndCompletedStagesAndUsesInstallation() async throws {
        var model: NewsModel!
        var frames = 0
        model = NewsModel(offline: false, defaults: defaults()) { [self] request, publish in
            if request.url?.path == "/api/stories" {
                try publish(json(catalog("first-story")))
                return
            }
            XCTAssertEqual(request.value(forHTTPHeaderField: "X-Voice-Installation"), model.installationID)
            XCTAssertEqual(request.value(forHTTPHeaderField: "Origin"), "https://flowpathapp.com")
            let payload = try XCTUnwrap(JSONSerialization.jsonObject(with: XCTUnwrap(request.httpBody)) as? [String: Any])
            let action = try XCTUnwrap(payload["action"] as? [String: Any])
            XCTAssertEqual(action["type"] as? String, "select_story")
            let headline: [String: Any] = ["id": "first-story", "title": "A sample story"]
            try publish(json(["display": ["view": "exploration", "headline": headline,
                                          "storyResearch": ["phase": "gathering"]], "complete": false]))
            frames += 1
            XCTAssertEqual((model.display["storyResearch"] as? [String: Any])?["phase"] as? String, "gathering")
            try publish(json(["display": ["view": "exploration", "headline": headline,
                                          "exploration": ["graphId": "sample"]], "complete": true]))
            frames += 1
        }
        await model.load()
        await model.handle(["type": "select_story", "storyId": "first-story"])
        XCTAssertEqual(frames, 2)
        XCTAssertEqual(model.storyID, "first-story")
        XCTAssertNil(model.storyProgress)
        XCTAssertEqual((model.display["exploration"] as? [String: Any])?["graphId"] as? String, "sample")
        XCTAssertFalse(model.busy)
        XCTAssertNil(model.error)
    }

    func testVoiceProgressFollowsResearchAndClearsOnStopOrFailure() {
        let model = NewsModel(offline: true, defaults: defaults())
        let headline = ["id": "selected", "title": "A sample story"]
        let snapshot: [String: Any] = ["headline": headline, "summary": "More context"]
        model.receive(["view": "exploration", "headline": headline, "storyResearch": ["phase": "gathering"]])
        XCTAssertEqual(model.storyProgress, "Gathering context…")
        model.receive(["view": "exploration", "headline": headline,
                       "storyResearch": ["phase": "mapping", "snapshot": snapshot]])
        XCTAssertNil(model.storyProgress)
        model.voiceEnded()
        XCTAssertNil(model.storyProgress)
        let progress = model.display["storyResearch"] as? [String: Any]
        XCTAssertEqual((progress?["snapshot"] as? [String: Any])?["summary"] as? String, "More context")
        model.receive(["view": "exploration", "headline": headline, "storyResearch": ["phase": "failed"]])
        XCTAssertNil(model.storyProgress)
    }

    func testVoiceUpdateSupersedesStaleTapAndCancellation() async throws {
        let handler: NewsModel.RequestHandler = { _, publish in
            try await Task.sleep(nanoseconds: 200_000_000)
            try publish(self.json(["display": ["view": "exploration", "headline": ["id": "old-story"]], "complete": true]))
        }
        let model = NewsModel(offline: false, defaults: defaults(), requestHandler: handler)
        let operation = Task { await model.handle(["type": "select_story", "storyId": "old-story"]) }
        await Task.yield()
        model.receive(["view": "exploration", "headline": ["id": "voice-story", "title": "Voice selection"]])
        await operation.value
        XCTAssertEqual(model.storyID, "voice-story")
        XCTAssertNil(model.error)
        XCTAssertFalse(model.busy)
        model.cancel()
        XCTAssertFalse(model.loading)
    }

    #if DEBUG
    func testOfflineBrowsingNeverCallsTheNetwork() async throws {
        var requests = 0
        let model = NewsModel(offline: true, defaults: defaults()) { _, _ in requests += 1 }
        await model.load()
        let id = try XCTUnwrap(model.stories.first?["id"] as? String)
        await model.handle(["type": "select_story", "storyId": id])
        let exploration = try XCTUnwrap(model.display["exploration"] as? [String: Any])
        let paths = try XCTUnwrap(exploration["choices"] as? [[String: Any]])
        let pathID = try XCTUnwrap(paths.first?["id"] as? String)
        await model.handle(["type": "choose_path", "nodeId": pathID])
        XCTAssertEqual(((model.display["exploration"] as? [String: Any])?["currentNode"] as? [String: Any])?["id"] as? String, pathID)
        await model.handle(["type": "show_stories"])
        XCTAssertTrue(model.display.isEmpty)
        XCTAssertEqual(requests, 0)
    }
    #endif
}

@MainActor
final class IssueReportTests: XCTestCase {
    func testReturnToHeadlinesKeepsOnlyThePreviousStoryNumber() throws {
        let log = IssueLog()
        log.begin(interview: false, story: true)
        log.observe(["screen": ["view": "exploration", "storyId": "private"]], openStoryNumber: 4)
        log.record(.listUpdate)
        log.observe(["screen": ["view": "stories", "visibleStoryIds": ["private"]], "outcome": "ok"])
        log.mark()
        log.end("user")
        let text = try XCTUnwrap(log.marks.first).timeline
        XCTAssertTrue(text.contains("Screen at mark: Headlines"))
        XCTAssertTrue(text.contains("Previously open: #4"))
        XCTAssertTrue(text.contains("Received Headlines view"))
        XCTAssertFalse(text.contains("private"))
        XCTAssertFalse(text.contains("Tapped All stories"))
    }

    func testGroupedReportPreservesChosenMomentsAndRejectsEmptyCopy() {
        let log = IssueLog()
        for event in [IssueEvent.tappedStory, .tappedList, .skippedUpdate] {
            log.begin(interview: false, story: false)
            log.record(event)
            log.mark()
            log.end("user")
        }
        let all = SupportReport(category: .navigation, note: "Unexpected jump", snapshots: log.marks)
        XCTAssertEqual(all.body.components(separatedBy: "Screen at mark").count, 4)
        XCTAssertTrue(all.body.contains("Issue 3 of 3"))
        XCTAssertTrue(all.body.contains("Tapped All stories"))
        let subset = SupportReport(category: .navigation, note: "", snapshots: [log.marks[0], log.marks[2]])
        XCTAssertFalse(subset.body.contains("Tapped All stories"))
        XCTAssertTrue(subset.body.contains("Issue 2 of 2"))
        XCTAssertTrue(subset.canShare)
        XCTAssertFalse(SupportReport(category: .voice, note: "   \n", snapshots: []).canShare)
        XCTAssertTrue(SupportReport(category: .voice, note: "UI issue", snapshots: []).canShare)
        for mark in subset.snapshots { log.discard(mark.id) }
        XCTAssertEqual(log.marks.map(\.id), [all.snapshots[1].id])
    }

    func testExtensionOutcomeSurvivesRollingWindowAndResetsForNewCall() throws {
        var time = Date()
        let log = IssueLog(now: { time })
        for outcome in [IssueEvent.extraAdded, .extraFailed, .extraInterrupted, .extraTimedOut, .extraDeclined] {
            log.begin(interview: false, story: true)
            log.record(.connected)
            time.addTimeInterval(272)
            log.record(.extraRequested)
            log.record(outcome)
            time.addTimeInterval(128)
            log.mark()
            log.end("user")
            let timeline = try XCTUnwrap(log.marks.last).timeline
            XCTAssertTrue(timeline.contains("Time in call: 6:40"))
            XCTAssertTrue(timeline.contains("Extension at mark: " + outcome.rawValue))
        }
        log.begin(interview: false, story: false)
        log.end("user")
        XCTAssertFalse(try XCTUnwrap(log.latest()).timeline.contains("Extension at mark"))
    }

    #if DEBUG
    func testSpeechIsOptInAndBoundedToEachMark() throws {
        var time = Date()
        let log = IssueLog(now: { time })
        log.begin(interview: true, story: false)
        log.recordSpeech(role: "user", delta: "interview")
        log.mark()
        log.end("user")
        XCTAssertTrue(log.marks.isEmpty)
        log.begin(interview: false, story: true)
        log.recordSpeech(role: "assistant", delta: "too early")
        time.addTimeInterval(91)
        log.recordSpeech(role: "user", delta: "Can you")
        log.recordSpeech(role: "user", delta: " go back?")
        log.recordSpeech(role: "system", delta: "unexpected")
        log.mark()
        time.addTimeInterval(5)
        log.recordSpeech(role: "assistant", delta: "Here is the story.")
        time.addTimeInterval(6)
        log.recordSpeech(role: "assistant", delta: "too late")
        log.end("user")
        let safe = SupportReport(category: .voice, note: "", snapshots: log.marks)
        XCTAssertFalse(safe.body.contains("go back"))
        XCTAssertFalse(safe.body.contains("Here is"))
        let report = SupportReport(category: .voice, note: "", snapshots: log.marks, includeConversation: true)
        XCTAssertTrue(report.body.contains("You: Can you go back?"))
        XCTAssertTrue(report.body.contains("Assistant: Here is the story."))
        for word in ["interview", "unexpected", "too early", "too late"] {
            XCTAssertFalse(report.body.contains(word))
        }
        log.begin(interview: false, story: false)
        log.recordSpeech(role: "user", delta: "new session")
        log.end("transport")
        let latest = try XCTUnwrap(log.latest())
        XCTAssertFalse(latest.transcript.contains("go back"))
        XCTAssertTrue(latest.transcript.contains("new session"))
        log.clear()
        XCTAssertNil(log.latest())
        XCTAssertTrue(log.marks.isEmpty)
    }
    #endif

    func testOnlyLocalLabelsReachThePreview() throws {
        let log = IssueLog()
        log.begin(interview: false, story: false)
        log.observe(["screen": ["view": "exploration", "primarySection": "EvidencePanel",
                                "storyId": "sensitive-id", "visibleStories": ["sensitive title"],
                                "caption": "sensitive text", "contextKey": "sensitive key"],
                     "outcome": "sensitive outcome"])
        log.mark()
        log.end("sensitive reason")
        let snapshot = try XCTUnwrap(log.marks.first)
        let info = SupportReport(category: .voice, note: "Test note", snapshot: snapshot).body
        XCTAssertTrue(info.contains("Screen at mark: Sources"))
        XCTAssertTrue(info.contains("Screen unavailable"))
        XCTAssertTrue(info.contains("Disconnected"))
        XCTAssertFalse(info.contains("sensitive"))
        XCTAssertFalse(info.contains(snapshot.id.uuidString))
        let plain = SupportReport(category: .voice, note: "Test note", snapshot: nil)
        XCTAssertEqual(plain.body, plain.subject + "\n\nTest note")
        XCTAssertFalse(plain.body.contains("iOS"))
        XCTAssertTrue(SupportReport(category: .voice, note: String(repeating: "x", count: 1001), snapshot: nil)
            .body.hasSuffix(String(repeating: "x", count: 1000)))
    }

    func testMarkWindowAndSessionBoundaries() throws {
        var time = Date(timeIntervalSince1970: 1_700_000_000)
        let log = IssueLog(now: { time })
        log.begin(interview: false, story: true)
        log.record(.searching)
        time.addTimeInterval(91)
        log.record(.input)
        log.mark()
        log.mark()
        time.addTimeInterval(4)
        log.record(.screenError)
        time.addTimeInterval(7)
        log.record(.playing)
        log.end("session_limit")
        XCTAssertFalse(log.marking)
        XCTAssertEqual(log.marks.count, 1)
        let mark = try XCTUnwrap(log.marks.first)
        XCTAssertTrue(mark.timeline.contains("Speech recognized"))
        XCTAssertTrue(mark.timeline.contains("Screen update failed"))
        XCTAssertFalse(mark.timeline.contains("Playback active"))
        XCTAssertFalse(mark.timeline.contains("Searching"))
        XCTAssertNil(log.latest(), "A marked session should not appear twice")
        log.begin(interview: false, story: true)
        log.record(.searching)
        log.end("session_limit")
        time.addTimeInterval(75)
        XCTAssertTrue(try XCTUnwrap(log.latest()).timeline.contains("Time limit"))
        time.addTimeInterval(91)
        XCTAssertNil(log.latest())
        log.begin(interview: false, story: false)
        log.record(.connected)
        log.mark()
        log.end("transport")
        XCTAssertEqual(log.marks.count, 2)
        XCTAssertFalse(try XCTUnwrap(log.marks.last).timeline.contains("Speech recognized"))
        log.discard(mark.id)
        XCTAssertEqual(log.marks.count, 1)
        log.clear()
        XCTAssertTrue(log.marks.isEmpty)
        XCTAssertNil(log.latest())
    }

    func testInterviewExclusionAndBoundedMarks() {
        let log = IssueLog()
        log.begin(interview: true, story: false)
        log.record(.input)
        log.mark()
        log.end("user")
        XCTAssertTrue(log.marks.isEmpty)
        XCTAssertNil(log.latest())
        for _ in 0..<7 {
            log.begin(interview: false, story: false)
            for _ in 0..<200 { log.record(.quiet); log.record(.playing) }
            log.mark()
            log.end("user")
        }
        XCTAssertEqual(log.marks.count, 5)
        XCTAssertTrue(log.marks.allSatisfy { $0.timeline.split(separator: "\n").count <= 121 })
        log.begin(interview: true, story: false)
        XCTAssertNil(log.latest())
        log.clear()
    }
}

#if DEBUG
@MainActor
final class SessionDiagnosticsTests: XCTestCase {
    private func folder() -> URL {
        FileManager.default.temporaryDirectory.appendingPathComponent("flowpath-diagnostic-test-\(UUID().uuidString)", isDirectory: true)
    }

    func testMarkAfterDisconnectAndClearBeforeNextSession() throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        var clock = Date(timeIntervalSince1970: 1_700_000_000)
        let recorder = SessionDiagnostics(folderOverride: directory, now: { clock })
        recorder.enabled = true
        recorder.record(.userSpeech, fields: ["transcript": "prior session"])
        clock.addTimeInterval(80)
        recorder.record(.session, fields: ["event": "ended", "reason": "session limit"])
        recorder.preserveEndedSession()
        clock.addTimeInterval(20)
        recorder.markIssue()
        XCTAssertEqual(recorder.reports.count, 1)
        XCTAssertTrue(recorder.reports[0].text(includeConversation: true).contains("reason=session limit"))
        recorder.beginSession()
        recorder.markIssue()
        XCTAssertEqual(recorder.reports.count, 2)
        XCTAssertTrue(recorder.reports[0].text(includeConversation: true).contains("prior session"))
        clock.addTimeInterval(1)
        recorder.record(.userSpeech, fields: ["transcript": "new session"])
        recorder.preserveEndedSession()
        recorder.record(.screen, fields: ["view": "post-end"])
        recorder.markIssue()
        XCTAssertEqual(recorder.reports.count, 3)
        XCTAssertFalse(recorder.reports[0].text(includeConversation: true).contains("post-end"))
        XCTAssertFalse(recorder.reports[0].text(includeConversation: true).contains("prior session"))
        clock.addTimeInterval(90)
        recorder.markIssue()
        XCTAssertEqual(recorder.reports.count, 3)
        recorder.enabled = false
        recorder.enabled = true
        recorder.markIssue()
        XCTAssertEqual(recorder.reports.count, 3)
    }

    func testReportRedactsConversationAndCoalescesSpeech() {
        let timestamp = Date(timeIntervalSince1970: 1_700_000_000.123)
        let entries = [
            DiagnosticEntry(id: UUID(), at: timestamp, kind: .userSpeech, fields: ["transcript": "Take me "]),
            DiagnosticEntry(id: UUID(), at: timestamp.addingTimeInterval(0.3), kind: .userSpeech, fields: ["transcript": "back"]),
            DiagnosticEntry(id: UUID(), at: timestamp.addingTimeInterval(0.4), kind: .screen, fields: ["view": "story"])
        ]
        let report = DiagnosticReport(id: UUID(), markedAt: timestamp, entries: entries, build: "6")
        let safe = report.text(includeConversation: false)
        XCTAssertFalse(safe.contains("Take me"))
        XCTAssertFalse(safe.contains("back"))
        XCTAssertTrue(safe.contains("conversation text removed"))
        XCTAssertTrue(safe.contains("view=story"))
        XCTAssertTrue(safe.contains("Build: 6"))
        XCTAssertTrue(safe.contains(".123Z"))
        XCTAssertTrue(report.text(includeConversation: true).contains("transcript=Take me back"))
    }

    func testUnmarkedEventsAreDiscardedAndOnlyAllowedFieldsPersist() throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        var clock = Date(timeIntervalSince1970: 1_700_000_000.123)
        let recorder = SessionDiagnostics(folderOverride: directory, now: { clock })
        recorder.record(.userSpeech, fields: ["transcript": "ignored while disabled"])
        recorder.enabled = true
        recorder.record(.userSpeech, fields: ["transcript": "discarded"])
        recorder.endSession()
        XCTAssertTrue(recorder.reports.isEmpty)
        recorder.record(.screen, fields: ["view": "story", "secret": "must not be recorded"])
        clock.addTimeInterval(1)
        recorder.markIssue()
        recorder.markIssue()
        XCTAssertTrue(recorder.capturing)
        recorder.record(.result, fields: ["result": "ok"])
        recorder.endSession()
        XCTAssertFalse(recorder.capturing)
        XCTAssertEqual(recorder.reports.count, 1)
        let text = recorder.reports[0].text(includeConversation: true)
        XCTAssertFalse(text.contains("discarded"))
        XCTAssertFalse(text.contains("must not be recorded"))
        XCTAssertTrue(text.contains("view=story"))
        XCTAssertTrue(text.contains("result=ok"))
        let reloaded = SessionDiagnostics(folderOverride: directory, now: { clock })
        XCTAssertEqual(reloaded.reports.count, 1)
        XCTAssertEqual(reloaded.reports[0].markedAt.timeIntervalSince1970, clock.timeIntervalSince1970, accuracy: 0.001)
    }

    func testNavigationReasonsSurviveRedactionAndRelaunch() throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        let recorder = SessionDiagnostics(folderOverride: directory)
        recorder.enabled = true
        recorder.record(.result, fields: ["event": "navigation skipped", "turnId": "7", "source": "server",
            "reason": "focus changed", "focusedStoryId": "fixture-story", "transcript": "private speech"])
        recorder.markIssue()
        recorder.endSession()
        let report = try XCTUnwrap(SessionDiagnostics(folderOverride: directory).reports.first)
        let text = report.text(includeConversation: false)
        XCTAssertTrue(text.contains("focusedStoryId=fixture-story"))
        XCTAssertTrue(text.contains("reason=focus changed"))
        XCTAssertTrue(text.contains("turnId=7"))
        XCTAssertFalse(text.contains("private speech"))
    }

    func testRollingWindowReportLimitAndExpiry() throws {
        let directory = folder()
        defer { try? FileManager.default.removeItem(at: directory) }
        var clock = Date(timeIntervalSince1970: 1_700_000_000)
        let recorder = SessionDiagnostics(folderOverride: directory, now: { clock })
        recorder.enabled = true
        recorder.record(.screen, fields: ["view": "old"])
        clock.addTimeInterval(91)
        recorder.record(.screen, fields: ["view": "new"])
        recorder.markIssue()
        recorder.endSession()
        let text = recorder.reports[0].text(includeConversation: true)
        XCTAssertFalse(text.contains("view=old"))
        XCTAssertTrue(text.contains("view=new"))
        for _ in 0..<14 {
            clock.addTimeInterval(1)
            recorder.beginSession()
            recorder.record(.session, fields: ["event": "connecting"])
            recorder.markIssue()
            recorder.endSession()
        }
        XCTAssertEqual(recorder.reports.count, 12)
        XCTAssertEqual(try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).filter { $0.pathExtension == "json" }.count, 12)
        clock.addTimeInterval(8 * 24 * 60 * 60)
        recorder.refresh()
        XCTAssertTrue(recorder.reports.isEmpty)
        XCTAssertTrue(try FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil).isEmpty)
    }
}
#endif

final class BriefingProfileTests: XCTestCase {
    func testLocationProfessionAndInterestsBeyondSharedHeadlines() {
        let titles = ["Major US decision", "Major world emergency", "Major scientific discovery", "Foreign minister appoints deputy", "Film industry changes streaming contracts", "New York City expands subway service", "Renewable energy pilot begins"]
        let stories: [[String: Any]] = titles.enumerated().map { ["id": "story-\($0.offset)", "title": $0.element] }
        var profile = BriefingProfile()
        profile.region = "NYC"
        profile.background = "Actor"
        profile.interests = ["Climate"]
        let ranked = profile.ordered(stories)
        XCTAssertEqual(ranked.prefix(3).compactMap { $0["title"] as? String }, Array(titles.prefix(3)))
        XCTAssertEqual(ranked.dropFirst(3).compactMap { $0["title"] as? String }, [titles[5], titles[6], titles[4], titles[3]])
        profile.region = "New York"
        let places: [[String: Any]] = Array(stories.prefix(3)) + [["title": "New Hampshire changes policy"], ["title": "New York expands transit"]]
        XCTAssertEqual(profile.ordered(places)[3]["title"] as? String, "New York expands transit")
    }

    func testThirtyStoryPrivateGuidanceAndStableTies() {
        var profile = BriefingProfile()
        profile.background = "Teacher"
        let stories: [[String: Any]] = (0..<30).map { ["id": "story-\($0)", "title": $0 == 29 ? "University changes education funding" : "Development \($0)"] }
        let ranked = profile.ordered(stories)
        XCTAssertEqual(ranked[3]["id"] as? String, "story-29")
        XCTAssertEqual(ranked[4]["id"] as? String, "story-3")
        let guidance = profile.sessionGuidance(stories: stories)
        XCTAssertEqual((guidance["order"] as? [String])?.count, 30)
        XCTAssertEqual(Set(guidance.keys), Set(["mode", "depth", "minutes", "order"]))
        XCTAssertNil(guidance["background"])
        XCTAssertEqual(profile.ordered([]).count, 0)
    }

    func testInterviewValidationAndPriority() {
        XCTAssertNil(BriefingProfile.fromInterview(["minutes": 31]))
        guard let profile = BriefingProfile.fromInterview(["interests": ["science"], "depth": "deep", "minutes": 8]) else { return XCTFail() }
        let stories: [[String: Any]] = (0..<6).map { ["title": $0 == 5 ? "Science discovery" : "Story \($0)"] }
        let result = profile.ordered(stories)
        XCTAssertEqual(result.prefix(3).compactMap { $0["title"] as? String }, ["Story 0", "Story 1", "Story 2"])
        XCTAssertEqual(result[3]["title"] as? String, "Science discovery")
    }

    @MainActor func testSaveReloadAndReset() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let preferences = BriefingPreferences(offline: true, folderOverride: directory)
        var profile = BriefingProfile()
        profile.region = "Brooklyn"
        XCTAssertTrue(preferences.save(profile))
        let restored = BriefingPreferences(offline: true, folderOverride: directory)
        XCTAssertEqual(restored.profile, profile)
        XCTAssertTrue(restored.reset())
        XCTAssertNil(BriefingPreferences(offline: true, folderOverride: directory).profile)
    }
}

extension BriefingProfileTests {
    @MainActor func testValidationAndPrivateGuidance() {
        XCTAssertNil(BriefingProfile.fromInterview(["interests": "science"]))
        XCTAssertNil(BriefingProfile.fromInterview(["depth": 42]))
        let preferences = BriefingPreferences(offline: true)
        var invalid = BriefingProfile()
        invalid.background = String(repeating: "a", count: 241)
        XCTAssertFalse(preferences.save(invalid))
        XCTAssertNotNil(preferences.error)
        var profile = BriefingProfile()
        profile.background = "I work in renewable energy"
        profile.perspective = "Understand climate policy"
        let stories: [[String: Any]] = (0..<5).map { ["id": "story_\($0)", "title": $0 == 4 ? "Climate policy" : "Story \($0)"] }
        let guidance = profile.sessionGuidance(stories: stories)
        XCTAssertEqual((guidance["order"] as? [String])?[3], "story_4")
        XCTAssertNil(guidance["background"])
        XCTAssertNil(guidance["perspective"])
    }
}

extension BriefingProfileTests {
    @MainActor func testNewsModelOrderingAndResetAfterVoiceDisplay() async {
        let model = NewsModel(offline: true)
        await model.load()
        let original = model.stories.compactMap { $0["id"] as? String }
        guard model.stories.count >= 5, let target = model.stories[4]["title"] as? String else { return XCTFail() }
        var profile = BriefingProfile()
        profile.interests = [target]
        model.personalize(profile)
        let ordered = model.stories.compactMap { $0["id"] as? String }
        model.personalize(profile)
        XCTAssertEqual(model.stories.compactMap { $0["id"] as? String }, ordered)
        var voiceMeta = model.catalog
        voiceMeta.removeValue(forKey: "items")
        model.receive(["view": "stories", "stories": model.stories.reversed().map { $0 }, "storyCatalog": voiceMeta])
        XCTAssertEqual(model.stories.compactMap { $0["id"] as? String }, Array(ordered.reversed()))
        model.personalize(nil)
        XCTAssertEqual(model.stories.compactMap { $0["id"] as? String }, original)
    }
}

final class NewsVoiceOriginTests: XCTestCase {
    @MainActor func testAppStoreVoiceUsesOnlyTheNewsService() {
        let id = "me.thomasdevito.flowpathnews"
        let service = "https://flowpath-news-voice-317729996674.us-east4.run.app"
        let configured = Bundle.main.object(forInfoDictionaryKey: "FlowPathNewsVoiceOrigin") as? String
        XCTAssertEqual(configured, service)
        XCTAssertEqual(NewsVoice.voiceOrigin(bundleID: id, configured: configured).absoluteString, service)
        for invalid in [nil, service + "/redirect", service + ".other.run.app", "https://another.run.app"] {
            XCTAssertEqual(NewsVoice.voiceOrigin(bundleID: id, configured: invalid).host, "flowpathapp.com")
        }
        XCTAssertEqual(NewsVoice.voiceOrigin(bundleID: nil, configured: service).host, "flowpathapp.com")
    }

    @MainActor func testTestBundleAcceptsOnlySecureCloudRunOrigin() {
        let valid = "https://flowpath-news-test-123.us-central1.run.app"
        let id = "me.thomasdevito.flowpathnews.test"
        XCTAssertEqual(NewsVoice.voiceOrigin(bundleID: id, configured: valid).absoluteString, valid)
        for bad in ["http://example.run.app", "https://run.app", "https://example.run.app.evil.com", "https://example.run.app/path", "https://user@example.run.app", "https://example.run.app?x=1", "https://example.run.app:443"] {
            XCTAssertEqual(NewsVoice.voiceOrigin(bundleID: id, configured: bad).host, "flowpathapp.com")
        }
        XCTAssertEqual(NewsVoice.voiceOrigin(bundleID: "me.thomasdevito.flowpathnews", configured: valid).host, "flowpathapp.com")
    }
}
