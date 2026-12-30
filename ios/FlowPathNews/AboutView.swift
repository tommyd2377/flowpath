import SwiftUI
import FlowPathKit

struct AboutView: View {
    @Environment(\.newsTheme) private var theme
    @Binding var research: Bool
    @Binding var microphone: Bool
    @Binding var darkMode: Bool
    let supportReference: String
    let issues: IssueLog
    let configureBriefing: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    introduction
                    section("Appearance", symbol: "circle.lefthalf.filled") {
                        Picker("Appearance", selection: $darkMode) {
                            Text("Light").tag(false)
                            Text("Dark").tag(true)
                        }
                        .pickerStyle(.segmented)
                        .accessibilityIdentifier("settings.appearance")
                    }
                    Button(action: configureBriefing) {
                        Label("Your Briefing", systemImage: "slider.horizontal.3")
                    }.accessibilityIdentifier("briefing-settings")
                    NavigationLink {
                        IssueReportView(log: issues)
                    } label: {
                        Label("Report an issue", systemImage: "flag")
                    }
                    .accessibilityIdentifier("report-issue")
                    #if DEBUG || FLOWPATH_DIAGNOSTICS
                    Text("In this test app, marking an issue keeps nearby conversation text in memory. You choose whether to include it in a report. Interviews are excluded.")
                        .font(.footnote).foregroundStyle(.secondary)
                    NavigationLink {
                        DiagnosticsView()
                    } label: {
                        Label("Diagnostics", systemImage: "stethoscope")
                    }
                    .accessibilityIdentifier("session-diagnostics")
                    #endif
                    section("Help and privacy", symbol: "questionmark.circle") {
                        informationLink("Support", subtitle: "Get help with FlowPath News", symbol: "lifepreserver", privacy: false, identifier: "support-link")
                        informationLink("Privacy policy", subtitle: "How your data is used", symbol: "hand.raised", privacy: true, identifier: "privacy-policy-link")
                        DisclosureGroup("Support reference") {
                            Text("For a data request, include this reference when you contact support. Save it before deleting the app.")
                            Text(supportReference)
                                .textSelection(.enabled)
                        }
                    }
                    section("How to use FlowPath News", symbol: "waveform") {
                        Text("Choose a story and ask a follow-up question. Swipe between Story, Answer and Sources to read the response or open the original reporting.")
                        Text("Tap the flag during a conversation to mark a problem. Afterward, review the report and choose whether to send it.")
                        Text("Say “scroll down,” “show me the sources,” or “back to all articles” to move around.")
                        Text("Tap the waveform to talk. Ask a question, choose another story, or interrupt the voice at any time. Tap the waveform again to end the conversation.")
                        Text("Tap the voice name to hear samples or choose a voice. Below the voices, pick an app color for the waveform and controls.")
                    }
                    section("AI and your privacy", symbol: "hand.raised") {
                        Text("FlowPath uses OpenAI for AI-generated voice and story analysis. AI can make mistakes, so check the linked reporting when accuracy matters.")
                        Text("Story analysis shares your selected stories and paths with OpenAI for research, web search and analysis. Voice conversations also share microphone audio, transcripts, story choices and visible story content with OpenAI.")
                        Text("You can withdraw permission below. To use a feature again, you’ll be asked for permission when you next choose it.")
                        permissions
                    }
                    personalFooter
                }
                .frame(maxWidth: 620, alignment: .leading)
                .padding(.horizontal, 22)
                .padding(.top, 22)
                .padding(.bottom, 36)
                .frame(maxWidth: .infinity)
            }
            .background(Color.ink.ignoresSafeArea())
            .navigationTitle("About")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") { dismiss() }
                }
            }
        }
    }

    private func informationLink(_ title: String, subtitle: String, symbol: String, privacy: Bool, identifier: String) -> some View {
        NavigationLink {
            AboutInformationPage(title: title, privacyPolicy: privacy)
        } label: {
            HStack(spacing: 14) {
                Image(systemName: symbol)
                    .font(.system(size: 19, weight: .medium))
                    .foregroundStyle(theme.accent)
                    .frame(width: 42, height: 42)
                    .background(theme.accent.opacity(0.12), in: RoundedRectangle(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.subheadline.weight(.semibold)).foregroundStyle(Color.detailText)
                    Text(subtitle).font(.footnote).foregroundStyle(Color.mutedNews)
                }
                Spacer(minLength: 8)
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(theme.accent)
                    .accessibilityHidden(true)
            }
            .padding(14)
            .frame(maxWidth: .infinity, minHeight: 72, alignment: .leading)
            .background(Color.newsCard, in: RoundedRectangle(cornerRadius: 16))
            .overlay(RoundedRectangle(cornerRadius: 16).stroke(theme.accent.opacity(0.2), lineWidth: 1))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier(identifier)
    }

    private var introduction: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("FlowPath News")
                .font(.title2.weight(.semibold))
                .foregroundStyle(Color.detailText)
            Text("Explore the news through conversation.")
                .foregroundStyle(Color.mutedNews)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func section<Content: View>(
        _ title: String,
        symbol: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Label(title, systemImage: symbol)
                .font(.headline)
                .foregroundStyle(theme.accent)
            VStack(alignment: .leading, spacing: 10, content: content)
                .font(.subheadline)
                .foregroundStyle(Color.newsBody)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var permissions: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text("Story analysis")
                Spacer()
                Text(research ? "Allowed" : "Not allowed").foregroundStyle(Color.mutedNews)
            }
            HStack {
                Text("Voice conversations")
                Spacer()
                Text(microphone ? "Allowed" : "Not allowed").foregroundStyle(Color.mutedNews)
            }
            Button("Withdraw voice permission") {
                microphone = false
            }
            .disabled(!microphone)
            .accessibilityIdentifier("withdraw-voice-consent")
            Button("Withdraw all AI permissions") {
                microphone = false
                research = false
            }
            .disabled(!microphone && !research)
            .accessibilityIdentifier("withdraw-all-consent")
        }
        .font(.subheadline)
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.newsCard, in: RoundedRectangle(cornerRadius: 14))
    }

    private var personalFooter: some View {
        VStack(spacing: 14) {
            Text("Presented by Thomas DeVito")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.accent)
            HStack(spacing: 12) {
                footerLink("Website", symbol: "globe", url: "https://thomasdevito.me/")
                footerLink("X / Twitter", symbol: "xmark", url: "https://x.com/thomasfdevito")
                footerLink("Telegram", symbol: "paperplane", url: "https://t.me/doubting_tom")
                footerLink("LinkedIn", symbol: "person.crop.square", url: "https://www.linkedin.com/in/tdevito")
                footerLink("GitHub", symbol: "chevron.left.forwardslash.chevron.right", url: "https://github.com/tommyd2377")
            }
            HStack(spacing: 4) {
                Text("Made with")
                FooterHeart()
                    .fill(Color(hex: 0xE25555))
                    .frame(width: 15, height: 15)
                    .accessibilityHidden(true)
                Text("in NYC")
            }
            .font(.footnote)
            .foregroundStyle(Color.mutedNews)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("Made with love in NYC")
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 6)
    }

    private func footerLink(_ label: String, symbol: String, url: String) -> some View {
        Link(destination: URL(string: url)!) {
            Image(systemName: symbol)
                .font(.system(size: 18, weight: .medium))
                .frame(width: 44, height: 44)
                .foregroundStyle(theme.accent)
                .background(theme.accent.opacity(0.08), in: Circle())
        }
        .accessibilityLabel(label)
    }
}

