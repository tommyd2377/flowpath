import AVFoundation
import Foundation
import UIKit
import WebRTC

/// Owns a single audio-only WebRTC connection. The caller owns signaling and
/// the server session, and must close that session when this object stops.
@MainActor
public final class VoiceMedia {
    public var onFailure: ((String) -> Void)?
    public var onLevels: ((_ input: Float, _ output: Float) -> Void)?

    private let factory: RTCPeerConnectionFactory
    private var peer: RTCPeerConnection?
    private var delegate: MediaPeerDelegate?
    private var inputTrack: RTCAudioTrack?
    private var observers: [NSObjectProtocol] = []
    private var levelTask: Task<Void, Never>?
    private var disconnectTask: Task<Void, Never>?
    private var cancelPending: (() -> Void)?
    private var generation = UUID()
    private var playbackMuted = false
    private var connected = false
    private var audioActive = false
    private var previousConfiguration: RTCAudioSessionConfiguration?

    static func conversationConfiguration() -> RTCAudioSessionConfiguration {
        let config = RTCAudioSessionConfiguration()
        config.category = AVAudioSession.Category.playAndRecord.rawValue
        config.mode = AVAudioSession.Mode.voiceChat.rawValue
        config.categoryOptions = [.defaultToSpeaker, .allowBluetoothHFP]
        return config
    }

    public init() {
        RTCInitializeSSL()
        factory = RTCPeerConnectionFactory()
    }

