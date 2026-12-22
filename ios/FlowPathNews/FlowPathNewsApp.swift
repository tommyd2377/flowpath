import SwiftUI
import UIKit
import FlowPathKit

let newsPageDuration: Double = 0.34

@main
struct FlowPathNewsApp: App {
    private let preferences: UserDefaults = {
        #if DEBUG
        if NewsHome.isOffline {
            let preview = UserDefaults(suiteName: "FlowPathNews.offline")!
            if ProcessInfo.processInfo.arguments.contains("-resetPreview") {
                preview.removePersistentDomain(forName: "FlowPathNews.offline")
            }
            return preview
        }
        #endif
        return .standard
    }()

    var body: some Scene {
        WindowGroup {
            NewsHome().defaultAppStorage(preferences)
        }
    }
}

private let voices: [FlowVoice] = [
    .init(id: "marin", name: "Marin", accent: "Default"),
    .init(id: "gleam", name: "Gleam", accent: "North American"),
    .init(id: "meridian", name: "Meridian", accent: "North American"),
    .init(id: "halo", name: "Halo", accent: "British"),
    .init(id: "vesper", name: "Vesper", accent: "British"),
    .init(id: "willow", name: "Willow", accent: "Irish"),
    .init(id: "stone", name: "Stone", accent: "Irish")
]

private enum Sheet: String, Identifiable {
    case voices, about, settings, report
    var id: String { rawValue }
}

