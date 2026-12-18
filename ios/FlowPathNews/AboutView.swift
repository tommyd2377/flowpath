import SwiftUI
import FlowPathKit

struct AboutView: View {
    @Binding var research: Bool
    @Binding var microphone: Bool
    let supportReference: String
    let issues: IssueLog
    let configureBriefing: () -> Void
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 26) {
                    introduction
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
                    NavigationLink {
                        DiagnosticsView()
                    } label: {
                        Label("Diagnostics", systemImage: "stethoscope")
                    }
                    .accessibilityIdentifier("session-diagnostics")
                    #endif
                    section("Help and privacy", symbol: "questionmark.circle") {
                        Link("Support", destination: URL(string: "https://flowpathapp.com/support")!)
                            .accessibilityIdentifier("support-link")
                        Link("Privacy policy", destination: URL(string: "https://flowpathapp.com/privacy")!)
                            .accessibilityIdentifier("privacy-policy-link")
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
                        Text("Use the voice button to choose a voice and hear a preview before your next conversation.")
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
            .tint(.newsBlue)
            .preferredColorScheme(.dark)
        }
    }

    private var introduction: some View {
        VStack(alignment: .leading, spacing: 9) {
            Text("FlowPath News")
                .font(.title2.weight(.semibold))
                .foregroundStyle(Color(hex: 0xE4EAFA))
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
                .foregroundStyle(Color.newsBlue)
            VStack(alignment: .leading, spacing: 10, content: content)
                .font(.subheadline)
                .foregroundStyle(Color(hex: 0xD5DDEE))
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
        .background(Color(hex: 0x161F30), in: RoundedRectangle(cornerRadius: 14))
    }

    private var personalFooter: some View {
        VStack(spacing: 14) {
            Text("Presented by Thomas DeVito")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(Color.newsBlue)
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
                .foregroundStyle(Color.newsBlue)
                .background(Color.newsBlue.opacity(0.08), in: Circle())
        }
        .accessibilityLabel(label)
    }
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