private struct AboutInformationPage: View {
    @Environment(\.newsTheme) private var theme
    let title: String
    let privacyPolicy: Bool

    private enum Content {
        case heading(String)
        case paragraph(String)
        case contact
    }

    private var content: [Content] {
        privacyPolicy ? Self.privacy : Self.support
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                ForEach(Array(content.enumerated()), id: \.offset) { _, item in
                    switch item {
                    case .heading(let value):
                        Text(value).font(.headline).foregroundStyle(theme.accent)
                            .padding(.top, 10).accessibilityAddTraits(.isHeader)
                    case .paragraph(let value):
                        Text(value).font(.body).foregroundStyle(Color.newsBody)
                            .fixedSize(horizontal: false, vertical: true)
                    case .contact:
                        Link(destination: URL(string: "mailto:\(SupportReport.address)")!) {
                            Label("Email support", systemImage: "envelope")
                                .font(.body.weight(.semibold))
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.bordered)
                        .tint(theme.accent)
                        .accessibilityIdentifier("information-email-support")
                        Text(verbatim: SupportReport.address)
                            .font(.footnote).foregroundStyle(Color.mutedNews)
                            .textSelection(.enabled)
                    }
                }
            }
            .frame(maxWidth: 620, alignment: .leading)
            .padding(22)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Color.ink.ignoresSafeArea())
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
        .accessibilityIdentifier("about-information-content")
    }

    private static let privacy: [Content] = [
        .paragraph("Updated December 30, 2026"),
        .paragraph("Thomas DeVito provides FlowPath News for iPhone and these help pages. You can browse the briefing without an account or microphone access. You decide whether to use AI story analysis and voice conversations."),
        .heading("Briefings and story choices"),
        .paragraph("The app creates a random identifier for this installation. Your iPhone stores it along with your selected voice, caption setting and sharing permissions. Voice previews play on your phone."),
        .paragraph("The app sends the identifier to FlowPath when it requests the briefing, including before you enable AI features. The briefing is shared across readers. FlowPath uses NewsCatcher to retrieve current news metadata and generated summaries, and OpenAI to organize and rewrite a shared briefing. Your saved profile is not sent to either service for this shared selection. When you explore a story, FlowPath saves the headline, selected story and paths you visit in a hosted database under your installation identifier so you can continue exploring."),
        .paragraph("The optional voice interview uses OpenAI to process what you say. Your saved briefing preferences stay on your iPhone. Your phone uses them to order the stories. For a personalized news conversation, it sends the story order, preferred depth and available time to FlowPath. You can edit or delete your preferences in About → Your Briefing."),
        .heading("AI research and voice"),
        .paragraph("With your permission, FlowPath sends the selected story, paths and relevant context to OpenAI for research, web searches and analysis. A safety identifier derived from your installation helps prevent abuse. Allowing voice also enables story analysis."),
        .paragraph("Once you allow microphone access and start a conversation, your iPhone streams audio to OpenAI. OpenAI processes your speech, transcripts and questions to respond. FlowPath shares details such as the story, options and section in view so the voice can follow along. The app does not take screenshots or read other apps."),
        .paragraph("Turning off captions hides the words on screen. Speech is still processed during the conversation. Tap the waveform again or leave the app to stop. Your phone keeps recent dialogue in memory for up to five minutes after a news conversation. Continue conversation shares that context again. Start fresh clears it."),
        .heading("Optional issue reports"),
        .paragraph("During a news conversation, your phone keeps up to 90 seconds of technical activity in memory, such as speech detection, playback, screen changes and connection errors. You can review recent activity for up to 90 seconds after the call. Marking an issue keeps a snapshot with up to ten more seconds of events. Up to five marks stay in memory until you discard them or the app process ends. Interviews are excluded."),
        .paragraph("The preview shows the category, your note and optional technical details, including app and iOS versions. The app doesn’t attach audio, transcripts, screenshots, headlines, briefing preferences or device identifiers. Anything you type in the note is included. Marking an issue doesn’t send a report. You can remove technical details before sharing."),
        .paragraph("If you send a report by email, Thomas receives the message, your sender address and any signature. He uses them to investigate problems and respond to you. Email copies may remain in mailboxes after you remove a mark. To request deletion, contact Thomas from the address you used to send the report. Your mail provider’s own policies apply."),
        .heading("Service providers and retention"),
        .paragraph("FlowPath does not save audio recordings or full conversation transcripts in its database. The app clears live captions when the session ends. A guest cookie used to manage voice access can last up to 30 days. FlowPath also uses session identifiers and usage counters to manage connections and limit abuse."),
        .paragraph("Saved story and path selections have no automatic expiration and may remain until deleted. Some research records are eligible for cleanup after 90 days. Shared research results may be reused for other readers and can last longer."),
        .paragraph("OpenAI has separate API data controls. By default, its abuse monitoring logs may include content for up to 30 days. Retention can vary by feature and configuration, and legal obligations may require longer retention."),
        .paragraph("Vercel hosts the website, the story service and voice connections for earlier versions of the app. From version 1.1, Google Cloud manages voice session connections. Microphone audio goes directly to OpenAI. These providers process technical information such as your IP address, device or browser information and request times to deliver and protect the service. Diagnostic log retention depends on the provider’s settings. News sources and other sites you open have their own policies."),
        .paragraph("FlowPath News does not sell your data or track you across other companies’ apps and websites for advertising."),
        .heading("Your choices"),
        .paragraph("In About, choose Withdraw voice permission or Withdraw all AI permissions to stop future sharing for those features. You can also disable microphone access in Settings → Privacy & Security → Microphone. Withdrawing permission or deleting the app does not erase information already stored on the server."),
        .heading("Access, correction or deletion"),
        .paragraph("Before deleting the app, open About and find your support reference. Email your request and that short reference to FlowPath News support below. Please leave out recordings, transcripts and sensitive details."),
        .paragraph("Thomas uses your contact details and reference to locate records, verify the request and respond. Additional verification may be needed. Without the reference, it may be difficult to identify your records."),
        .paragraph("For help with the app, choose Support in About."),
        .contact
    ]
    private static let support: [Content] = [
        .paragraph("Choose a headline to explore the reporting, or tap the waveform to talk through the news. You can interrupt with a question at any time. Tap the waveform again to end the conversation."),
        .heading("Get help"),
        .paragraph("Email FlowPath News support with what happened and what you expected. Please leave out recordings, transcripts and sensitive information."),
        .contact,
        .heading("Common questions"),
        .heading("How do I report an issue?"),
        .paragraph("During a news conversation, tap the flag to mark the moment without interrupting the voice. After the call, review your marks. In version 1.1, choose individual moments or tap Select All to include them in one report. If the voice cut out first, open About → Report an issue within 90 seconds to include recent activity. You can also use About to describe a problem without starting a conversation."),
        .paragraph("Choose the issue, describe what happened and check the preview. You can turn off Include technical details. Use Review in Mail if available, or tap Copy report and paste it into your email app within ten minutes. You decide whether to send it."),
        .heading("Why can’t I start a conversation?"),
        .paragraph("To go straight to the news, choose Skip for now if offered. Once the briefing is ready, tap the waveform and review the AI sharing notice. Voice needs an internet connection and microphone access. If you previously declined the microphone, open Settings → Privacy & Security → Microphone and enable FlowPath News."),
        .paragraph("If you cannot hear a response, check the media volume and whether audio is playing through Bluetooth headphones. Try a voice preview to check playback without using the microphone."),
        .heading("How do I change the voice or turn on captions?"),
        .paragraph("End the conversation and tap the voice name at the top. Press play to preview a voice, select a name and tap Done. You can turn on Show live captions here or use the captions button during a conversation."),
        .heading("Why did the conversation stop?"),
        .paragraph("A conversation lasts up to five minutes. In version 1.1, if Add 5 minutes appears during the final 30 seconds, tap it once to keep talking in the same conversation for up to ten minutes total. About 45 seconds of inactivity will still end the call. Leaving the app, a phone call or a lost connection can also interrupt it. If available, tap Continue conversation to use recent context or Start fresh to clear it."),
        .heading("Why is refresh unavailable?"),
        .paragraph("Everyone shares a briefing. The refresh control shows when the next update is available, usually five minutes after the last refresh. If the briefing does not load, check your connection and try again."),
        .heading("How do I check a story or report a mistake?"),
        .paragraph("Choose Sources in a story to read the underlying reporting. AI summaries can be wrong. To flag a mistake, describe it in About → Report an issue. Include the headline and briefing date only if you want to share them."),
        .heading("How do I change permissions or request deletion?"),
        .paragraph("End any conversation, open About with the info button and choose Withdraw voice permission or Withdraw all AI permissions. For data requests, see Access, correction or deletion in About → Privacy policy.")
    ]
}

