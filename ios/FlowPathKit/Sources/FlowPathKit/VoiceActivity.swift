import Foundation

/// WebRTC's instantaneous audioLevel can be missing or cover a longer interval
/// than our poll. Use the energy of the newly sampled audio when available.
struct VoiceMeter {
    private var previous: (energy: Double, duration: Double)?

    mutating func level(energy: Double?, duration: Double?, fallback: Float) -> Float {
        guard let energy, let duration, energy.isFinite, duration.isFinite else {
            previous = nil
            return fallback
        }
        defer { previous = (energy, duration) }
        guard let previous, duration >= previous.duration, energy >= previous.energy else { return fallback }
        guard duration > previous.duration else { return 0 }
        return Float(min(1, sqrt((energy - previous.energy) / (duration - previous.duration))))
    }
}

/// Per-call observations only. Microphone audio always goes directly to WebRTC.
struct VoiceActivity {
    struct State: Equatable {
        var inputActive = false
        var outputActive = false
    }

    private var lastInput = -Double.infinity
    private var lastOutput = -Double.infinity
    private var candidate = -Double.infinity

    mutating func sample(input: Float, output: Float, now: TimeInterval) -> State {
        if output > 0.008 { lastOutput = now }
        let playing = now - lastOutput < 0.15
        // During playback, reject isolated clicks and low-level speaker bleed.
        // Two nearby speech samples confirm overlap without waiting for a pause.
        if input > max(0.02, output * 0.08) {
            if !playing || now - candidate < 0.15 || now - lastInput < 0.4 {
                lastInput = now
            }
            candidate = now
        }

        // Report interruptions to the server without changing speaker volume.
        return State(inputActive: now - lastInput < 0.4, outputActive: now - lastOutput < 1.2)
    }
}

/// A slow acknowledgment must not swallow a whole "stop" between two
/// identical idle states. Keep the speech onset and the latest state only.
struct VoiceActivityUpdates {
    private var latest = VoiceActivity.State()
    private(set) var next: VoiceActivity.State?
    private var onset: VoiceActivity.State?

    mutating func observe(_ state: VoiceActivity.State) -> Bool {
        guard state != latest else { return false }
        if next == nil { next = state }
        else if next?.inputActive == false && state.inputActive && onset == nil { onset = state }
        latest = state
        return true
    }

    mutating func acknowledge() {
        next = onset ?? (latest != next ? latest : nil)
        onset = nil
    }
}
