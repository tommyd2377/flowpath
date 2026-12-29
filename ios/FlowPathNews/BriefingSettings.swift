import SwiftUI
import UIKit

/// Manual setup and edits to the profile saved on this device.
struct BriefingSettings: View {
    @ObservedObject var preferences: BriefingPreferences
    let onInterview: () -> Void
    let onSaved: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var name = ""
    @State private var background = ""
    @State private var region = ""
    @State private var interests = ""
    @State private var depth = "balanced"
    @State private var minutes = 5
    @State private var perspective = ""
    @State private var confirmReset = false
    @State private var initialized = false
    private enum Field: Hashable { case name, background, region, interests, perspective }
    @FocusState private var focusedField: Field?

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text("Shape a briefing around your interests and the time you have.")
                        .foregroundStyle(Color.mutedNews)
                        .background(BriefingDismissKeyboard { focusedField = nil }.frame(width: 0, height: 0))
                    Button {
                        dismiss()
                        onInterview()
                    } label: {
                        Label(preferences.profile == nil ? "Start voice interview" : "Retake voice interview", systemImage: "waveform")
                    }.accessibilityIdentifier("briefing-interview")
                }
                Section("About you") {
                    TextField("Name", text: $name).focused($focusedField, equals: .name).accessibilityIdentifier("briefing-name")
                    TextField("What you do", text: $background).focused($focusedField, equals: .background).accessibilityIdentifier("briefing-background")
                    TextField("City or region", text: $region).focused($focusedField, equals: .region).accessibilityIdentifier("briefing-region")
                    TextField("Interests, separated by commas", text: $interests, axis: .vertical)
                        .focused($focusedField, equals: .interests)
                        .accessibilityIdentifier("briefing-interests")
                    TextField("What would you like to understand better?", text: $perspective, axis: .vertical)
                        .focused($focusedField, equals: .perspective)
                        .accessibilityIdentifier("briefing-perspective")
                }
                Section("Your daily briefing") {
                    Picker("Depth", selection: $depth) {
                        Text("Quick overview").tag("quick")
                        Text("A bit of both").tag("balanced")
                        Text("In depth").tag("deep")
                    }.accessibilityIdentifier("briefing-depth")
                    Stepper("About \(minutes) minutes", value: $minutes, in: 1...30)
                        .accessibilityIdentifier("briefing-minutes")
                }
                Section {
                    Text("The first three headlines stay in place. Your city or region gets extra priority in the remaining stories, alongside your profession, interests and goals. Local coverage depends on the stories available. Your time guides the pace. Calls last up to five minutes. When available, tap Add 5 minutes near the end to keep talking.")
                        .font(.footnote).foregroundStyle(Color.mutedNews)
                    Text("Your saved preferences stay on this iPhone. Briefing order, time and depth can be shared to guide the voice. OpenAI processes the interview audio. Please avoid sharing sensitive information.")
                        .font(.footnote).foregroundStyle(Color.mutedNews)
                    if let error = preferences.error {
                        Text(error).foregroundStyle(.red).accessibilityIdentifier("briefing-error")
                    }
                    if preferences.profile != nil {
                        Button("Delete saved preferences", role: .destructive) { confirmReset = true }
                            .accessibilityIdentifier("briefing-delete")
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.immediately)
            .background(Color.ink.ignoresSafeArea())
            .navigationTitle("Your Briefing")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItemGroup(placement: .keyboard) {
                    Spacer()
                    Button("Done") { focusedField = nil }
                        .accessibilityIdentifier("briefing-keyboard-done")
                }
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }.accessibilityIdentifier("briefing-save")
                }
            }
            .confirmationDialog("Delete your saved preferences?", isPresented: $confirmReset, titleVisibility: .visible) {
                Button("Delete preferences", role: .destructive) {
                    if preferences.reset() { dismiss(); onSaved() }
                }
                Button("Cancel", role: .cancel) {}
            } message: { Text("You can set up your briefing again at any time.") }
            .onAppear { load() }
        }
    }

    private func load() {
        guard !initialized else { return }
        initialized = true
        let profile = preferences.profile ?? BriefingProfile()
        name = profile.name
        background = profile.background
        region = profile.region
        interests = profile.interests.joined(separator: ", ")
        depth = profile.depth
        minutes = profile.minutes
        perspective = profile.perspective
    }

    private func save() {
        var profile = BriefingProfile()
        profile.name = name.trimmingCharacters(in: .whitespacesAndNewlines)
        profile.background = background.trimmingCharacters(in: .whitespacesAndNewlines)
        profile.region = region.trimmingCharacters(in: .whitespacesAndNewlines)
        profile.interests = interests.split(separator: ",").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        profile.depth = depth
        profile.minutes = minutes
        profile.perspective = perspective.trimmingCharacters(in: .whitespacesAndNewlines)
        if preferences.save(profile) { dismiss(); onSaved() }
    }
}

struct BriefingDismissKeyboard: UIViewRepresentable {
    let dismiss: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(dismiss: dismiss) }
    func makeUIView(context: Context) -> UIView {
        let view = UIView(frame: .zero)
        view.isUserInteractionEnabled = false
        return view
    }
    func updateUIView(_ view: UIView, context: Context) {
        context.coordinator.dismiss = dismiss
        DispatchQueue.main.async {
            var candidate = view.superview
            while let current = candidate {
                if let scroll = current as? UIScrollView {
                    context.coordinator.install(on: scroll)
                    break
                }
                candidate = current.superview
            }
        }
    }
    static func dismantleUIView(_ view: UIView, coordinator: Coordinator) {
        coordinator.remove()
    }

    final class Coordinator: NSObject, UIGestureRecognizerDelegate {
        var dismiss: () -> Void
        private weak var owner: UIView?
        private lazy var tap: UITapGestureRecognizer = {
            let gesture = UITapGestureRecognizer(target: self, action: #selector(didTap))
            gesture.cancelsTouchesInView = false
            gesture.delegate = self
            return gesture
        }()
        init(dismiss: @escaping () -> Void) { self.dismiss = dismiss }
        func install(on view: UIView) {
            guard owner !== view else { return }
            remove()
            owner = view
            view.addGestureRecognizer(tap)
        }
        func remove() { owner?.removeGestureRecognizer(tap); owner = nil }
        @objc private func didTap() { dismiss() }
        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            var view = touch.view
            while let current = view {
                if current is UITextField || current is UITextView || current is UIControl { return false }
                if current === owner { break }
                view = current.superview
            }
            return true
        }
        func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer,
                               shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool { true }
    }
}
