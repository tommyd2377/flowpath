'use client';

import Image from 'next/image';
import storyStack from '@/app/apple-icon.png';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { InterfaceMotion, MotionView, revealTransition, useSpotlightScroll } from './motion-primitives';
import Waveform from './Waveform';
import VoiceControls from './VoiceControls';
import { DEFAULT_VOICE, isNewsVoice, type NewsVoice } from '@/lib/gpt-live/voices';
import PersonalFooter from './PersonalFooter';
import HeadlineGrid from './HeadlineGrid';
import ExplorationPanel from './ExplorationPanel';
import { useVoiceSession } from '@/lib/use-voice-session';
import type { HeadlineItem } from '@/lib/atlas/contracts';
import { loadSelectedHeadline, saveSelectedHeadline } from '@/lib/news-storage';
import { useStoryCatalog } from '@/lib/use-story-catalog';

const listeningCue = 'Listening — go ahead';
const voiceKey = 'flowpath.news.voice';
const captionsKey = 'flowpath.news.captions';

export default function VoiceExperience() {
  const { phase, message, inputAnalyser, outputAnalyser, start, stop, selectStory, display, act, sessionActive, researchBusy,
    readyForReply, captionLines, captionError, enableCaptions } = useVoiceSession();
  const [voice, setVoice] = useState<NewsVoice>(DEFAULT_VOICE);
  const [captions, setCaptions] = useState(false);
  const chooseVoice = (id: NewsVoice) => {
    setVoice(id);
    try { localStorage.setItem(voiceKey, id); } catch { /* Private browsing may block persistence. */ }
  };
  const toggleCaptions = (enabled: boolean) => {
    setCaptions(enabled);
    enableCaptions(enabled);
    try { localStorage.setItem(captionsKey, String(enabled)); } catch { /* Use this page's choice. */ }
  };
  const [entered, setEntered] = useState(false);
  const { catalog, loading, notice: feedMessage, error: feedError, refresh, dismissNotice } = useStoryCatalog(display, sessionActive);
  const displayStories = display?.storyCatalog?.complete === false ? undefined : display?.stories;
  const headlines = displayStories && !display?.storyCatalog ? displayStories : catalog?.items ?? displayStories ?? [];
  const [savedHeadline, setSavedHeadline] = useState<HeadlineItem | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const dashboard = useRef<HTMLDivElement>(null);
  const statusCopy = useRef<HTMLDivElement>(null);
  const [statusHeight, setStatusHeight] = useState(24);
  const focusAfterAction = useRef(false);
  const reducedMotion = useReducedMotion();
  const exploring = display?.view === 'exploration';
  const active = sessionActive;
  const selectedHeadline = display ? display.headline : savedHeadline;
  const visibleNodeId = display?.pendingPathId ?? display?.exploration?.currentNode?.id;
  const docked = entered || active || exploring;
  const initialLoading = loading && !exploring && headlines.length === 0;
  const [slowLoading, setSlowLoading] = useState(false);
  if (!initialLoading && slowLoading) setSlowLoading(false);
  const showHint = !docked && headlines.length > 0;
  const working = researchBusy || phase === 'connecting' || phase === 'thinking' || (loading && !exploring);
  const loadMessage = headlines.length ? 'Refreshing stories…' : slowLoading ? 'Preparing your news briefing…' : 'Loading stories…';
  const statusText = phase === 'error' ? message : working
    ? (researchBusy && message) || (phase === 'connecting' ? 'Connecting…' : loading && !exploring ? loadMessage : 'Thinking…')
    : readyForReply && active && phase === 'listening' ? listeningCue
    : !exploring ? feedMessage : '';
  const [lastStatus, setLastStatus] = useState('');
  const fadingStatus = statusText === listeningCue ? '' : statusText || lastStatus;
  if (fadingStatus !== lastStatus) setLastStatus(fadingStatus);
  const label = phase === 'connecting' ? 'Cancel connection' : active ? 'End conversation' : 'Start conversation';
  useSpotlightScroll(dashboard, exploring ? visibleNodeId : null, reducedMotion);

  useEffect(() => {
    if (!initialLoading) return;
    const timer = window.setTimeout(() => setSlowLoading(true), 5000);
    return () => window.clearTimeout(timer);
  }, [initialLoading]);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setSavedHeadline(loadSelectedHeadline());
      try {
        const savedVoice = localStorage.getItem(voiceKey);
        if (isNewsVoice(savedVoice)) setVoice(savedVoice);
        if (localStorage.getItem(captionsKey) === 'true') {
          setCaptions(true);
          enableCaptions(true);
        }
      } catch { /* Defaults are usable without storage. */ }
    });
    return () => controller.abort();
  }, [enableCaptions]);

  useEffect(() => {
    if (display?.headline) saveSelectedHeadline(display.headline);
  }, [display?.headline]);

  useEffect(() => {
    const scrollTimer = window.setTimeout(() => {
      // Opening a story collapses the dock while research adds content below it.
      // A smooth reset can be interrupted by those changing scroll bounds.
      if (!visibleNodeId || display?.view !== 'exploration') window.scrollTo({ top: 0, behavior: reducedMotion || display?.view === 'exploration' ? 'instant' : 'smooth' });
    }, reducedMotion ? 0 : 120);
    if (!focusAfterAction.current) return () => window.clearTimeout(scrollTimer);
    focusAfterAction.current = false;
    const timer = window.setTimeout(() => {
      const selector = display?.view !== 'exploration'
        ? `[data-story-id="${CSS.escape(display?.headline?.id ?? '')}"]`
        : visibleNodeId
          ? '[data-motion-section="ScenarioDetail"] h3'
          : '[data-motion-section="StoryOverview"] h2';
      const destination = document.querySelector<HTMLElement>(`.dashboard-view:not([aria-hidden="true"]) ${selector}`);
      destination?.focus({ preventScroll: true });
      if (display?.view !== 'exploration') destination?.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'instant' : 'smooth' });
    }, reducedMotion ? 0 : 520);
    return () => { window.clearTimeout(timer); window.clearTimeout(scrollTimer); };
  }, [display?.view, display?.headline?.id, visibleNodeId, reducedMotion]);

  const rememberKeyboardNavigation = () => {
    const focused = document.activeElement;
    focusAfterAction.current = focused instanceof HTMLElement && focused.matches(':focus-visible') && Boolean(focused.closest('.dashboard-stage'));
  };

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty('--voice-stage-height', `${element.getBoundingClientRect().height + 24}px`);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const element = statusCopy.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setStatusHeight(element.getBoundingClientRect().height));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const chooseHeadline = (headline: HeadlineItem) => {
    dismissNotice();
    setEntered(true);
    rememberKeyboardNavigation();
    const reference = { id: headline.id, title: headline.title, publisher: headline.publisher, publisherUrl: headline.publisherUrl,
      googleNewsUrl: headline.googleNewsUrl, publishedAt: headline.publishedAt };
    setSavedHeadline(reference);
    saveSelectedHeadline(reference);
    selectStory(headline.id);
  };
  const currentStories = headlines;
  const visibleHeadlines = selectedHeadline && !currentStories.some((headline) => headline.id === selectedHeadline.id)
    ? [...currentStories, selectedHeadline].slice(0, 20) : currentStories;
  // Mark only the catalog actually committed by this render, never a newer
  // voice display reference while the saved/page catalog is still on screen.
  const renderedCatalogId = display?.storyCatalog?.complete !== false && display?.storyCatalogId
    && JSON.stringify(visibleHeadlines) === JSON.stringify(display.stories) ? display.storyCatalogId : undefined;
  const beginConversation = () => {
    dismissNotice();
    if (active) { stop('Conversation ended. Take your time.'); return; }
    setEntered(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
    // A remembered selection does not hijack a fresh briefing.
    void start(exploring ? selectedHeadline?.id : undefined, !exploring, voice);
  };
  return (
    <InterfaceMotion><motion.main className={`voice-page phase-${phase}`} data-view={exploring ? 'exploration' : 'stories'} data-started={docked} data-working={working} data-captions={active && captions}
      initial={false} animate={{ '--exploration-progress': exploring ? 1 : 0, '--opening-progress': docked ? 0 : 1,
        '--status-space': statusText ? `${statusHeight + 14}px` : '0px', '--status-shift': statusText ? '4px' : '0px' }}
      transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.52, '--opening-progress': { ...revealTransition, duration: reducedMotion ? 0 : 1.25 } }}>
      <div className="voice-stage" ref={stage}>
      <motion.header className="wordmark" initial={false} animate={{ opacity: docked ? 0 : 1 }} transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.65 }}>
        <Image className="wordmark-logo" src={storyStack} alt="" unoptimized preload />
        <span className="wordmark-title">FlowPath <span className="wordmark-news">News</span></span>
      </motion.header>
      <section className="conversation" aria-label="Voice conversation">
        <button
          className="wave-control"
          type="button"
          aria-label={label}
          aria-pressed={active}
          aria-describedby={statusText ? 'voice-status' : showHint ? 'voice-hint' : undefined}
          onClick={beginConversation}
        >
          <Waveform phase={phase} inputAnalyser={inputAnalyser} outputAnalyser={outputAnalyser} />
        </button>
        <motion.div className="conversation-copy" aria-hidden={!statusText} initial={false} animate={{ opacity: statusText ? 1 : 0, y: statusText || reducedMotion ? 0 : -4 }} transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.45 }}>
          <div ref={statusCopy}><p className="voice-status" id="voice-status" role="status" aria-live="polite" aria-atomic="true">{initialLoading && !active && phase !== 'error' && <span className="loading-indicator" aria-hidden="true" />}{statusText || lastStatus}</p></div>
        </motion.div>
        <motion.p className="voice-hint" id="voice-hint" aria-hidden={!showHint} hidden={!showHint} initial={false} animate={{ opacity: showHint ? 1 : 0 }} transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.65 }}>
          <span className="voice-hint-title">Talk through today’s news.</span>
          <span>Tap the waveform and ask what happened, why it matters, or what could happen next.</span>
        </motion.p>
        {active && captions && <div className="live-caption" role="region" aria-label="Live captions">
          {captionError ? <span>Captions unavailable. Toggle captions to try again.</span> : captionLines.length
            ? captionLines.map(line => <div key={line.role}><strong>{line.role === 'user' ? 'You' : 'FlowPath'}</strong>
              <span><span>{line.delta}</span></span></div>)
            : <span>Captions will appear when someone speaks.</span>}
        </div>}
        {(showHint || docked) && <VoiceControls active={active} micOn={active && phase !== 'connecting' && phase !== 'error'}
          voice={voice} onVoice={chooseVoice} captions={captions} onCaptions={toggleCaptions} />}
      </section>
      </div>
      <motion.div ref={dashboard} className="dashboard-stage" initial={false} animate={{ opacity: !docked ? 0.55 : 1 }} transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.8 }}>
        <AnimatePresence initial={false} mode="popLayout">
          {exploring && display
            ? <MotionView key={`exploration-${display.headline?.id ?? 'story'}`} className="dashboard-view">
              <ExplorationPanel voiceActive={active} display={{ ...display, stories: display.stories ?? headlines }} busy={researchBusy} message={message} onAction={(action) => { if (action.type === 'choose_path' || action.type === 'navigate_path' || action.type === 'show_stories') rememberKeyboardNavigation(); else focusAfterAction.current = false; void act(action); }} />
            </MotionView>
            : <MotionView key="stories" className="dashboard-view">
              <HeadlineGrid storyCatalogId={renderedCatalogId} spotlightStoryId={active ? display?.spotlightStoryId : null} headlines={visibleHeadlines} selectedHeadlineId={selectedHeadline?.id ?? null} loading={loading} catalog={catalog} error={feedError} onRefresh={() => void refresh(active ? () => act({ type: 'refresh_stories' }) : undefined)} onSelect={chooseHeadline} />
            </MotionView>}
        </AnimatePresence>
      </motion.div>
      <div className="footer-position"><PersonalFooter /></div>
    </motion.main></InterfaceMotion>
  );
}