// The canonical footer heart, drawn on its original 24-point viewBox.
private struct FooterHeart: Shape {
    func path(in rect: CGRect) -> Path {
        var path = Path()
        path.move(to: CGPoint(x: 2, y: 9.5))
        arc(&path, from: CGPoint(x: 2, y: 9.5), to: CGPoint(x: 11.591, y: 5.824), radius: 5.5, sweep: true)
        arc(&path, from: CGPoint(x: 11.591, y: 5.824), to: CGPoint(x: 12.409, y: 5.824), radius: 0.56, sweep: false)
        arc(&path, from: CGPoint(x: 12.409, y: 5.824), to: CGPoint(x: 22, y: 9.5), radius: 5.49, sweep: true)
        path.addCurve(to: CGPoint(x: 19, y: 15), control1: CGPoint(x: 22, y: 11.79), control2: CGPoint(x: 20.5, y: 13.5))
        path.addLine(to: CGPoint(x: 13.508, y: 20.313))
        arc(&path, from: CGPoint(x: 13.508, y: 20.313), to: CGPoint(x: 10.508, y: 20.332), radius: 2, sweep: true)
        path.addLine(to: CGPoint(x: 5, y: 15))
        path.addCurve(to: CGPoint(x: 2, y: 9.5), control1: CGPoint(x: 3.5, y: 13.5), control2: CGPoint(x: 2, y: 11.8))
        path.closeSubpath()
        return path.applying(CGAffineTransform(translationX: rect.minX, y: rect.minY)
            .scaledBy(x: rect.width / 24, y: rect.height / 24))
    }

