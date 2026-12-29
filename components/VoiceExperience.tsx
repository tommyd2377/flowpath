'use client';

import Image from 'next/image';
import storyStack from '@/app/apple-icon.png';
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { Info, Flag } from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { InterfaceMotion, MotionView, revealTransition, useSpotlightScroll } from './motion-primitives';
import Waveform from './Waveform';
import VoiceControls from './VoiceControls';
import { DEFAULT_VOICE, isNewsVoice, type NewsVoice } from '@/lib/gpt-live/voices';
import PersonalFooter from './PersonalFooter';
import HeadlineGrid from './HeadlineGrid';
import NewsStoryPanel from './NewsStoryPanel';
import { useVoiceSession } from '@/lib/use-voice-session';
import type { HeadlineItem } from '@/lib/atlas/contracts';
import { getInstallationId, loadSelectedHeadline, saveSelectedHeadline } from '@/lib/news-storage';
import { useStoryCatalog } from '@/lib/use-story-catalog';
import { BriefingSettings, IssueReports, NewsDialog } from './NewsSettings';
import { PROFILE_KEY, BriefingProfileSchema, loadBriefingProfile, orderBriefing, briefingGuidance, type BriefingProfile } from '@/lib/briefing-profile';
import { NEWS_ACCENTS, readableAccent, validAccent } from '@/lib/news-appearance';
import { MAX_CURATED_STORIES } from '@/lib/story-contracts';

const listeningCue = 'Listening — go ahead';
const voiceKey = 'flowpath.news.voice';
const captionsKey = 'flowpath.news.captions';

