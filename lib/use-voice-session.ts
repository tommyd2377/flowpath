'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoicePhase } from '@/components/Waveform';
import { IDLE_SECONDS, SESSION_SECONDS } from './session-config';
import { getInstallationId, loadSelectedHeadline } from './news-storage';
import { emptyDisplay, ExplorationDisplaySchema, type ExplorationAction, type ExplorationDisplay } from './visual-contracts';
import { toStoryHeadline } from './story-contracts';
import { readExplorationResponse } from './exploration-stream';
import { ScreenRequestSchema } from './screen-contracts';
import { handleScreenRequest, observeScreen } from './screen-client';
import { createPublicSessionTransport, type SessionTransport } from './session-transport';
import { createStartupAudioGuard, monitorLiveAudio, waitForIce } from './gpt-live/browser';
import { createLiveIdleTimer, liveIdleMessage } from './gpt-live/idle';
import { DEFAULT_VOICE, type NewsVoice } from './gpt-live/voices';
import type { LiveTranscript } from './gpt-live/protocol';
import type { BriefingGuidance } from './briefing-guidance';
import { BriefingProfileSchema, type BriefingProfile } from './briefing-profile';
import type { VoiceContinuation } from './voice-continuation';
import { appendConversation, continuationHeader, conversationContinuation } from './news-conversation';
import { NewsIssueLog } from './news-issues';

type ResearchStatus = { busy: boolean; message: string; revision: number; catalogPending?: boolean };

type LiveSession = {
  id: string;
  controller: AbortController;
  transport: SessionTransport;
  context?: AudioContext;
  stream?: MediaStream;
  peer?: RTCPeerConnection;
  stopMonitor?: () => void;
  audio?: HTMLAudioElement;
  startupAudio?: ReturnType<typeof createStartupAudioGuard>;
  screenObserver?: ReturnType<typeof observeScreen>;
  captionUpdate?: Promise<void>;
  setupTimer?: ReturnType<typeof setTimeout>;
  sessionTimer?: ReturnType<typeof setTimeout>;
  warningTimer?: ReturnType<typeof setTimeout>;
  deadline?: number;
  maximumDeadline?: number;
  canExtend?: boolean;
  extending?: boolean;
  interview?: boolean;
  resuming?: boolean;
  interviewRequested?: boolean;
  continuation?: VoiceContinuation;
  focusedStoryId?: string;
  disconnectTimer?: ReturnType<typeof setTimeout>;
  idle?: ReturnType<typeof createLiveIdleTimer>;
  requested: boolean;
  speaking: boolean;
  suppressWalkthroughAudio?: boolean;
  userSpeaking: boolean;
  responseId?: string;
  playingId?: string;
  sdpReady: boolean;
  channelReady: boolean;
  researchBusy: boolean;
  catalogPending?: boolean;
  researchRevision: number;
  acceptedStoryRevision?: number;
  selectionFloorRevision: number;
  bufferedResearch?: ResearchStatus;
  bufferedDisplay?: ExplorationDisplay;
  selectionPending: boolean;
  desiredHeadlineId?: string;
  openingHeadlineId?: string;
  selectedHeadlineId?: string;
  sendSelection?: () => void;
  briefingRequested?: boolean;
};

async function responseError(response: Response) {
  try {
    const body = await response.json();
    if (typeof body.error === 'string') return body.error;
    if (typeof body.error?.message === 'string') return body.error.message;
  } catch { /* A gateway may return a non-JSON response. */ }
  return 'The voice connection is unavailable. Please try again.';
}