    /// Requests microphone access only after an explicit conversation start.
    /// Returns a complete local SDP, including gathered ICE candidates.
    public func makeOffer() async throws -> String {
        stop()
        let token = generation
        do {
            let granted: Bool = try await operation(timeout: 30, token: token) { complete in
                AVAudioApplication.requestRecordPermission { granted in
                    complete(.success(granted))
                }
            }
            guard granted else { throw MediaError.message("Microphone access is needed to start a conversation.") }
            try ensureCurrent(token)

            let audio = RTCAudioSession.sharedInstance()
            audio.lockForConfiguration()
            do {
                // WebRTC reapplies its own configuration when playout starts.
                // Keep that configuration consistent with the active iOS session.
                let config = Self.conversationConfiguration()
                try audio.setCategory(AVAudioSession.Category(rawValue: config.category), with: config.categoryOptions)
                try audio.setMode(AVAudioSession.Mode(rawValue: config.mode))
                try audio.setActive(true)
                audioActive = true
                previousConfiguration = RTCAudioSessionConfiguration.webRTC()
                RTCAudioSessionConfiguration.setWebRTC(config)
                audio.unlockForConfiguration()
            } catch {
                audio.unlockForConfiguration()
                throw MediaError.message("Unable to prepare the microphone and speaker.")
            }

            let configuration = RTCConfiguration()
            configuration.sdpSemantics = .unifiedPlan
            let constraints = RTCMediaConstraints(mandatoryConstraints: nil, optionalConstraints: nil)
            let bridge = MediaPeerDelegate { [weak self] peer, event in
                Task { @MainActor [weak self] in self?.handle(peer, event: event, token: token) }
            }
            guard let connection = factory.peerConnection(with: configuration, constraints: constraints, delegate: bridge) else {
                throw MediaError.message("Unable to create the audio connection.")
            }
            delegate = bridge
            peer = connection
            let source = factory.audioSource(with: RTCMediaConstraints(
                mandatoryConstraints: nil,
                optionalConstraints: ["echoCancellation": "true", "noiseSuppression": "true", "autoGainControl": "true"]
            ))
            let track = factory.audioTrack(with: source, trackId: "flowpath-microphone")
            inputTrack = track
            guard connection.add(track, streamIds: ["flowpath-audio"]) != nil else {
                throw MediaError.message("Unable to connect the microphone.")
            }
            observeAudioChanges(token: token)
            let offer: RTCSessionDescription = try await operation(timeout: 10, token: token) { complete in
                connection.offer(for: RTCMediaConstraints(mandatoryConstraints: ["OfferToReceiveAudio": "true"],
                                                          optionalConstraints: nil)) { description, error in
                    if let error { complete(.failure(error)) }
                    else if let description { complete(.success(description)) }
                    else { complete(.failure(MediaError.message("Unable to create the audio offer."))) }
                }
            }
            let _: Void = try await operation(timeout: 10, token: token) { complete in
                connection.setLocalDescription(offer) { error in
                    complete(error.map(Result.failure) ?? .success(()))
                }
            }
            let deadline = ContinuousClock.now.advanced(by: .seconds(10))
            while connection.iceGatheringState != .complete {
                try ensureCurrent(token)
                guard ContinuousClock.now < deadline else { throw MediaError.message("The audio connection took too long.") }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            try ensureCurrent(token)
            guard let description = connection.localDescription, !description.sdp.isEmpty else {
                throw MediaError.message("The audio offer was incomplete.")
            }
            return description.sdp
        } catch {
            if generation == token { stop() }
            throw error
        }
    }

    /// Applies the server answer and waits for an established media connection.
    public func accept(answer: String) async throws {
        let token = generation
        guard let connection = peer, !answer.isEmpty else { throw MediaError.message("The audio connection is unavailable.") }
        do {
            let _: Void = try await operation(timeout: 10, token: token) { complete in
                connection.setRemoteDescription(RTCSessionDescription(type: .answer, sdp: answer)) { error in
                    complete(error.map(Result.failure) ?? .success(()))
                }
            }
            let deadline = ContinuousClock.now.advanced(by: .seconds(15))
            while (connection.iceConnectionState != .connected && connection.iceConnectionState != .completed)
                || !connection.receivers.contains(where: { $0.track is RTCAudioTrack }) {
                try ensureCurrent(token)
                if connection.iceConnectionState == .failed || connection.iceConnectionState == .closed {
                    throw MediaError.message("The audio connection failed.")
                }
                guard ContinuousClock.now < deadline else { throw MediaError.message("The audio connection took too long.") }
                try await Task.sleep(nanoseconds: 100_000_000)
            }
            try ensureCurrent(token)
            connected = true
            applyPlayback()
            startLevels(token: token)
        } catch {
            if generation == token { stop() }
            throw error
        }
    }

    public func mutePlayback(_ muted: Bool) {
        playbackMuted = muted
        applyPlayback()
    }

    public func stop() {
        generation = UUID()
        connected = false
        cancelPending?()
        cancelPending = nil
        levelTask?.cancel()
        levelTask = nil
        disconnectTask?.cancel()
        disconnectTask = nil
        observers.forEach(NotificationCenter.default.removeObserver)
        observers.removeAll()
        inputTrack?.isEnabled = false
        inputTrack = nil
        peer?.close()
        peer = nil
        delegate = nil
        if audioActive {
            let audio = RTCAudioSession.sharedInstance()
            audio.lockForConfiguration()
            try? audio.setActive(false)
            if let previousConfiguration {
                RTCAudioSessionConfiguration.setWebRTC(previousConfiguration)
                self.previousConfiguration = nil
            }
            audio.unlockForConfiguration()
            audioActive = false
        }
        onLevels?(0, 0)
    }

    private func ensureCurrent(_ token: UUID) throws {
        try Task.checkCancellation()
        guard generation == token else { throw MediaError.message("Voice connection cancelled.") }
    }

    private func applyPlayback() {
        // Explicit mute only. iOS controls the playback level.
        for receiver in peer?.receivers ?? [] {
            guard let track = receiver.track as? RTCAudioTrack else { continue }
            track.isEnabled = !playbackMuted
        }
    }

    private func fail(_ message: String, token: UUID) {
        guard generation == token else { return }
        stop()
        onFailure?(message)
    }

    private func handle(_ connection: RTCPeerConnection, event: MediaPeerDelegate.Event, token: UUID) {
        guard generation == token, peer === connection else { return }
        switch event {
        case .track:
            applyPlayback()
        case .ice(let state):
            if state == .connected || state == .completed {
                disconnectTask?.cancel()
                disconnectTask = nil
            } else if connected && state == .failed {
                fail("The audio connection was lost.", token: token)
            } else if connected && state == .disconnected && disconnectTask == nil {
                disconnectTask = Task { [weak self] in
                    try? await Task.sleep(nanoseconds: 3_000_000_000)
                    guard !Task.isCancelled, let self, self.generation == token else { return }
                    self.disconnectTask = nil
                    guard self.peer?.iceConnectionState == .disconnected else { return }
                    self.fail("The audio connection was interrupted.", token: token)
                }
            }
        }
    }

    private func observeAudioChanges(token: UUID) {
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: .main) { [weak self] notification in
            guard let raw = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
                  raw == AVAudioSession.InterruptionType.began.rawValue else { return }
            Task { @MainActor [weak self] in self?.fail("The conversation ended because audio was interrupted.", token: token) }
        })
        observers.append(center.addObserver(forName: AVAudioSession.routeChangeNotification, object: nil, queue: .main) { [weak self] notification in
            guard let raw = notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt,
                  raw == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue else { return }
            Task { @MainActor [weak self] in self?.fail("The conversation ended because the audio device changed.", token: token) }
        })
        observers.append(center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
            Task { @MainActor [weak self] in self?.fail("The conversation ended when the app went to the background.", token: token) }
        })
    }

    private func startLevels(token: UUID) {
        levelTask?.cancel()
        levelTask = Task { [weak self] in
            var meters: [String: VoiceMeter] = [:]
            while !Task.isCancelled, let self, self.generation == token, let peer = self.peer {
                let report = await peer.statistics()
                guard self.generation == token, !Task.isCancelled else { return }
                var input: Float = 0, output: Float = 0
                for (id, statistic) in report.statistics {
                    guard statistic.type == "media-source" || statistic.type == "inbound-rtp" else { continue }
                    let values = statistic.values
                    let level = meters[id, default: VoiceMeter()].level(
                        energy: (values["totalAudioEnergy"] as? NSNumber)?.doubleValue,
                        duration: (values["totalSamplesDuration"] as? NSNumber)?.doubleValue,
                        fallback: (values["audioLevel"] as? NSNumber)?.floatValue ?? 0
                    )
                    if statistic.type == "media-source" { input = max(input, level) }
                    else { output = max(output, level) }
                }
                self.onLevels?(input, self.playbackMuted ? 0 : output)
                try? await Task.sleep(nanoseconds: 50_000_000)
            }
        }
    }

    /// Bounded callback bridge. All completion paths run on the main actor and
    /// stop() resumes any outstanding operation immediately.
    private func operation<T>(timeout: UInt64, token: UUID,
                              start: (@escaping (Result<T, Error>) -> Void) -> Void) async throws -> T {
        try ensureCurrent(token)
        return try await withCheckedThrowingContinuation { continuation in
            var finished = false
            var timeoutTask: Task<Void, Never>?
            let finish: (Result<T, Error>) -> Void = { [weak self] result in
                guard !finished else { return }
                finished = true
                timeoutTask?.cancel()
                self?.cancelPending = nil
                continuation.resume(with: result)
            }
            cancelPending = { finish(.failure(MediaError.message("Voice connection cancelled."))) }
            timeoutTask = Task {
                try? await Task.sleep(nanoseconds: timeout * 1_000_000_000)
                guard !Task.isCancelled else { return }
                finish(.failure(MediaError.message("The audio connection took too long.")))
            }
            start { result in
                Task { @MainActor in finish(result) }
            }
        }
    }
}

private enum MediaError: LocalizedError {
    case message(String)
    var errorDescription: String? {
        switch self { case .message(let message): return message }
    }
}

private final class MediaPeerDelegate: NSObject, RTCPeerConnectionDelegate {
    enum Event { case track; case ice(RTCIceConnectionState) }
    private let notify: (RTCPeerConnection, Event) -> Void
    init(notify: @escaping (RTCPeerConnection, Event) -> Void) { self.notify = notify }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange stateChanged: RTCSignalingState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd stream: RTCMediaStream) { notify(peerConnection, .track) }
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove stream: RTCMediaStream) {}
    func peerConnectionShouldNegotiate(_ peerConnection: RTCPeerConnection) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceConnectionState) { notify(peerConnection, .ice(newState)) }
    func peerConnection(_ peerConnection: RTCPeerConnection, didChange newState: RTCIceGatheringState) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didGenerate candidate: RTCIceCandidate) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didRemove candidates: [RTCIceCandidate]) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didOpen dataChannel: RTCDataChannel) {}
    func peerConnection(_ peerConnection: RTCPeerConnection, didAdd rtpReceiver: RTCRtpReceiver, streams: [RTCMediaStream]) { notify(peerConnection, .track) }
}