export default function VoiceExperience() {
  const { phase, message, inputAnalyser, outputAnalyser, start, stop, selectStory, display, act, sessionActive, researchBusy,
    readyForReply, captionLines, captionError, enableCaptions, canContinue, discardContinuation, timeNotice, extend,
    interviewDraft, clearInterviewDraft, finishInterview, dismissNarration, issues } = useVoiceSession();
  useSyncExternalStore(issues.subscribe, issues.snapshot, () => 0);
  const [profile, setProfile] = useState<BriefingProfile | null>(null);
  const [profileError, setProfileError] = useState('');
  const [profileSaved, setProfileSaved] = useState(false);
  const [skippedInterview, setSkippedInterview] = useState(false);
  const [retaking, setRetaking] = useState(false);
  const [sheet, setSheet] = useState<'about' | 'briefing' | 'report' | null>(null);
  const [dark, setDark] = useState(false);
  const [accent, setAccent] = useState<string>(NEWS_ACCENTS.blue);
  const [researchConsent, setResearchConsent] = useState(false);
  const [voiceConsent, setVoiceConsent] = useState(false);
  const [pendingStory, setPendingStory] = useState<HeadlineItem | null>(null);
  const [pendingVoice, setPendingVoice] = useState(false);
  const [supportReference, setSupportReference] = useState('');
  const persist = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* Keep this visit usable. */ } };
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
  const interviewing = !entered && (retaking || !skippedInterview && !profile);
  const { catalog, loading, notice: feedMessage, error: feedError, refresh, dismissNotice } = useStoryCatalog(display, sessionActive);
  const displayStories = display?.storyCatalog?.complete === false ? undefined : display?.stories;
  // The voice owns its announced order, including a new edition fetched after
  // startup guidance was prepared. Local sorting resumes after the call.
  const headlines = sessionActive && displayStories ? displayStories
    : orderBriefing(displayStories && !display?.storyCatalog ? displayStories : catalog?.items ?? displayStories ?? [], profile);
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
  const docked = entered || !interviewing && (active || exploring);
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
  const label = phase === 'connecting' ? 'Cancel connection' : active ? interviewing ? 'End interview' : 'End conversation'
    : interviewing ? 'Start voice interview' : canContinue ? 'Continue conversation' : 'Start conversation';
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
      setSupportReference(getInstallationId().slice(-12));
      setProfile(loadBriefingProfile());
      try {
        setDark(localStorage.getItem('flowpath.news.dark') === 'true');
        const color = localStorage.getItem('flowpath.news.accent');
        if (validAccent(color)) setAccent(color);
        setResearchConsent(localStorage.getItem('flowpath.news.researchConsent') === 'true');
        setVoiceConsent(localStorage.getItem('flowpath.news.voiceConsent') === 'true');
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
      window.scrollTo({ top: 0, behavior: reducedMotion || display?.view === 'exploration' ? 'instant' : 'smooth' });
    }, reducedMotion ? 0 : 120);
    if (!focusAfterAction.current) return () => window.clearTimeout(scrollTimer);
    focusAfterAction.current = false;
    const timer = window.setTimeout(() => {
      const selector = display?.view !== 'exploration'
        ? `[data-story-id="${CSS.escape(display?.headline?.id ?? '')}"]`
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

  const openHeadline = (headline: HeadlineItem) => {
    dismissNotice();
    setEntered(true);
    rememberKeyboardNavigation();
    const reference = { id: headline.id, title: headline.title, publisher: headline.publisher, publisherUrl: headline.publisherUrl,
      googleNewsUrl: headline.googleNewsUrl, publishedAt: headline.publishedAt };
    setSavedHeadline(reference);
    saveSelectedHeadline(reference);
    selectStory(headline.id);
  };
  const chooseHeadline = (headline: HeadlineItem) => {
    if (!researchConsent) { setPendingStory(headline); return; }
    openHeadline(headline);
  };
  const currentStories = headlines;
  const visibleHeadlines = !active && selectedHeadline && !currentStories.some((headline) => headline.id === selectedHeadline.id)
    ? [...currentStories, selectedHeadline].slice(0, MAX_CURATED_STORIES) : currentStories;
  // Mark only the catalog actually committed by this render, never a newer
  // voice display reference while the saved/page catalog is still on screen.
  const renderedCatalogId = display?.storyCatalog?.complete !== false && display?.storyCatalogId
    && JSON.stringify(visibleHeadlines) === JSON.stringify(display.stories) ? display.storyCatalogId : undefined;
  const startConversation = () => {
    dismissNotice();
    if (!interviewing) setEntered(true);
    window.scrollTo({ top: 0, behavior: 'instant' });
    // A remembered selection does not hijack a fresh briefing.
    void start(interviewing ? undefined : exploring ? selectedHeadline?.id : undefined, !interviewing && !exploring, voice,
      interviewing ? { mode: 'interview', autoSave: true } : briefingGuidance(profile, headlines));
  };
  const beginConversation = () => {
    if (active) { stop('Conversation ended. Take your time.'); return; }
    if (!voiceConsent) { setPendingVoice(true); return; }
    startConversation();
  };
  const saveProfile = (next: BriefingProfile) => {
    const parsed = BriefingProfileSchema.safeParse(next);
    if (!parsed.success) { setProfileError('Check your preferences and try again.'); return false; }
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(parsed.data)); }
    catch { setProfileError('Couldn’t save preferences in this browser. Retry saving or continue without personalization.'); return false; }
    setProfile(parsed.data); setProfileError(''); setProfileSaved(true); setRetaking(false); discardContinuation(); clearInterviewDraft();
    return true;
  };
  useEffect(() => {
    if (!interviewDraft) return;
    // Keep a failed save available for an explicit retry.
    const timer = setTimeout(() => { saveProfile(interviewDraft); }, 0);
    return () => clearTimeout(timer);
    // A new draft is the only automatic save trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interviewDraft]);
  useEffect(() => {
    if (!profileSaved) return;
    const timer = setTimeout(() => setProfileSaved(false), 4000);
    return () => clearTimeout(timer);
  }, [profileSaved]);
  const withdraw = (research: boolean) => {
    stop('', false); discardContinuation(); clearInterviewDraft(); issues.clear();
    setVoiceConsent(false); persist('flowpath.news.voiceConsent', 'false');
    if (research) { setResearchConsent(false); persist('flowpath.news.researchConsent', 'false'); void act({ type: 'show_stories' }); }
  };
  const appearance = <fieldset className="news-colors"><legend>App color</legend><div className="news-swatches">
    {Object.entries(NEWS_ACCENTS).map(([name, color]) => <button key={name} type="button" style={{ background: color }} aria-label={name + ' app color'} aria-pressed={accent === color}
      onClick={() => { setAccent(color); persist('flowpath.news.accent', color); }} />)}</div>
    <label>Custom color <input type="color" value={accent} onChange={event => { setAccent(event.target.value); persist('flowpath.news.accent', event.target.value); }} /></label></fieldset>;
  return (
    <InterfaceMotion><motion.main className={`voice-page phase-${phase}`} data-theme={dark ? 'dark' : 'light'} data-voice-active={active} data-view={exploring ? 'exploration' : 'stories'} data-started={docked} data-working={working} data-captions={active && captions}
      style={{ '--accent': readableAccent(accent, dark), '--wave-accent': accent } as CSSProperties}
      initial={false} animate={{ '--exploration-progress': exploring ? 1 : 0, '--opening-progress': docked ? 0 : 1,
        '--status-space': statusText ? `${statusHeight + 14}px` : '0px', '--status-shift': statusText ? '4px' : '0px' }}
      transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.52, '--opening-progress': { ...revealTransition, duration: reducedMotion ? 0 : 1.25 } }}>
      <div className="voice-stage" ref={stage}>
      <nav className="news-topbar" aria-label="App controls"><span className="news-brand"><Image className="news-app-icon" src={storyStack} width={32} height={32} alt="" unoptimized /><span>FlowPath <strong>News</strong></span></span><div>
        {active && !interviewing && <button type="button" disabled={phase === 'connecting' || issues.marking || issues.marks.length >= 5} onClick={() => issues.mark()}><Flag size={16} aria-hidden="true" /> {issues.marking ? 'Marked' : issues.marks.length >= 5 ? '5 marked' : 'Mark issue'}</button>}
        <button type="button" disabled={active} aria-label="About" onClick={() => setSheet('about')}><Info size={20} /></button>
      </div></nav>
      <section className="conversation" aria-label="Voice conversation">
        <button
          className="wave-control"
          type="button"
          aria-label={label}
          aria-pressed={active}
          aria-describedby={statusText ? 'voice-status' : showHint ? 'voice-hint' : undefined}
          onClick={beginConversation}
        >
          <Waveform phase={phase} inputAnalyser={inputAnalyser} outputAnalyser={outputAnalyser} accent={accent} dark={dark} />
        </button>
        <motion.div className="conversation-copy" aria-hidden={!statusText} initial={false} animate={{ opacity: statusText ? 1 : 0, y: statusText || reducedMotion ? 0 : -4 }} transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.45 }}>
          <div ref={statusCopy}><p className="voice-status" id="voice-status" role="status" aria-live="polite" aria-atomic="true">{initialLoading && !active && phase !== 'error' && <span className="loading-indicator" aria-hidden="true" />}{statusText || lastStatus}</p></div>
        </motion.div>
        <motion.p className="voice-hint" id="voice-hint" aria-hidden={!showHint} hidden={!showHint} initial={false} animate={{ opacity: showHint ? 1 : 0 }} transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.65 }}>
          <span className="voice-hint-title">{interviewing ? 'Your daily briefing' : profile?.name ? 'Your briefing is ready, ' + profile.name : 'Your briefing is ready'}</span>
          <span>{interviewing ? 'Take an optional 2–3 minute voice interview to choose your topics, pace and depth.' : 'Tap the waveform to begin.'}</span>
        </motion.p>
        {active && captions && <div className="live-caption" role="region" aria-label="Live captions">
          {captionError ? <span>Captions unavailable. Toggle captions to try again.</span> : captionLines.length
            ? captionLines.map(line => <div key={line.role}><strong>{line.role === 'user' ? 'You' : 'FlowPath'}</strong>
              <span><span>{line.delta}</span></span></div>)
            : <span>Captions will appear when someone speaks.</span>}
        </div>}
        {(showHint || docked) && <VoiceControls active={active} micOn={active && phase !== 'connecting' && phase !== 'error'}
          voice={voice} onVoice={chooseVoice} captions={captions} onCaptions={toggleCaptions}>{appearance}</VoiceControls>}
        {active && timeNotice && <div className="news-time" role="status">
          {timeNotice === 'added' ? '5 minutes added' : timeNotice === 'requesting' ? 'Adding time…' : timeNotice === 'declined' ? 'Couldn’t add time. This call will end as scheduled.' : 'Less than 30 seconds left in this voice session.'}
          {timeNotice === 'offer' && <button type="button" className="news-primary" onClick={() => void extend()}>Add 5 minutes</button>}
        </div>}
        {!active && canContinue && !interviewing && <><p className="news-help" role="status">{message}</p><div className="news-actions"><button type="button" onClick={beginConversation}>Continue conversation</button><button type="button" onClick={() => { discardContinuation(); beginConversation(); }}>Start fresh</button></div></>}
        {!active && issues.marks.length > 0 && <button type="button" onClick={() => setSheet('report')}>Review marked issues ({issues.marks.length})</button>}
        {profileSaved && <p className="news-saved" role="status">Briefing saved in this browser</p>}
        {!docked && <div className="news-welcome">
          {feedError && <><p role="alert">{feedError}</p><button type="button" onClick={() => void refresh()}>Try again</button></>}
          {interviewing && (active ? <button type="button" className="news-primary" disabled={phase === 'connecting'} onClick={() => void finishInterview()}>Finish interview</button>
            : interviewDraft ? <><p role="alert">{profileError}</p><button type="button" onClick={() => saveProfile(interviewDraft)}>Retry save</button><button type="button" onClick={() => { clearInterviewDraft(); setRetaking(false); setProfileError(''); }}>Discard answers</button></>
            : <><p className="news-help">OpenAI processes your voice and answers. Skip any question. Agree to finish or tap Finish interview to save your preferences in this browser.</p>
              <button type="button" onClick={() => setSheet('briefing')}>Set up manually</button><button type="button" onClick={() => { setSkippedInterview(true); setRetaking(false); }}>{retaking ? 'Cancel interview' : 'Skip for now'}</button></>)}
          {!active && <button type="button" className="news-read" onClick={() => { setSkippedInterview(true); setRetaking(false); setEntered(true); }}>Read without voice</button>}
        </div>}
      </section>
      </div>
      <motion.div ref={dashboard} className="dashboard-stage" hidden={!docked} initial={false} animate={{ opacity: docked ? 1 : 0 }} transition={{ ...revealTransition, duration: reducedMotion ? 0 : 0.8 }}
        onTouchMove={dismissNarration} onWheel={dismissNarration}>
        <AnimatePresence initial={false} mode="popLayout">
          {exploring && display
            ? <MotionView key={`exploration-${display.headline?.id ?? 'story'}`} className="dashboard-view">
              <NewsStoryPanel display={{ ...display, stories: display.stories ?? headlines }} busy={researchBusy} message={message} onAction={(action) => { rememberKeyboardNavigation(); void act(action); }} />
            </MotionView>
            : <MotionView key="stories" className="dashboard-view">
              <HeadlineGrid voiceActive={active} storyCatalogId={renderedCatalogId} spotlightStoryId={active ? display?.spotlightStoryId : null} headlines={visibleHeadlines} selectedHeadlineId={selectedHeadline?.id ?? null} loading={loading} catalog={catalog} error={feedError} onRefresh={() => void refresh(active ? () => act({ type: 'refresh_stories' }) : undefined)} onSelect={chooseHeadline} />
            </MotionView>}
        </AnimatePresence>
      </motion.div>
      {pendingVoice && <NewsDialog title="Talk with an AI voice?" onClose={() => setPendingVoice(false)}>
        <p>OpenAI processes microphone audio, transcripts and interview answers. News conversations share visible stories, choices, headline order, time and depth. Voice also allows story analysis and web search. AI can make mistakes.</p>
        <p>Recent dialogue stays in this page’s memory for five minutes after a conversation and is sent again only if you choose Continue. Start fresh clears it. You can withdraw permission in About.</p>
        <div className="news-actions"><button type="button" onClick={() => setPendingVoice(false)}>Cancel</button><button type="button" className="news-primary" onClick={() => {
          setVoiceConsent(true); setResearchConsent(true); persist('flowpath.news.voiceConsent', 'true'); persist('flowpath.news.researchConsent', 'true'); setPendingVoice(false); startConversation();
        }}>Allow and continue</button></div>
      </NewsDialog>}
      {pendingStory && <NewsDialog title="Explore this story with AI?" onClose={() => setPendingStory(null)}><p>FlowPath shares your selected story with OpenAI for research, web search and analysis. AI can make mistakes. You can withdraw permission in About.</p>
        <div className="news-actions"><button type="button" onClick={() => setPendingStory(null)}>Cancel</button><button type="button" className="news-primary" onClick={() => { setResearchConsent(true); persist('flowpath.news.researchConsent', 'true'); const story = pendingStory; setPendingStory(null); openHeadline(story); }}>Allow story analysis</button></div></NewsDialog>}
      {sheet === 'briefing' && <BriefingSettings profile={profile} error={profileError} onClose={() => setSheet(null)} onSave={saveProfile}
        onDelete={() => { try { localStorage.removeItem(PROFILE_KEY); setProfile(null); discardContinuation(); setProfileError(''); return true; } catch { setProfileError('Couldn’t delete preferences in this browser.'); return false; } }}
        onInterview={() => {
          setSheet(null); setRetaking(true); setEntered(false); setProfileSaved(false); setProfileError('');
          if (voiceConsent) void start(undefined, false, voice, { mode: 'interview', autoSave: true });
          else setPendingVoice(true);
        }} />}
      {sheet === 'report' && <IssueReports log={issues} onClose={() => setSheet(null)} />}
      {sheet === 'about' && <NewsDialog title="About FlowPath News" onClose={() => setSheet(null)}>
        <p>Explore the news through conversation.</p>
        <fieldset><legend>Appearance</legend><div className="news-actions">{[false, true].map(value => <button key={String(value)} type="button" aria-pressed={dark === value} onClick={() => { setDark(value); persist('flowpath.news.dark', String(value)); }}>{value ? 'Dark' : 'Light'}</button>)}</div></fieldset>
        <button type="button" onClick={() => setSheet('briefing')}>Your Briefing</button><button type="button" onClick={() => setSheet('report')}>Report an issue</button>
        <h3>How to use FlowPath News</h3><p>Choose a story and ask a follow-up. Switch between Story, Answer and Sources using the tabs or a swipe. Say “show me the sources,” “back to the main story,” or “all stories.” Tap the waveform to start or end voice. Hold a headline to preview it without opening.</p>
        <h3>AI and your privacy</h3><p>Story analysis: {researchConsent ? 'Allowed' : 'Not allowed'}. Voice conversations: {voiceConsent ? 'Allowed' : 'Not allowed'}.</p>
        <p>Saved preferences stay in this browser. Recent dialogue stays in page memory for five minutes after a call and is shared again only when you choose Continue.</p>
        <button type="button" disabled={!voiceConsent} onClick={() => withdraw(false)}>Withdraw voice permission</button><button type="button" disabled={!researchConsent} onClick={() => withdraw(true)}>Withdraw all AI permissions</button>
        <details><summary>Support reference</summary><p>Include this reference in a data request. Save it before clearing browser data.</p><code>{supportReference}</code></details>
        <div className="news-actions"><a href="/support">Support</a><a href="/privacy">Privacy policy</a></div>
      </NewsDialog>}
      <div className="footer-position"><PersonalFooter /></div>
    </motion.main></InterfaceMotion>
  );
}