    private func arc(_ path: inout Path, from start: CGPoint, to end: CGPoint, radius: CGFloat, sweep: Bool) {
        let dx = (start.x - end.x) / 2
        let dy = (start.y - end.y) / 2
        let radius = max(radius, hypot(dx, dy))
        let scale = sqrt(max(0, (radius * radius - dx * dx - dy * dy) / (dx * dx + dy * dy)))
        let sign: CGFloat = sweep ? 1 : -1
        let center = CGPoint(x: (start.x + end.x) / 2 + sign * scale * dy,
                             y: (start.y + end.y) / 2 - sign * scale * dx)
        let first = atan2(start.y - center.y, start.x - center.x)
        var delta = atan2(end.y - center.y, end.x - center.x) - first
        if sweep && delta < 0 { delta += 2 * .pi }
        if !sweep && delta > 0 { delta -= 2 * .pi }
        let count = max(1, Int(ceil(abs(delta) / (.pi / 2))))
        let step = delta / CGFloat(count)
        for i in 0..<count {
            let a = first + CGFloat(i) * step
            let b = a + step
            let k = 4 / 3 * tan(step / 4) * radius
            let point = CGPoint(x: center.x + radius * cos(b), y: center.y + radius * sin(b))
            let control1 = CGPoint(x: center.x + radius * cos(a) - k * sin(a),
                                   y: center.y + radius * sin(a) + k * cos(a))
            let control2 = CGPoint(x: point.x + k * sin(b), y: point.y - k * cos(b))
            path.addCurve(to: point, control1: control1, control2: control2)
        }
    }
}
