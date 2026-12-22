import AVFoundation
import SwiftUI

public struct FlowVoice: Identifiable, Hashable {
    public let id: String
    public let name: String
    public let accent: String

    public init(id: String, name: String, accent: String) {
        self.id = id
        self.name = name
        self.accent = accent
    }
}

/// A reusable voice selector. Samples are bundled locally and play only when
/// the listener explicitly taps the preview control.
public struct VoicePicker<Options: View>: View {
    public let voices: [FlowVoice]
    @Binding public var selected: String
    @Binding public var captions: Bool
    public let accent: Color
    private let title: String
    private let options: Options
    @Environment(\.colorScheme) private var scheme
    @Environment(\.dismiss) private var dismiss
    @StateObject private var preview = VoicePreviewPlayer()

    public init(voices: [FlowVoice], selected: Binding<String>, captions: Binding<Bool>, accent: Color,
                title: String = "Choose a voice", @ViewBuilder options: () -> Options) {
        self.voices = voices
        self._selected = selected
        self._captions = captions
        self.accent = accent
        self.title = title
        self.options = options()
    }

    public init(voices: [FlowVoice], selected: Binding<String>, captions: Binding<Bool>, accent: Color) where Options == EmptyView {
        self.init(voices: voices, selected: selected, captions: captions, accent: accent) { EmptyView() }
    }

    private var rowColor: Color {
        scheme == .dark ? Color(red: 0.09, green: 0.11, blue: 0.17) : .white
    }

    public var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(voices) { voice in
                        HStack(spacing: 12) {
                            Button {
                                preview.stop()
                                selected = voice.id
                            } label: {
                                HStack(spacing: 12) {
                                    VStack(alignment: .leading, spacing: 4) {
                                        Text(voice.name)
                                            .font(.body.weight(.medium))
                                            .foregroundStyle(.primary)
                                        Text(voice.accent)
                                            .font(.subheadline)
                                            .foregroundStyle(scheme == .dark ? Color(red: 0.66, green: 0.70, blue: 0.78) : Color(hex: 0x56657B))
                                    }
                                    Spacer(minLength: 8)
                                    if selected == voice.id {
                                        Image(systemName: "checkmark")
                                            .fontWeight(.semibold)
                                            .foregroundStyle(accent)
                                            .accessibilityLabel("Selected")
                                    }
                                }
                                .contentShape(Rectangle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityIdentifier("voice-\(voice.id)")
                            .accessibilityAddTraits(selected == voice.id ? .isSelected : [])

                            Button {
                                preview.toggle(voice.id)
                            } label: {
                                Image(systemName: preview.playingID == voice.id ? "stop.fill" : "play.fill")
                                    .font(.system(size: 14, weight: .semibold))
                                    .foregroundStyle(accent)
                                    .frame(width: 42, height: 42)
                                    .background(accent.opacity(0.12), in: Circle())
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(preview.playingID == voice.id ? "Stop \(voice.name) preview" : "Listen to \(voice.name)")
                            .accessibilityIdentifier("preview-\(voice.id)")
                        }
                        .padding(.vertical, 3)
                        .listRowBackground(rowColor)
                    }
                } header: {
                    Text("Voice")
                } footer: {
                    Text("Tap play to hear a short sample. Your voice choice applies to your next conversation.")
                }

                options.listRowBackground(rowColor)

                Section {
                    Toggle("Show live captions", isOn: $captions)
                        .tint(accent)
                        .accessibilityIdentifier("captions-toggle")
                        .listRowBackground(rowColor)
                } footer: {
                    Text("Captions show conversation text on this device while you talk. They disappear when the conversation ends.")
                }
            }
            .scrollContentBackground(.hidden)
            .background(scheme == .dark ? Color(red: 0.051, green: 0.063, blue: 0.09) : Color(hex: 0xF6F8FC))
            .navigationTitle(title)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("Done") {
                        preview.stop()
                        dismiss()
                    }
                    .foregroundStyle(accent)
                }
            }
            .alert("Preview unavailable", isPresented: $preview.showError) {
                Button("OK", role: .cancel) {}
            } message: {
                Text("This voice sample couldn’t be played.")
            }
            .onDisappear { preview.stop() }
        }
    }
}

@MainActor
private final class VoicePreviewPlayer: NSObject, ObservableObject, AVAudioPlayerDelegate {
    @Published var playingID: String?
    @Published var showError = false
    private var player: AVAudioPlayer?

    func toggle(_ id: String) {
        if playingID == id {
            stop()
            return
        }
        stop()
        guard let url = Bundle.main.url(forResource: id, withExtension: "wav") else {
            showError = true
            return
        }
        do {
            let player = try AVAudioPlayer(contentsOf: url)
            player.delegate = self
            guard player.play() else {
                showError = true
                return
            }
            self.player = player
            playingID = id
        } catch {
            showError = true
        }
    }

    func stop() {
        player?.stop()
        player?.delegate = nil
        player = nil
        playingID = nil
    }

    nonisolated func audioPlayerDidFinishPlaying(_ player: AVAudioPlayer, successfully flag: Bool) {
        Task { @MainActor [weak self] in
            guard let self, self.player === player else { return }
            self.stop()
            if !flag { self.showError = true }
        }
    }

    nonisolated func audioPlayerDecodeErrorDidOccur(_ player: AVAudioPlayer, error: Error?) {
        Task { @MainActor [weak self] in
            guard let self, self.player === player else { return }
            self.stop()
            self.showError = true
        }
    }
}
