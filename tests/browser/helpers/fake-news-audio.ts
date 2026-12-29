import type { Page } from '@playwright/test';

export async function fakeAudio(page: Page, microphone: 'allowed' | 'denied' | 'pending' = 'allowed') {
  await page.addInitScript(({ microphone }) => {
    const tracker = {
      microphoneCalls: 0,
      microphoneEnabled: true,
      captureEnabled: true,
      stoppedOutgoingTracks: 0,
      stoppedTracks: 0,
      closedPeers: 0,
      closedContexts: 0,
      playedAudio: 0,
      createdAudio: 0,
      pausedAudio: 0,
      audioMuted: false,
      createdPeers: 0,
      sentEvents: [] as string[],
      eventConnections: 0,
      eventAborts: 0,
      releaseMicrophone: () => {},
      emit: (event: object) => { void event; },
      emitServer: (event: object) => { void event; },
      closeServer: () => {},
    };
    Object.assign(window, { voiceTest: tracker });
    // A real ReadableStream exercises the fetch/SSE parser without provider calls.
    const nativeFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname !== '/api/session/events') return nativeFetch(input, init);
      tracker.eventConnections++;
      const encoder = new TextEncoder();
      let open = true;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          tracker.emitServer = (event: object) => {
            if (open) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
          };
          tracker.closeServer = () => {
            if (open) { open = false; controller.close(); }
          };
          const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
          const abort = () => {
            tracker.eventAborts++;
            if (open) { open = false; controller.error(new DOMException('Aborted', 'AbortError')); }
          };
          if (signal?.aborted) abort();
          else signal?.addEventListener('abort', abort, { once: true });
        },
        cancel() { open = false; },
      });
      return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
    };
    const track = { stop: () => { tracker.stoppedTracks++; }, onended: null,
      get enabled() { return tracker.captureEnabled; },
      set enabled(value: boolean) { tracker.captureEnabled = value; tracker.microphoneEnabled = value; },
      clone: () => ({
        get enabled() { return tracker.microphoneEnabled; },
        set enabled(value: boolean) { tracker.microphoneEnabled = value; },
        stop: () => { tracker.stoppedOutgoingTracks++; },
      }),
    };
    const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
    Object.defineProperty(navigator, 'mediaDevices', {
      value: {
        getUserMedia: async () => {
          tracker.microphoneCalls++;
          if (microphone === 'denied') throw new DOMException('Denied', 'NotAllowedError');
          if (microphone === 'pending') await new Promise<void>((resolve) => { tracker.releaseMicrophone = resolve; });
          return stream;
        },
      },
      configurable: true,
    });
    class AudioNode {
      connect(node: unknown) { return node; }
    }
    let inputActive = false, outputActive = false, playingId = '';
    tracker.emit = (value: object) => {
      if (!value || typeof value !== 'object') return;
      const event = value as { type: string; response_id?: string };
      if (event.type === 'media.input.active') inputActive = true;
      if (event.type === 'media.input.quiet') inputActive = false;
      if (event.type === 'media.output.active') { outputActive = true; playingId = event.response_id ?? ''; }
      if (['media.output.quiet', 'media.output.clear'].includes(event.type) && (!event.response_id || event.response_id === playingId)) outputActive = false;
    };
    let analyserIndex = 0;
    class FakeAudioContext {
      state = 'running';
      destination = {};
      resume() { return Promise.resolve(); }
      close() { this.state = 'closed'; tracker.closedContexts++; return Promise.resolve(); }
      createMediaStreamSource() { return new AudioNode(); }
      createGain() { return Object.assign(new AudioNode(), { gain: { value: 1 } }); }
      createAnalyser() {
        const output = analyserIndex++ % 2 === 1;
        return Object.assign(new AudioNode(), {
          fftSize: 2048,
          getByteTimeDomainData: (array: Uint8Array) => array.fill((output ? outputActive : inputActive) ? 144 : 128),
          getFloatTimeDomainData: (array: Float32Array) => {
            for (let i = 0; i < array.length; i++) array[i] = Math.sin(i / 16) * 0.075;
          },
        });
      }
    }
    class FakeAudio {
      constructor() { tracker.createdAudio++; }
      autoplay = false;
      srcObject: unknown = null;
      get muted() { return tracker.audioMuted; }
      set muted(value: boolean) { tracker.audioMuted = value; }
      setAttribute() {}
      play() { tracker.playedAudio++; return Promise.resolve(); }
      pause() { tracker.pausedAudio++; }
    }
    class FakePeer {
      constructor() { tracker.createdPeers++; }
      iceGatheringState = 'complete';
      connectionState = 'new';
      onconnectionstatechange: (() => void) | null = null;
      ontrack: ((event: unknown) => void) | null = null;
      channel = {
        onopen: null as (() => void) | null,
        onmessage: null as ((event: { data: string }) => void) | null,
        onclose: null as (() => void) | null,
        close: () => { this.channel.onclose?.(); },
        send: (value: string) => { tracker.sentEvents.push(value); },
      };
      addTrack(outgoing: { enabled: boolean }) {
        Object.defineProperty(tracker, 'outgoingEnabled', { get: () => outgoing.enabled, configurable: true });
      }
      createDataChannel() { throw new Error('Live provider commands must stay server-side'); }
      createOffer() { return Promise.resolve({ type: 'offer', sdp: 'v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n' }); }
      setLocalDescription() { return Promise.resolve(); }
      setRemoteDescription() {
        this.connectionState = 'connected';
        this.onconnectionstatechange?.();
        this.ontrack?.({ streams: [stream], track });
        this.channel.onopen?.();
        return Promise.resolve();
      }
      close() { this.connectionState = 'closed'; tracker.closedPeers++; this.onconnectionstatechange?.(); }
    }
    Object.assign(window, { AudioContext: FakeAudioContext, Audio: FakeAudio, RTCPeerConnection: FakePeer });
  }, { microphone });
}