@MainActor
private struct NewsHome: View {
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.dynamicTypeSize) private var typeSize
    @StateObject private var model = NewsModel(offline: Self.isOffline)
    @StateObject private var voice = NewsVoice()
    #if DEBUG || FLOWPATH_DIAGNOSTICS
    @ObservedObject private var diagnostics = SessionDiagnostics.shared
    #endif
    @AppStorage("newsDarkMode") private var darkMode = false
    @AppStorage("newsAccent") private var theme = NewsTheme.blue
    @AppStorage("preferredVoice") private var selected = "marin"
    @AppStorage("liveCaptions") private var captions = false
    @AppStorage("allowResearch") private var researchConsent = false
    @AppStorage("allowVoice") private var voiceConsent = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @StateObject private var preferences = BriefingPreferences(offline: Self.isOffline)
    @State private var skippedInterview = false
    @State private var revealed = false
    @State private var retake = false
    @State private var launchInterview = false
    @State private var interviewSaved = false
    @State private var sheet: Sheet?
    @State private var pendingStory: String?
    @State private var askVoice = false
    @State private var screenRequest: [String: Any]?
    @State private var started = false
    @State private var slow = false

    nonisolated static var isOffline: Bool {
        #if DEBUG
        let process = ProcessInfo.processInfo
        return process.arguments.contains("-offline") || process.environment["XCTestConfigurationFilePath"] != nil
            || NSClassFromString("XCTestCase") != nil
        #else
        return false
        #endif
    }

    private var talking: Bool { voice.active || voice.connecting }
    private var detail: Bool { model.display["view"] as? String == "exploration" }
    private var busy: Bool { model.busy || voice.busy || voice.connecting }
    private var compact: Bool { detail || typeSize.isAccessibilitySize }
    private var ready: Bool { !model.stories.isEmpty && !model.loading && !model.busy }

    private var interviewing: Bool { !revealed && (retake || (!skippedInterview && preferences.profile == nil)) }

    @ScaledMetric(relativeTo: .title2) private var titleHeight: CGFloat = 35
    @ScaledMetric(relativeTo: .subheadline) private var interviewHeight: CGFloat = 40
    private var waveHeight: CGFloat { compact ? 48 : 90 }

    private func surface(in geometry: GeometryProxy) -> some View {
        // Place the wave about 65% up the full screen. Keep room for larger text.
        let insets = geometry.safeAreaInsets
        let waveCenter = (geometry.size.height + insets.top + insets.bottom) * 0.35 - insets.top
        let aboveWave = 54 + titleHeight + (interviewing ? interviewHeight : 0) + waveHeight / 2
        return VStack(spacing: 0) {
            toolbar
            if !revealed {
                Spacer(minLength: 4).frame(maxHeight: max(4, waveCenter - aboveWave))
            }
            VStack(spacing: 0) {
                if !revealed {
                    Text(interviewing ? "Your daily briefing" : welcomeTitle)
                        .font(.title2.weight(.semibold)).multilineTextAlignment(.center)
                        .padding(.horizontal).padding(.bottom, 8)
                    if interviewing {
                        Text("Take a 2–3 minute voice interview to choose your topics, pace and depth.")
                            .font(.subheadline).foregroundStyle(Color.mutedNews)
                            .multilineTextAlignment(.center).padding(.horizontal, 28)
                    }
                }
                conversationControl
                if !talking && !interviewing {
                    IssueReminder(log: voice.issues) { sheet = .report }
                }
                if let notice = voice.timeNotice, voice.active {
                    VStack(spacing: 2) {
                        switch notice {
                        case .added:
                            Text("5 minutes added")
                                .task {
                                    try? await Task.sleep(for: .seconds(3))
                                    if !Task.isCancelled { voice.dismissAddedTime() }
                                }
                        case .requesting:
                            ProgressView("Adding time…")
                        case .declined:
                            Text("Couldn’t add time. This call will end as scheduled.")
                        case .offer, .warning:
                            Text("Less than 30 seconds left in this voice session.")
                                .accessibilityIdentifier("voice-warning")
                            if notice == .offer {
                                Button("Add 5 minutes") {
                                    #if DEBUG
                                    if model.offline { voice.simulateTimeNotice(.added); return }
                                    #endif
                                    voice.addFiveMinutes()
                                }
                                    .font(.subheadline.weight(.medium)).foregroundStyle(theme.accent)
                                    .frame(minHeight: 44).accessibilityIdentifier("extend-session")
                            }
                        }
                    }
                    .font(.footnote).foregroundStyle(Color.mutedNews).multilineTextAlignment(.center)
                    .padding(.horizontal, 18).padding(.bottom, 8)
                } else if voice.canContinue && !talking && !interviewing {
                    HStack {
                        if let notice = voice.endNotice {
                            Text(notice).font(.footnote).foregroundStyle(Color.mutedNews)
                        }
                        Button("Start fresh") {
                            voice.discardContinuation()
                            toggleVoice()
                        }
                        .font(.subheadline.weight(.medium)).foregroundStyle(theme.accent)
                        .frame(minHeight: 44).disabled(!ready).accessibilityIdentifier("start-fresh")
                    }.padding(.horizontal, 18)
                }
                if let progress = voice.searchProgress ?? model.storyProgress {
                    HStack(spacing: 8) {
                        ProgressView().controlSize(.small).tint(theme.accent)
                        Text(progress).font(.subheadline).foregroundStyle(theme.accent)
                    }
                    .padding(.horizontal, 18).padding(.bottom, 12)
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(progress)
                    .accessibilityIdentifier("story-progress")
                }
                if let error = voice.error ?? model.error, !model.stories.isEmpty || voice.error != nil {
                    HStack {
                        Text(error).font(.footnote).fixedSize(horizontal: false, vertical: true)
                        Spacer()
                        Button {
                            voice.error = nil
                            model.error = nil
                        } label: {
                            Image(systemName: "xmark").frame(width: 44, height: 44)
                        }.accessibilityLabel("Dismiss")
                    }
                    .padding(.horizontal, 18).padding(.bottom, 6)
                }
            }
            .background(Color.ink)
            .zIndex(1)
            if !revealed {
                welcomeActions
                Spacer(minLength: 4)
            } else {
                storyContent
                    .transition(.opacity.animation(.easeOut(duration: reduceMotion ? 0 : 0.45)
                        .delay(reduceMotion ? 0 : 0.46)))
            }
        }
        .animation(reduceMotion ? nil : .smooth(duration: newsPageDuration), value: detail)
        .background(Color.ink.ignoresSafeArea())
    }

    private var welcomeTitle: String {
        if !ready { return "Your daily briefing" }
        if let name = preferences.profile?.name, !name.isEmpty { return "Your briefing is ready, " + name }
        return "Your briefing is ready"
    }

    private var storyContent: some View {
        NewsViewport(display: model.display, stories: model.stories, busy: busy,
                     voiceActive: voice.active, speechRevision: voice.speechRevision,
                     request: screenRequest, report: reportScreen, onBrowse: voice.dismissNarration,
                     onBack: { act(["type": "show_stories"]) }) { followUp in
            if detail {
                StoryDetail(display: model.display, followUp: followUp)
                    .disabled(voice.connecting)
            } else if !model.stories.isEmpty {
                Briefing(model: model, busy: busy, voiceActive: talking,
                         speakingStoryID: voice.active ? voice.narration.highlightedID : nil, action: act)
                    .disabled(voice.connecting)
            } else if let error = model.error, !model.loading {
                ContentUnavailableView {
                    Label("Briefing unavailable", systemImage: "newspaper")
                } description: {
                    Text(error)
                } actions: {
                    Button("Try again") { Task { await model.load() } }
                        .buttonStyle(.bordered)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    @ViewBuilder private var welcomeActions: some View {
        if interviewing {
            if talking {
                if voice.busy { ProgressView("Preparing your preferences…") }
                Button("Finish interview", action: finishInterview)
                    .buttonStyle(.borderedProminent).foregroundStyle(Color.ink)
                    .disabled(!voice.active || voice.busy).accessibilityIdentifier("finish-interview")
            } else if let pending = voice.draft {
                Text(preferences.error ?? "Couldn’t save your briefing on this iPhone.")
                    .font(.footnote).multilineTextAlignment(.center).padding(.horizontal)
                Button("Retry save") { saveInterview(pending) }.frame(minHeight: 44)
                Button("Discard answers", role: .destructive) {
                    voice.draft = nil
                    preferences.error = nil
                    retake = false
                }.frame(minHeight: 44)
            } else {
                Text("OpenAI processes your voice and answers. Skip any question. When you finish, your preferences save automatically on this iPhone.")
                    .font(.footnote).foregroundStyle(Color.mutedNews)
                    .multilineTextAlignment(.center).padding(.horizontal, 28)
                if !retake {
                    Button("Set up manually") { sheet = .settings }.frame(minHeight: 44)
                        .accessibilityIdentifier("briefing-settings")
                }
                Button(retake ? "Cancel" : "Skip for now") { skippedInterview = true; retake = false }
                    .frame(minHeight: 44).accessibilityIdentifier("briefing-skip")
            }
        } else {
            if interviewSaved {
                Label("Briefing saved on this iPhone", systemImage: "checkmark.circle.fill")
                    .font(.subheadline).foregroundStyle(theme.accent)
                    .accessibilityIdentifier("briefing-saved")
            }
            if ready {
                Button("Read without voice", action: reveal)
                    .frame(minHeight: 44).accessibilityIdentifier("read-briefing")
            }
        }
        if let error = model.error, model.stories.isEmpty && !model.loading && !talking {
            Text(error).font(.footnote).multilineTextAlignment(.center).padding(.horizontal)
            Button("Try again") { Task { await model.load() } }.frame(minHeight: 44)
        }
    }

    private func reveal() {
        guard !revealed && ready else { return }
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.82)) { revealed = true }
    }

    private func finishInterview() {
        #if DEBUG
        if model.offline {
            voice.active = false
            voice.draft = BriefingProfile(name: "Alex", interests: ["Science"], depth: "deep")
            return
        }
        #endif
        voice.action(["type": "finish_interview"])
    }

    private func applyPreferences() {
        voice.discardContinuation()
        skippedInterview = false
        retake = false
        model.personalize(preferences.profile)
    }

    private func saveInterview(_ profile: BriefingProfile) {
        guard preferences.save(profile) else { return }
        voice.draft = nil
        applyPreferences()
        interviewSaved = true
    }

    var body: some View {
        GeometryReader { geometry in surface(in: geometry) }
        .preferredColorScheme(darkMode ? .dark : .light)
        .environment(\.newsTheme, theme)
        .tint(theme.accent)
        .sheet(item: $sheet, onDismiss: {
            if launchInterview {
                voice.discardContinuation()
                launchInterview = false
                interviewSaved = false
                retake = true
                model.receive(["view": "stories"])
                revealed = false
                toggleVoice()
            }
        }) { destination in
            Group {
                switch destination {
                case .voices:
                    VoicePicker(voices: voices, selected: $selected, captions: $captions, accent: theme.accent, title: "Voice and color") {
                        NewsColorPicker(selection: $theme)
                    }
                case .about:
                    AboutView(research: $researchConsent, microphone: $voiceConsent, darkMode: $darkMode,
                              supportReference: String(model.installationID.suffix(12)), issues: voice.issues) {
                        sheet = .settings
                    }
                case .report:
                    NavigationStack {
                        IssueReportView(log: voice.issues, reviewMark: true)
                            .toolbar {
                                ToolbarItem(placement: .confirmationAction) {
                                    Button("Close") { sheet = nil }
                                        .accessibilityIdentifier("issue-review-close")
                                }
                            }
                    }
                case .settings:
                    BriefingSettings(preferences: preferences, onInterview: { launchInterview = true },
                                     onSaved: { interviewSaved = false; applyPreferences() })
                }
            }
            .preferredColorScheme(darkMode ? .dark : .light)
            .environment(\.newsTheme, theme)
            .tint(theme.accent)
        }
        .alert("Explore this story with AI?", isPresented: Binding(
            get: { pendingStory != nil }, set: { if !$0 { pendingStory = nil } }
        ), presenting: pendingStory) { id in
            Button("Allow story analysis") {
                researchConsent = true
                act(["type": "select_story", "storyId": id])
            }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("FlowPath shares your selected stories and paths with OpenAI for research, web search and analysis. AI can make mistakes. You can withdraw permission in About.")
        }
        .alert("Talk with an AI voice?", isPresented: $askVoice) {
            Button("Allow and continue") {
                voiceConsent = true
                researchConsent = true
                startVoice()
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("OpenAI processes your microphone audio, transcripts and interview answers. For news conversations, FlowPath shares visible stories, choices, briefing order, time and depth. Starting voice also allows story analysis, including web search. Your phone keeps recent dialogue in memory for five minutes after a conversation and sends it again if you tap Continue. The voice is AI-generated and can make mistakes. Tap again to end. You can withdraw permission in About.")
        }
        .task {
            guard !started else { return }
            started = true
            #if FLOWPATH_DIAGNOSTICS
            // A local maintenance launch skips networking and leaves all other settings intact.
            if ProcessInfo.processInfo.environment["FLOWPATH_RESET_BRIEFING"] == "1" {
                if preferences.reset() { skippedInterview = false }
                return
            }
            #endif
            let news = model
            voice.onDisplay = { [weak news, screenBinding = $screenRequest] state in
                if let request = state["_screenRequest"] as? [String: Any] {
                    screenBinding.wrappedValue = request
                } else {
                    news?.receive(state)
                    #if DEBUG || FLOWPATH_DIAGNOSTICS
                    SessionDiagnostics.shared.record(.result, fields: [
                        "event": "phone received display", "view": state["view"] as? String ?? "",
                        "storyId": news?.storyID ?? "", "revision": String(state["revision"] as? Int ?? 0),
                        "status": followUpKey(state).isEmpty ? "no follow-up card" :
                            (state["insight"] is [String: Any] ? "follow-up card present" : "research card present")
                    ])
                    #endif
                }
            }
            voice.onEnded = { [weak news, screenBinding = $screenRequest] in
                screenBinding.wrappedValue = nil
                news?.voiceEnded()
            }
            model.personalize(preferences.profile)
            await model.load()
            #if DEBUG
            if model.offline { await prepareCapture() }
            #endif
        }
        .task(id: model.loading) {
            slow = false
            guard model.loading else { return }
            try? await Task.sleep(for: .seconds(5))
            if !Task.isCancelled { slow = true }
        }
        .onChange(of: voice.draft) { _, draft in
            if let draft { saveInterview(draft) }
        }
        .task(id: interviewSaved) {
            guard interviewSaved else { return }
            try? await Task.sleep(for: .seconds(4))
            if !Task.isCancelled { interviewSaved = false }
        }
        .onChange(of: voice.active && scenePhase == .active, initial: true) { _, keepAwake in
            UIApplication.shared.isIdleTimerDisabled = keepAwake
        }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false }
        .onChange(of: scenePhase) { _, phase in
            if phase == .background { voice.stop(reason: "background") }
        }
        .onChange(of: captions) { _, enabled in voice.setCaptions(enabled) }
        .onChange(of: voiceConsent) { _, allowed in if !allowed { voice.stop(reason: "withdrawn") } }
        .onChange(of: researchConsent) { _, allowed in
            if !allowed {
                voice.stop(reason: "withdrawn")
                model.cancel()
                Task { await model.handle(["type": "show_stories"]) }
            }
        }
    }

    private var toolbar: some View {
        HStack(spacing: 10) {
            Image("Logo").resizable().frame(width: 34, height: 34)
                .overlay {
                    if theme != .blue {
                        RoundedRectangle(cornerRadius: 7.65).fill(theme.wave).blendMode(.hue)
                    }
                }
                .compositingGroup()
                .accessibilityHidden(true)
            if !typeSize.isAccessibilitySize {
                HStack(spacing: 4) {
                    Text("FlowPath").fontWeight(.semibold)
                    Text("News").foregroundStyle(theme.accent)
                }
                .font(.headline).lineLimit(1).minimumScaleFactor(0.72)
                .accessibilityElement(children: .combine)
            }
            Spacer(minLength: 0)
            if talking {
                if !interviewing {
                    #if DEBUG || FLOWPATH_DIAGNOSTICS
                    if diagnostics.enabled {
                        Button { voice.issues.mark(); diagnostics.markIssue() } label: {
                            Label(diagnostics.capturing ? "Marked" : "Mark issue",
                                  systemImage: diagnostics.capturing ? "checkmark.circle.fill" : "flag")
                                .font(.caption.weight(.semibold)).lineLimit(1)
                                .frame(minWidth: 44, minHeight: 44)
                        }
                        .disabled(!voice.active || diagnostics.capturing)
                        .accessibilityIdentifier("mark-issue")
                    } else {
                        IssueMarkButton(log: voice.issues)
                    }
                    #else
                    IssueMarkButton(log: voice.issues)
                    #endif
                }
                Button { captions.toggle() } label: {
                    Image(systemName: captions ? "captions.bubble.fill" : "captions.bubble")
                        .frame(width: 44, height: 44)
                }
                .accessibilityLabel(captions ? "Hide captions" : "Show captions")
            } else {
                Button { sheet = .voices } label: {
                    HStack(spacing: 7) {
                        Image(systemName: "waveform")
                        Text(voices.first { $0.id == selected }?.name ?? "Marin")
                        Image(systemName: "chevron.down").font(.caption2)
                    }
                    .font(.subheadline.weight(.medium))
                    .padding(.horizontal, 13).padding(.vertical, 8)
                    .background(theme.accent.opacity(0.11), in: Capsule())
                    .frame(minHeight: 44)
                }
                .accessibilityLabel("Choose a voice and app color").accessibilityValue(selected.capitalized)
                .accessibilityIdentifier("voice-picker")
                Button { sheet = .about } label: {
                    Image(systemName: "info.circle").font(.title3).frame(width: 44, height: 44)
                }.accessibilityLabel("About").accessibilityIdentifier("about")
                    .disabled(voice.draft != nil)
            }
        }
        .padding(.leading, 20).padding(.trailing, 10).padding(.vertical, 5)
        .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
    }

    private var conversationControl: some View {
        Button(action: toggleVoice) {
            VStack(spacing: 4) {
                VoiceWaveform(levels: voice.levels, active: voice.active, connecting: voice.connecting,
                              color: theme.wave, peak: theme.wavePeak)
                    .frame(height: waveHeight)
                    .padding(.horizontal, 12)
                if talking {
                    Label(voice.connecting ? "Cancel connection" : interviewing ? "Cancel interview" : "End conversation", systemImage: "stop.circle.fill")
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Color.newsStop)
                    if captions && !voice.caption.isEmpty {
                        Text(voice.caption).font(.callout).lineLimit(3).multilineTextAlignment(.center)
                            .padding(.horizontal, 20)
                    }
                } else if interviewing {
                    Text("Tap to start your interview").font(.subheadline.weight(.semibold)).foregroundStyle(theme.accent)
                } else if model.loading || (!started && model.stories.isEmpty) {
                    HStack {
                        ProgressView().controlSize(.small)
                        Text(slow ? "Gathering news briefing…" : "Loading stories…")
                    }.foregroundStyle(theme.accent)
                } else if ready {
                    Text(voice.canContinue ? "Continue conversation" : !revealed ? "Tap the waveform to begin" : detail ? "Tap to talk about this story" : "Tap the waveform to talk")
                        .font(.subheadline.weight(.semibold)).foregroundStyle(theme.accent)
                } else if model.busy && model.storyProgress == nil {
                    Text("Gathering context…").font(.subheadline).foregroundStyle(Color.mutedNews)
                }
            }
            .padding(.bottom, voice.canContinue ? 0 : compact ? 12 : 22).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(voice.draft != nil || (!talking && !interviewing && !ready))
        .accessibilityIdentifier("conversation")
        .accessibilityLabel(talking ? (voice.connecting ? "Cancel connection" : interviewing ? "Cancel interview" : "End conversation") :
                                (interviewing ? "Start voice interview" : !ready ? "Conversation unavailable" : voice.canContinue ? "Continue conversation" : "Start conversation"))
        .accessibilityValue(voice.active && captions ? voice.caption : "")
    }

    private func act(_ action: [String: Any]) {
        guard !voice.connecting else { return }
        if voice.active {
            #if DEBUG || FLOWPATH_DIAGNOSTICS
            diagnostics.record(.action, fields: ["source": "tap", "action": action["type"] as? String ?? "",
                                                 "storyId": action["storyId"] as? String ?? ""])
            #endif
            if action["type"] as? String == "show_stories" {
                var state = model.display
                state["view"] = "stories"
                state.removeValue(forKey: "spotlightStoryId")
                model.receive(state)
            }
            voice.action(action)
            return
        }
        if action["type"] as? String == "select_story", let id = action["storyId"] as? String,
           !researchConsent {
            pendingStory = id
            return
        }
        if ["select_story", "show_stories", "refresh_stories"].contains(action["type"] as? String ?? "") {
            voice.discardContinuation()
        }
        Task {
            if action["type"] as? String == "refresh_stories" { await model.load() }
            else { await model.handle(action) }
        }
    }

    private func reportScreen(_ report: [String: Any]) {
        #if DEBUG || FLOWPATH_DIAGNOSTICS
        if diagnostics.enabled, let screen = report["screen"] as? [String: Any] {
            let visible = screen["visibleStoryIds"] as? [String] ?? []
            let titles = model.stories.compactMap { story -> String? in
                guard let id = story["id"] as? String, visible.contains(id) else { return nil }
                return "\(id) · \(story["title"] as? String ?? "")"
            }
            let headline = model.display["headline"] as? [String: Any]
            diagnostics.record(.screen, fields: [
                "source": "phone", "requestId": report["requestId"] as? String ?? "",
                "focusedStoryId": screen["focusedStoryId"] as? String ?? "",
                "event": report["type"] as? String ?? "receipt", "result": report["outcome"] as? String ?? "",
                "view": screen["view"] as? String ?? "", "storyId": model.storyID ?? "",
                "story": model.storyID == nil ? "" : headline?["title"] as? String ?? "",
                "visibleStories": titles.joined(separator: ", "),
                "visibleSections": (screen["visibleSections"] as? [String] ?? []).joined(separator: ", "),
                "after": String(screen["scrollY"] as? Int ?? 0),
                "atTop": String(screen["atTop"] as? Bool ?? false),
                "atBottom": String(screen["atBottom"] as? Bool ?? false),
                "screenContext": screen["primarySection"] as? String ?? "",
                "contextKey": screen["contextKey"] as? String ?? ""
            ])
        }
        #endif
        // The support timeline can identify a jump without storing article titles or IDs.
        let number = model.storyID.flatMap { id in
            model.stories.firstIndex { $0["id"] as? String == id }.map { $0 + 1 }
        }
        voice.screen(report, openStoryNumber: number)
    }

    private func toggleVoice() {
        #if DEBUG
        if model.offline && ProcessInfo.processInfo.arguments.contains("-simulateVoice") {
            if !talking && !interviewing { reveal() }
            voice.active.toggle()
            if ProcessInfo.processInfo.arguments.contains("-simulateTimeWarning") {
                voice.simulateTimeNotice(voice.active && !interviewing ? .offer : nil)
            }
            if voice.active {
                voice.issues.begin(interview: interviewing, story: detail)
                voice.issues.record(.connected)
                if ProcessInfo.processInfo.arguments.contains("-simulateReportSpeech") {
                    voice.issues.recordSpeech(role: "user", delta: "Go back")
                    voice.issues.recordSpeech(role: "assistant", delta: "Here is the story.")
                }
            } else {
                voice.issues.end("user")
                voice.dismissNarration(); model.voiceEnded(); diagnostics.endSession()
            }
            return
        }
        #endif
        if talking { voice.stop() }
        else if !voiceConsent || !researchConsent { askVoice = true }
        else { startVoice() }
    }

    private func startVoice() {
        guard !model.offline else {
            voice.error = "Voice calls are off in this offline preview."
            return
        }
        guard interviewing || ready, scenePhase != .background else { return }
        let interview = interviewing
        if !interview { reveal() }
        voice.start(installationID: model.installationID, voice: selected,
                    storyID: interview ? nil : model.storyID, captions: captions,
                    briefing: interview ? ["mode": "interview", "autoSave": true] : preferences.profile?.sessionGuidance(stories: model.stories),
                    display: model.display)
    }

    #if DEBUG
    private func prepareCapture() async {
        let args = ProcessInfo.processInfo.arguments
        guard let index = args.firstIndex(of: "-screen"), index + 1 < args.count else { return }
        revealed = true
        let target = args[index + 1]
        if target == "voices" { sheet = .voices; return }
        if target == "spotlight", let id = model.stories.dropFirst(5).first?["id"] as? String {
            voice.active = true
            voice.simulateNarration(id)
            model.receive(["view": "stories", "spotlightStoryId": id])
            return
        }
        if target == "searching" { voice.simulateSearch() }
        if ["gathering", "searching"].contains(target), let story = model.stories.first {
            model.receive(["view": "exploration", "headline": story, "storyResearch": ["phase": "gathering"]])
            return
        }
        guard ["story", "paths", "compare", "scenario"].contains(target),
              let first = model.stories.first?["id"] as? String else { return }
        await model.handle(["type": "select_story", "storyId": first])
        let map = model.display["exploration"] as? [String: Any]
        let ids = (map?["choices"] as? [[String: Any]] ?? []).compactMap { $0["id"] as? String }
        if target == "compare" { await model.handle(["type": "compare_paths", "nodeIds": ids]) }
        if target == "scenario", let id = ids.first { await model.handle(["type": "choose_path", "nodeId": id]) }
    }
    #endif
}