export function useVoiceSession() {
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [message, setMessage] = useState('');
  const [inputAnalyser, setInputAnalyser] = useState<AnalyserNode | null>(null);
  const [outputAnalyser, setOutputAnalyser] = useState<AnalyserNode | null>(null);
  const [display, setDisplay] = useState<ExplorationDisplay | null>(null);
  const displayRef = useRef<ExplorationDisplay | null>(null);
  const [sessionActive, setSessionActive] = useState(false);
  const [researchBusy, setResearchBusy] = useState(false);
  const [readyForReply, setReadyForReply] = useState(false);
  const [captionLines, setCaptionLines] = useState<LiveTranscript[]>([]);
  const [captionError, setCaptionError] = useState(false);
  const captionsWanted = useRef(false);
  const [canContinue, setCanContinue] = useState(false);
  const [interviewDraft, setInterviewDraft] = useState<BriefingProfile | null>(null);
  const [timeNotice, setTimeNotice] = useState<'offer' | 'warning' | 'requesting' | 'added' | 'declined' | null>(null);
  const continuation = useRef<VoiceContinuation | undefined>(undefined);
  const continuationExpiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [issues] = useState(() => new NewsIssueLog());
  const discardContinuation = useCallback(() => {
    continuation.current = undefined; clearTimeout(continuationExpiry.current); setCanContinue(false);
  }, []);
  const clearInterviewDraft = useCallback(() => setInterviewDraft(null), []);
  const offline = useRef<AbortController | null>(null);
  const current = useRef<LiveSession | null>(null);
  const enableCaptions = useCallback((enabled: boolean) => {
    captionsWanted.current = enabled;
    setCaptionLines([]);
    setCaptionError(false);
    const session = current.current;
    if (!session?.sdpReady) return;
    session.captionUpdate = (session.captionUpdate ?? Promise.resolve()).then(async () => {
      if (current.current !== session || enabled !== captionsWanted.current) return;
      const response = await session.transport.fetch('/api/session/screen', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id },
        body: JSON.stringify({ type: 'captions', enabled }), signal: session.controller.signal,
      });
      if (!response.ok) throw new Error('Caption preference rejected');
    }).catch(() => {
      if (current.current === session && enabled && captionsWanted.current) setCaptionError(true);
    });
  }, []);
  const cleanup = useRef(Promise.resolve(true));
  const mounted = useRef(true);
  const revision = useRef(0);

  const showDisplay = useCallback((value: ExplorationDisplay) => {
    const answer = current.current?.continuation?.answer;
    if (answer && answer.storyId === value.headline?.id && !value.insight && !value.research) {
      value = { ...value, insight: answer.insight ?? null, research: answer.research ?? null };
    }
    const session = current.current;
    if (session?.continuation && value.headline && (value.insight || value.research)) {
      session.continuation = conversationContinuation(session.continuation.history, session.focusedStoryId, value);
      // Keep resume only for the initial handshake.
      delete session.continuation.resume;
    }
    displayRef.current = value;
    if (mounted.current) setDisplay(value);
  }, []);

  const dispose = useCallback((session: LiveSession) => {
    session.controller.abort();
    clearTimeout(session.setupTimer);
    clearTimeout(session.sessionTimer);
    clearTimeout(session.warningTimer);
    clearTimeout(session.disconnectTimer);
    session.idle?.close();
    session.stopMonitor?.();
    session.startupAudio?.setInputEnabled(false);
    if (session.audio) session.audio.muted = true;
    const releaseMedia = () => { session.startupAudio?.dispose(); session.peer?.close(); session.stream?.getTracks().forEach(track => track.stop());
      if (session.context?.state !== 'closed') void session.context?.close().catch(() => {});
    };
    if (session.audio) {
      session.audio.pause();
      session.audio.srcObject = null;
    }
    if (session.requested) {
      // keepalive lets the local server close the call when the page is leaving.
      return session.transport.fetch('/api/session', {
        method: 'DELETE',
        headers: { 'X-Voice-Session': session.id },
        keepalive: true,
        signal: AbortSignal.timeout(10_000),
      }).then((response) => response.ok).catch(() => false).finally(() => { releaseMedia(); session.transport.close(); });
    }
    releaseMedia(); session.transport.close();
    return Promise.resolve(true);
  }, []);

  const stop = useCallback((notice = '', remember = true) => {
    offline.current?.abort();
    offline.current = null;
    const session = current.current;
    current.current = null;
    const stoppedRevision = ++revision.current;
    if (session) {
      issues.end();
      if (remember && !session.interview && (session.sdpReady || session.resuming)) {
        continuation.current = conversationContinuation(session.continuation?.history ?? [], session.focusedStoryId, displayRef.current);
        clearTimeout(continuationExpiry.current);
        if (mounted.current) setCanContinue(true);
        continuationExpiry.current = setTimeout(discardContinuation, 300_000);
      }
      const disposed = dispose(session);
      // Canceling a restart before it reached the server must keep the prior hangup pending.
      if (session.requested) cleanup.current = disposed;
      void disposed.then((closed) => {
        if (!closed && mounted.current && !current.current && revision.current === stoppedRevision) {
          setPhase('error');
          setMessage('Your microphone is off, but disconnection could not be confirmed. Tap the wave to try again.');
        }
      });
    }
    if (mounted.current) {
      const display = displayRef.current;
      if (display?.walkthrough) showDisplay({ ...display, walkthrough: undefined });
      if (display?.storyResearch && display.storyResearch.phase !== 'failed') {
        showDisplay({ ...display, pendingPathId: null, storyResearch: { ...display.storyResearch, phase: 'failed', error: 'Research stopped when the conversation ended.' } });
      }
      setSessionActive(false);
      setTimeNotice(null);
      setCaptionLines([]);
      setCaptionError(false);
      setReadyForReply(false);
      setResearchBusy(false);
      setPhase('idle');
      setMessage(notice);
      setInputAnalyser(null);
      setOutputAnalyser(null);
    }
  }, [dispose, showDisplay, discardContinuation, issues]);

  const extend = useCallback(async () => {
    const session = current.current;
    if (!session?.canExtend || session.extending || !session.deadline || session.deadline - Date.now() > 30_000 || session.deadline <= Date.now()) return;
    session.extending = true; session.canExtend = false; setTimeNotice('requesting'); issues.record('extension requested');
    try {
      const response = await session.transport.fetch('/api/session/extend', { method: 'POST',
        headers: { 'X-Voice-Session': session.id, 'X-Voice-Installation': getInstallationId() }, signal: session.controller.signal });
      const result = await response.json();
      if (current.current !== session) return;
      if (!response.ok || result.extended !== true || !Number.isSafeInteger(result.remainingMs) || result.remainingMs <= 0 || result.remainingMs > 330_000) throw new Error();
      const deadline = Math.min(session.maximumDeadline!, Date.now() + result.remainingMs);
      if (deadline <= session.deadline) throw new Error();
      session.deadline = deadline;
      clearTimeout(session.sessionTimer); clearTimeout(session.warningTimer);
      session.sessionTimer = setTimeout(() => { if (current.current === session) stop('Voice reached its time limit.'); }, deadline - Date.now());
      session.warningTimer = setTimeout(() => { if (current.current === session) setTimeNotice('warning'); }, Math.max(0, deadline - Date.now() - 30_000));
      setTimeNotice('added'); issues.record('extension added');
    } catch {
      if (current.current === session) { setTimeNotice('declined'); issues.record('extension declined'); }
    } finally { session.extending = false; }
  }, [stop, issues]);

  const fail = useCallback((session: LiveSession, notice: string) => {
    if (current.current !== session) return;
    issues.record('voice error');
    stop();
    if (mounted.current) {
      setPhase('error');
      setMessage(notice);
    }
  }, [stop, issues]);

  const start = useCallback(async (headlineId?: string, briefHeadlines = false, voice: NewsVoice = DEFAULT_VOICE, briefing?: BriefingGuidance) => {
    if (current.current) {
      if (headlineId) {
        const session = current.current;
        if (session.desiredHeadlineId !== headlineId) {
          session.openingHeadlineId = undefined;
          const saved = loadSelectedHeadline();
          const chosen = displayRef.current?.stories?.find(story => story.id === headlineId);
          showDisplay({ ...emptyDisplay(), headline: chosen ? toStoryHeadline(chosen) : saved?.id === headlineId ? saved : null, view: 'exploration', stories: displayRef.current?.stories,
            storyPreview: chosen, storyResearch: { phase: 'gathering' } });
          session.desiredHeadlineId = headlineId;
          session.acceptedStoryRevision = undefined;
          session.selectionFloorRevision = Math.max(1, session.researchRevision + 1);
          session.bufferedResearch = undefined;
          session.bufferedDisplay = undefined;
          session.researchBusy = true;
          setResearchBusy(true);
          session.idle?.observeBusy(true);
          if (session.channelReady) {
            setMessage('Looking into this story…');
            setPhase(session.speaking ? 'speaking' : session.userSpeaking ? 'listening' : 'thinking');
          }
        }
        session.sendSelection?.();
      }
      return;
    }
    offline.current?.abort();
    offline.current = null;
    setResearchBusy(false);
    setReadyForReply(false);
    setTimeNotice(null);
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection || !window.AudioContext) {
      setPhase('error');
      setMessage('This browser cannot start a voice conversation. Try a current browser on localhost or HTTPS.');
      return;
    }
    const sessionId = crypto.randomUUID();
    const session: LiveSession = {
      id: sessionId,
      transport: createPublicSessionTransport({
        sessionId, installationId: getInstallationId(),
        onDisconnect: reason => {
          if (reason === 'session_limit' && current.current === session) {
            // The owning server closes this call; no DELETE can travel over
            // its now-closed socket, and this is a normal session boundary.
            session.requested = false;
            stop('This session has ended. Tap the wave to begin a fresh session.');
          } else fail(session, 'The hosted connection ended. Tap the wave to reconnect.');
        },
      }),
      controller: new AbortController(),
      requested: false,
      speaking: false,
      userSpeaking: false,
      sdpReady: false,
      channelReady: false,
      researchBusy: false,
      researchRevision: -1,
      selectionFloorRevision: 1,
      selectionPending: false,
      desiredHeadlineId: headlineId,
      openingHeadlineId: headlineId,
      interview: briefing?.mode === 'interview',
      continuation: briefing?.mode === 'interview' ? undefined : continuation.current ?? { history: [] },
      resuming: briefing?.mode !== 'interview' && continuation.current?.resume === true,
    };
    discardContinuation(); setInterviewDraft(null); issues.begin(Boolean(session.interview));
    current.current = session;
    setSessionActive(true);
    revision.current++;
    const alive = () => current.current === session;
    let heardAssistantTurn = false;
    const updateReplyCue = () => {
      if (!alive()) return;
      const micEnabled = session.startupAudio?.tracks.some(track => track.enabled) === true;
      setReadyForReply(heardAssistantTurn && micEnabled && session.sdpReady && session.channelReady &&
        session.peer?.connectionState === 'connected' && !session.speaking && !session.userSpeaking &&
        !session.researchBusy && !session.selectionPending && !session.catalogPending);
    };
    session.idle = createLiveIdleTimer({
      timeoutMs: IDLE_SECONDS * 1000,
      onIdle: () => { if (alive()) stop(liveIdleMessage(IDLE_SECONDS * 1000)); },
    });
    setPhase('connecting');
    setMessage('');

    const idle = () => {
      session.idle?.observeBusy(session.researchBusy || session.selectionPending || session.catalogPending === true);
      session.idle?.observeAudio({ inputActive: session.userSpeaking, outputActive: session.speaking });
      if (session.sdpReady && session.channelReady) session.idle?.start();
    };

    const restingPhase = () => {
      if (!alive()) return;
      updateReplyCue();
      if (!session.sdpReady || !session.channelReady) {
        setPhase('connecting');
        return;
      }
      setPhase(session.speaking ? 'speaking' : session.userSpeaking ? 'listening' : session.researchBusy ? 'thinking' : 'listening');
      idle();
    };

    const showResearch = (status: ResearchStatus) => {
      session.researchRevision = status.revision;
      session.researchBusy = status.busy;
      session.catalogPending = status.catalogPending === true;
      setResearchBusy(status.busy);
      setMessage(status.message);
      restingPhase();
      if (!status.busy && status.message) setPhase('error');
    };

    const acknowledgeStory = (selectedId: string, storyRevision: unknown, fromServer = false) => {
      if (!alive() || typeof storyRevision !== 'number'
        || !Number.isSafeInteger(storyRevision) || storyRevision < session.selectionFloorRevision
        || storyRevision < session.researchRevision) return;
      if (selectedId !== session.desiredHeadlineId) {
        // An outstanding click takes priority over a prior voice command.
        if (!fromServer || session.selectionPending || session.desiredHeadlineId !== session.selectedHeadlineId) return;
        session.desiredHeadlineId = selectedId;
        session.selectedHeadlineId = selectedId;
      }
      session.acceptedStoryRevision = storyRevision;
      session.researchRevision = storyRevision;
      const buffered = session.bufferedResearch;
      session.bufferedResearch = undefined;
      if (buffered?.revision === storyRevision) showResearch(buffered);
      const bufferedDisplay = session.bufferedDisplay;
      session.bufferedDisplay = undefined;
      if (bufferedDisplay?.revision === storyRevision) showDisplay(bufferedDisplay);
    };

    session.sendSelection = () => {
      if (!alive() || !session.sdpReady || !session.channelReady || session.selectionPending) return;
      if (session.interview) {
        if (!session.interviewRequested) {
          session.interviewRequested = true;
          void session.transport.fetch('/api/session/action', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id },
            body: JSON.stringify({ action: { type: 'start_interview' } }), signal: session.controller.signal })
            .then(async response => { if (!response.ok) throw new Error(await responseError(response)); })
            .catch(() => { if (alive()) fail(session, 'The interview could not start. You can set up manually.'); });
        }
        return;
      }
      if (!session.desiredHeadlineId && briefHeadlines && !session.resuming && !session.briefingRequested) {
        session.briefingRequested = true;
        session.startupAudio?.start();
        session.researchBusy = true;
        setResearchBusy(true);
        session.idle?.observeBusy(true);
        void session.transport.fetch('/api/session/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id },
          body: JSON.stringify({ action: { type: 'start_briefing' } }), signal: session.controller.signal,
        }).then(async (response) => {
          if (!response.ok) throw new Error(await responseError(response));
        }).catch((error) => {
          if (!alive() || session.desiredHeadlineId) return;
          session.startupAudio?.release('briefing_request_failed');
          session.researchBusy = false;
          setResearchBusy(false);
          setMessage(error instanceof Error ? error.message : 'The briefing could not start. You can still ask about the news.');
          restingPhase();
        });
      }
      if (!session.desiredHeadlineId || session.desiredHeadlineId === session.selectedHeadlineId) return;
      session.startupAudio?.release('story_selected');
      session.selectionPending = true;
      session.researchBusy = true;
      setResearchBusy(true);
      session.idle?.observeBusy(true);
      setMessage('Looking into this story…');
      restingPhase();
      void (async () => {
        while (alive() && session.desiredHeadlineId && session.desiredHeadlineId !== session.selectedHeadlineId) {
          const selectedId = session.desiredHeadlineId;
          const opening = session.openingHeadlineId === selectedId;
          session.openingHeadlineId = undefined;
          try {
            const response = await session.transport.fetch('/api/session/story', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id, 'X-Voice-Installation': getInstallationId() },
              body: JSON.stringify({ headlineId: selectedId, ...(opening ? { opening: true } : {}) }),
              signal: session.controller.signal,
            });
            if (!response.ok) throw new Error(await responseError(response));
            const selection = await response.json().catch(() => null);
            if (!alive()) return;
            session.selectedHeadlineId = selectedId;
            acknowledgeStory(selectedId, selection?.revision);
          } catch (error) {
            if (!alive()) return;
            // A newer click owns the UI even if the preceding request failed.
            if (session.desiredHeadlineId !== selectedId) continue;
            session.researchBusy = false;
            setResearchBusy(false);
            setMessage(error instanceof Error ? error.message : 'This story could not be opened. Choose it again to retry.');
            break;
          }
        }
        session.selectionPending = false;
        restingPhase();
      })();
    };

    const seenScreenRequests = new Set<string>();
    let screenQueue = Promise.resolve();
    const readEvents = async () => {
      try {
        const response = await session.transport.fetch('/api/session/events', {
          headers: { 'X-Voice-Session': session.id },
          cache: 'no-store', signal: session.controller.signal,
        });
        if (!response.ok || !response.body) throw new Error('The story connection was interrupted. Tap the wave to reconnect.');
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (alive()) {
          const chunk = await reader.read();
          if (chunk.done) break;
          buffer = (buffer + decoder.decode(chunk.value, { stream: true })).replace(/\r\n/g, '\n');
          if (buffer.length > 524_288) throw new Error('The story connection was interrupted. Tap the wave to reconnect.');
          let end: number;
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const frame = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const data = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
            if (!data) continue;
            let event: { type?: string; busy?: boolean; catalogPending?: boolean; error?: boolean; message?: string; revision?: number; headlineId?: string; storyId?: string | null; profile?: unknown; display?: unknown; fragment?: LiveTranscript };
            try { event = JSON.parse(data); } catch { continue; }
            if (!event || typeof event !== 'object' || !alive()) continue;
            if (event.type === 'briefing_draft' && session.interview) {
              const profile = BriefingProfileSchema.safeParse(event.profile);
              if (profile.success) { setInterviewDraft(profile.data); stop('', false); }
              continue;
            }
            if (event.type === 'narration' && !session.interview && typeof event.revision === 'number' && event.revision >= session.researchRevision) {
              session.focusedStoryId = event.storyId ?? undefined;
              const value = displayRef.current;
              if (value) showDisplay({ ...value, spotlightStoryId: event.storyId ?? null });
              continue;
            }
            if (event.type === 'caption') {
              const fragment = event.fragment;
              if (!session.interview && fragment && (fragment.role === 'user' || fragment.role === 'assistant') && typeof fragment.delta === 'string') {
                session.continuation = { ...session.continuation, history: appendConversation(session.continuation?.history ?? [], fragment.role, fragment.delta) };
              }
              if (captionsWanted.current && fragment && (fragment.role === 'user' || fragment.role === 'assistant')
                && typeof fragment.delta === 'string' && Number.isFinite(fragment.start_ms) && Number.isFinite(fragment.end_ms)) {
                setCaptionLines(lines => {
                  // Keep both speakers during overlap, even when a quiet interruption arrives late.
                  const prior = lines.find(line => line.role === fragment.role);
                  if (prior && fragment.end_ms < prior.end_ms) return lines;
                  const prefix = prior && fragment.start_ms - prior.end_ms < 1600 ? prior.delta : '';
                  const overlap = lines.filter(line => line.role !== fragment.role && line.end_ms > fragment.start_ms);
                  return [...overlap, { ...fragment, delta: (prefix + fragment.delta).slice(-400) }];
                });
              }
              continue;
            }
            if (event.type === 'ended') {
              const notice = typeof event.message === 'string' ? event.message : 'Conversation ended. Tap the wave when you’re ready.';
              if (event.error) fail(session, notice);
              else stop(notice);
              return;
            }
            if (typeof event.revision !== 'number' || !Number.isSafeInteger(event.revision) || event.revision < session.researchRevision) continue;
            if (event.type === 'screen_request') {
              const parsed = ScreenRequestSchema.safeParse(event);
              if (!parsed.success || seenScreenRequests.has(parsed.data.requestId) || seenScreenRequests.size >= 64) continue;
              seenScreenRequests.add(parsed.data.requestId);
              screenQueue = screenQueue.then(async () => {
                if (!alive()) return;
                const report = await handleScreenRequest(parsed.data, () => displayRef.current, session.controller.signal);
                if (!report || !alive()) return;
                issues.record(report.outcome === 'ok' || report.outcome === 'boundary' ? 'screen action' : 'screen interrupted');
                await session.transport.fetch('/api/session/screen', {
                  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id },
                  body: JSON.stringify(report), signal: session.controller.signal,
                });
              }).catch(() => { /* The server reports an unconfirmed action; keep audio connected. */ });
              continue;
            }
            if (event.type === 'story' && typeof event.headlineId === 'string') {
              acknowledgeStory(event.headlineId, event.revision, true);
              continue;
            }
            if (event.type === 'display') {
              const parsed = ExplorationDisplaySchema.safeParse(event.display);
              if (!parsed.success || parsed.data.revision !== event.revision) continue;
              if (session.desiredHeadlineId && event.revision !== session.acceptedStoryRevision) {
                if (event.revision >= session.selectionFloorRevision) session.bufferedDisplay = parsed.data;
                continue;
              }
              const saved = loadSelectedHeadline();
              const headline = parsed.data.headline ?? (saved?.id === session.desiredHeadlineId ? saved : null);
              showDisplay({ ...parsed.data, headline });
              continue;
            }
            if (event.type !== 'research' || typeof event.busy !== 'boolean') continue;
            const status = { busy: event.busy, catalogPending: event.catalogPending === true, message: typeof event.message === 'string' ? event.message : '', revision: event.revision };
            if (session.desiredHeadlineId && event.revision !== session.acceptedStoryRevision) {
              // The initial snapshot and a preceding story must not overwrite a
              // new click while its selection acknowledgement is still in flight.
              if (event.revision >= session.selectionFloorRevision
                && (!session.bufferedResearch || event.revision >= session.bufferedResearch.revision)) session.bufferedResearch = status;
              continue;
            }
            showResearch(status);
          }
        }
        if (alive()) throw new Error('The story connection was interrupted. Tap the wave to reconnect.');
      } catch (error) {
        if (alive()) fail(session, error instanceof Error ? error.message : 'The story connection was interrupted. Tap the wave to reconnect.');
      }
    };

    try {
      // Resume in the tap/keypress handler, before any network await, for autoplay rules.
      session.context = new AudioContext();
      await session.context.resume();
      if (!alive()) return;
      await cleanup.current;
      if (!alive()) return;
      session.setupTimer = setTimeout(() => fail(session, 'The connection took too long. Tap the wave to try again.'), 30_000);
      const readiness = await session.transport.fetch('/api/session', { signal: session.controller.signal, cache: 'no-store' });
      if (!readiness.ok) throw new Error(await responseError(readiness));
      const config = await readiness.json();
      const readyAt = Date.now();
      session.canExtend = config.canExtend === true && !session.interview;
      if (!config.ready) {
        throw new Error(config.reason === 'cleanup_failed'
          ? 'The previous connection could not be closed. Check the local server before trying again.'
          : config.reason === 'fixture'
            ? 'Fixture preview: voice is disabled. The automated tests simulate audio.'
            : 'Your voice connection isn’t set up yet. Add your test key locally, then try again.');
      }
      if (!alive()) return;

      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (!alive()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      session.stream = stream;
      session.startupAudio = createStartupAudioGuard({
        stream,
        onInputChange: updateReplyCue,
        // Let echo cancellation run without silencing early questions on iOS.
        enabled: false,
      });
      for (const track of stream.getAudioTracks()) {
        track.onended = () => fail(session, 'Microphone access ended. Tap the wave to reconnect.');
      }
      const input = session.context.createAnalyser();
      input.fftSize = 2048;
      session.context.createMediaStreamSource(stream).connect(input);
      setInputAnalyser(input);

      const peer = new RTCPeerConnection();
      session.peer = peer;
      session.audio = new Audio();
      session.audio.autoplay = true;
      session.audio.setAttribute('playsinline', '');
      peer.ontrack = (event) => {
        if (!alive() || !session.audio || !session.context) return;
        const remoteStream = event.streams[0] ?? new MediaStream([event.track]);
        session.audio.srcObject = remoteStream;
        const output = session.context.createAnalyser();
        output.fftSize = 2048;
        const silent = session.context.createGain();
        silent.gain.value = 0;
        session.context.createMediaStreamSource(remoteStream).connect(output);
        output.connect(silent).connect(session.context.destination);
        setOutputAnalyser(output);
        session.stopMonitor = monitorLiveAudio(input, output, state => {
          if (!alive()) return;
          if (state.outputActive) heardAssistantTurn = true;
          const inputActive = state.inputActive && Boolean(session.startupAudio?.tracks.some(track => track.enabled));
          if (inputActive && !session.userSpeaking) void session.screenObserver?.flush().catch(() => {});
          if (inputActive && displayRef.current?.walkthrough && session.audio) {
            session.suppressWalkthroughAudio = true; session.audio.muted = true;
          }
          // Keep stale guide audio muted until its actual media is quiet, rather
          // than treating a server instruction acknowledgment as playback end.
          if (session.suppressWalkthroughAudio && !state.outputActive && !inputActive && session.audio) {
            session.suppressWalkthroughAudio = false; session.audio.muted = false;
          }
          session.speaking = state.outputActive; session.userSpeaking = inputActive;
          restingPhase(); idle();
          if (session.sdpReady) void session.transport.fetch('/api/session/screen', {
            method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id },
            body: JSON.stringify({ type: 'audio', inputActive, outputActive: state.outputActive }), signal: session.controller.signal,
          }).catch(() => {});
        });
        void session.audio.play().catch(() => fail(session, 'Audio playback was blocked. Tap the wave to try again.'));
      };
      peer.onconnectionstatechange = () => {
        if (!alive()) return;
        if (peer.connectionState === 'failed' || peer.connectionState === 'closed') {
          fail(session, 'The conversation disconnected. Tap the wave to reconnect.');
        } else if (peer.connectionState === 'disconnected') {
          updateReplyCue();
          clearTimeout(session.disconnectTimer);
          session.disconnectTimer = setTimeout(() => fail(session, 'The connection was lost. Tap the wave to reconnect.'), 5_000);
        } else if (peer.connectionState === 'connected') {
          clearTimeout(session.disconnectTimer);
          session.channelReady = true; clearTimeout(session.setupTimer); restingPhase(); session.sendSelection?.();
        }
      };
      session.startupAudio.tracks.forEach((track) => peer.addTrack(track, stream));
      const offer = await peer.createOffer();
      if (!alive()) return;
      await peer.setLocalDescription(offer);
      await waitForIce(peer, session.controller.signal);
      if (!alive()) return;
      session.requested = true;
      const initialCaptions = captionsWanted.current;
      const response = await session.transport.fetch('/api/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp', 'X-Voice-Session': session.id, 'X-Voice-Installation': getInstallationId(),
          'X-News-Voice': voice, 'X-News-Captions': String(initialCaptions), 'X-News-Mode': 'single_card', 'X-News-Story-Limit': '30',
          ...(briefing ? { 'X-News-Briefing': JSON.stringify(briefing) } : {}),
          ...(session.continuation ? { 'X-News-Continuation': continuationHeader(session.continuation) } : {}) },
        body: peer.localDescription?.sdp ?? offer.sdp,
        signal: session.controller.signal,
      });
      if (!response.ok) {
        // An explicit client-error rejection never opened this call. Preserve the
        // original failure instead of issuing a DELETE that can hide it.
        if (response.status >= 400 && response.status < 500) session.requested = false;
        throw new Error(await responseError(response));
      }
      const sdp = await response.text();
      if (!alive()) return;
      session.sdpReady = true;
      session.canExtend ||= response.headers.get('X-Voice-Can-Extend') === 'true' && !session.interview;
      issues.record('connected');
      if (captionsWanted.current !== initialCaptions) enableCaptions(captionsWanted.current);
      session.screenObserver = observeScreen(() => displayRef.current, (screen, sequence) => session.transport.fetch('/api/session/screen', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id },
        body: JSON.stringify({ type: 'observation', screen, sequence }), signal: session.controller.signal,
      }), session.controller.signal);
      void readEvents();
      await peer.setRemoteDescription({ type: 'answer', sdp });
      if (!alive()) return;
      session.sendSelection?.();
      const lifetime = Math.max(0, Math.min(SESSION_SECONDS * 1000, typeof config.remainingMs === 'number' && config.remainingMs > 0
        ? config.remainingMs - (Date.now() - readyAt) : SESSION_SECONDS * 1000));
      session.deadline = Date.now() + lifetime;
      session.maximumDeadline = session.deadline + SESSION_SECONDS * 1000;
      session.warningTimer = setTimeout(() => {
        if (alive()) { setTimeNotice(session.canExtend ? 'offer' : 'warning'); issues.record('time warning'); }
      }, Math.max(0, lifetime - 30_000));
      session.sessionTimer = setTimeout(() => {
        if (alive()) stop('A little breather. Tap the wave to start a fresh conversation.');
      }, lifetime);
    } catch (error) {
      if (!alive()) return;
      const name = error instanceof DOMException ? error.name : '';
      const notice = name === 'NotAllowedError'
        ? 'Microphone access is off. Allow it in your browser, then tap the wave.'
        : name === 'NotFoundError'
          ? 'No microphone was found. Connect one, then tap the wave.'
          : name === 'NotReadableError'
            ? 'Your microphone is unavailable. Check whether another app is using it.'
            : error instanceof Error && error.name !== 'TypeError'
              ? error.message
              : 'Couldn’t reach the voice service. Check your connection and try again.';
      fail(session, notice);
    }
  }, [fail, stop, showDisplay, enableCaptions, discardContinuation, issues]);

  const finishInterview = useCallback(async () => {
    const session = current.current;
    if (!session?.interview || !session.sdpReady || !session.channelReady) return;
    try {
      const response = await session.transport.fetch('/api/session/action', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id },
        body: JSON.stringify({ action: { type: 'finish_interview' } }), signal: session.controller.signal });
      if (!response.ok) throw new Error(await responseError(response));
    } catch { if (current.current === session) setMessage('Couldn’t finish the interview. Try again or use manual setup.'); }
  }, []);

  const dismissNarration = useCallback(() => {
    if (current.current) current.current.focusedStoryId = undefined;
    if (displayRef.current?.spotlightStoryId) showDisplay({ ...displayRef.current, spotlightStoryId: null });
  }, [showDisplay]);

  const act = useCallback(async (action: ExplorationAction) => {
    if (action.type === 'select_story') issues.record('story');
    if (action.type === 'show_stories') issues.record('headlines');
    const session = current.current;
    if (session && displayRef.current?.walkthrough && session.audio) {
      session.suppressWalkthroughAudio = true; session.audio.muted = true;
      if (!session.speaking && !session.userSpeaking) { session.suppressWalkthroughAudio = false; session.audio.muted = false; }
    }
    if (action.type === 'start_walkthrough' || action.type === 'stop_walkthrough') {
      if (!session) { setMessage('Start the voice above to hear a walkthrough.'); return; }
    }
    const actionMessage = action.type === 'choose_path' ? 'Exploring this possibility…'
      : action.type === 'navigate_path' ? 'Returning to this path…'
        : action.type === 'compare_paths' ? 'Comparing possibilities…' : action.type === 'refresh_stories' ? 'Refreshing stories…' : 'Looking into this story…';
    if (action.type === 'choose_path' && displayRef.current?.exploration && (!session || (session.sdpReady && session.channelReady))) {
      showDisplay({ ...displayRef.current, pendingPathId: action.nodeId, spotlightPathId: action.nodeId });
    }
    if (session && action.type === 'select_story') {
      if (session.desiredHeadlineId !== action.storyId || session.selectedHeadlineId !== action.storyId) {
        await start(action.storyId);
        return;
      }
      showDisplay({ ...(displayRef.current ?? emptyDisplay()), view: 'exploration' });
      // Reopening the selected card still updates the shared view, without
      // selecting or researching its already-loaded graph a second time.
    }
    if (action.type === 'show_stories') {
      showDisplay({ ...(displayRef.current ?? emptyDisplay()), view: 'stories' });
      if (!session) return;
    }
    if (session) {
      if (!session.sdpReady || !session.channelReady) return;
      if (action.type === 'choose_path' || action.type === 'navigate_path' || action.type === 'compare_paths' || action.type === 'refresh_stories') {
        session.researchBusy = true;
        session.idle?.observeBusy(true);
        setResearchBusy(true);
        setMessage(actionMessage);
        setPhase(session.speaking ? 'speaking' : 'thinking');
      }
      try {
        const response = await session.transport.fetch('/api/session/action', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Session': session.id },
          body: JSON.stringify({ action, headlineId: session.desiredHeadlineId }), signal: session.controller.signal,
        });
        if (!response.ok) throw new Error(await responseError(response));
      } catch (error) {
        if (current.current === session) {
          session.researchBusy = false;
          session.idle?.observeBusy(session.selectionPending || session.catalogPending === true);
          setResearchBusy(false);
          setPhase(action.type === 'refresh_stories' ? session.speaking ? 'speaking' : 'listening' : 'error');
          setMessage(error instanceof Error ? error.message : 'That action could not be completed.');
          if (displayRef.current) showDisplay({ ...displayRef.current, pendingPathId: null });
          if (action.type === 'refresh_stories') throw error;
        }
      }
      return;
    }
    if (action.type === 'start_briefing' || action.type === 'start_walkthrough' || action.type === 'stop_walkthrough') return;
    offline.current?.abort();
    const controller = new AbortController();
    offline.current = controller;
    const actionRevision = ++revision.current;
    if (action.type === 'select_story') {
      const story = displayRef.current?.stories?.find((story) => story.id === action.storyId);
      const headline = story ? toStoryHeadline(story) : (loadSelectedHeadline()?.id === action.storyId ? loadSelectedHeadline() : null);
      showDisplay({ ...emptyDisplay(), headline, view: 'exploration', stories: displayRef.current?.stories,
        storyPreview: story, storyResearch: { phase: 'gathering' } });
    }
    setResearchBusy(true);
    setPhase('thinking');
    setMessage(actionMessage);
    try {
      const response = await fetch('/api/exploration', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Voice-Installation': getInstallationId(), Accept: 'application/x-ndjson' },
        body: JSON.stringify({ action, headlineId: displayRef.current?.headline?.id }), signal: controller.signal,
      });
      if (!response.ok) throw new Error(await responseError(response));
      await readExplorationResponse(response, (display) => {
        if (controller.signal.aborted || current.current || revision.current !== actionRevision) return;
        showDisplay({ ...display, view: action.type === 'refresh_stories' ? 'stories' : displayRef.current?.view ?? display.view,
          stories: display.stories ?? displayRef.current?.stories, storyCatalog: display.storyCatalog ?? displayRef.current?.storyCatalog });
      });
      if (controller.signal.aborted || current.current || revision.current !== actionRevision) return;
      setMessage('');
      setPhase('idle');
    } catch (error) {
      if (controller.signal.aborted || current.current || revision.current !== actionRevision) return;
      setPhase('error');
      setMessage(error instanceof Error ? error.message : 'This story could not be opened. Try again.');
      if (displayRef.current) showDisplay({ ...displayRef.current, pendingPathId: null,
        ...(action.type === 'select_story' ? { storyResearch: { ...displayRef.current.storyResearch, phase: 'failed' as const,
          error: (error instanceof Error ? error.message : 'The possibility map could not be completed.').slice(0, 300) } } : {}) });
    } finally {
      if (offline.current === controller) {
        offline.current = null;
        if (mounted.current) setResearchBusy(false);
      }
    }
  }, [start, showDisplay, issues]);

  const selectStory = useCallback((headlineId: string) => { void act({ type: 'select_story', storyId: headlineId }); }, [act]);

  useEffect(() => {
    const controller = new AbortController();
    const restoreRevision = revision.current;
    void fetch('/api/exploration', {
      headers: { 'X-Voice-Installation': getInstallationId() }, cache: 'no-store', signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) return;
      const value = await response.json();
      const parsed = ExplorationDisplaySchema.safeParse(value.display);
      if (!controller.signal.aborted && !current.current && revision.current === restoreRevision && parsed.success) {
        // Restore saved research without navigating away from the landing grid.
        showDisplay({ ...parsed.data, view: 'stories' });
      }
    }).catch(() => {});
    return () => controller.abort();
  }, [showDisplay]);

  useEffect(() => {
    mounted.current = true;
    const pagehide = () => stop();
    const hidden = () => { if (document.hidden && current.current) stop('Voice paused when you left the page.'); };
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && current.current && !document.querySelector('dialog[open]')) stop('Conversation ended. See you in a moment.');
    };
    window.addEventListener('pagehide', pagehide);
    document.addEventListener('visibilitychange', hidden);
    // Ending microphone capture takes priority over embedded UI keyboard handlers.
    window.addEventListener('keydown', keydown, true);
    return () => {
      mounted.current = false;
      window.removeEventListener('pagehide', pagehide);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('keydown', keydown, true);
      stop('', false); clearTimeout(continuationExpiry.current);
    };
  }, [stop]);

  useEffect(() => {
    if (!sessionActive || !navigator.wakeLock) return;
    let disposed = false;
    let lock: WakeLockSentinel | undefined;
    void navigator.wakeLock.request('screen').then(value => { if (disposed) void value.release(); else lock = value; }).catch(() => {});
    return () => { disposed = true; void lock?.release().catch(() => {}); };
  }, [sessionActive]);

  useEffect(() => {
    if (timeNotice !== 'added') return;
    const timer = setTimeout(() => setTimeNotice(null), 3000);
    return () => clearTimeout(timer);
  }, [timeNotice]);

  return { phase, message, inputAnalyser, outputAnalyser, start, stop, selectStory, display, act, sessionActive, researchBusy, readyForReply, captionLines, captionError, enableCaptions,
    canContinue, discardContinuation, timeNotice, extend, interviewDraft, clearInterviewDraft, finishInterview, dismissNarration, issues };
}
