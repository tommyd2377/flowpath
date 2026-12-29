'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import type { ExplorationAction, ExplorationDisplay } from '@/lib/visual-contracts';
import { Renderer } from './openui-runtime';
import { explorationLibrary } from './exploration-library';
import { buildExplorationProgram, type NewsPanel } from './exploration-program';

const panels: NewsPanel[] = ['story', 'answer', 'sources'];

export default function NewsStoryPanel({ display, busy, message, onAction }: {
  display: ExplorationDisplay; busy: boolean; message: string; onAction: (action: ExplorationAction) => void;
}) {
  const [panel, setPanel] = useState<NewsPanel>('story');
  const activePanel = useRef<NewsPanel>('story');
  const positions = useRef({ story: 0, answer: 0, sources: 0 });
  const choose = useCallback((next: NewsPanel, reset = false) => {
    positions.current[activePanel.current] = window.scrollY;
    if (reset) positions.current[next] = 0;
    activePanel.current = next; setPanel(next);
    requestAnimationFrame(() => { window.scrollTo({ top: positions.current[next], behavior: 'instant' }); window.dispatchEvent(new Event('voice-layout')); });
  }, []);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const answerKey = JSON.stringify(display.insight ?? display.research);
  const previousAnswer = useRef(answerKey);
  useEffect(() => {
    if (answerKey !== previousAnswer.current) {
      previousAnswer.current = answerKey;
      if (display.insight || display.research) {
        queueMicrotask(() => choose('answer', true));
      }
    }
  }, [answerKey, display.insight, display.research, choose]);
  useEffect(() => {
    const reveal = (event: Event) => {
      const section = (event as CustomEvent<string>).detail;
      if (section === 'EvidencePanel') choose('sources');
      else if (section === 'ConversationInsight' || section === 'ResearchUpdate') choose('answer');
      else if (section === 'StoryOverview' || section === 'ContextNote') choose('story');
    };
    window.addEventListener('news-section', reveal);
    return () => window.removeEventListener('news-section', reveal);
  }, [choose]);
  return <section className="exploration-section news-detail" aria-label="Story exploration" aria-busy={busy}>
    <div className="exploration-toolbar"><button className="quiet-button" type="button" onClick={() => onAction({ type: 'show_stories' })}><ArrowLeft size={14} aria-hidden="true" /> All stories</button></div>
    <div className="news-tabs" role="tablist" aria-label="Story panels">
      {panels.map((name, index) => <button type="button" role="tab" key={name} id={'tab-' + name} aria-selected={panel === name}
        aria-controls={'panel-' + name} tabIndex={panel === name ? 0 : -1} onClick={() => choose(name)}
        onKeyDown={event => {
          const next = event.key === 'ArrowRight' ? (index + 1) % 3 : event.key === 'ArrowLeft' ? (index + 2) % 3 : event.key === 'Home' ? 0 : event.key === 'End' ? 2 : -1;
          if (next >= 0) { event.preventDefault(); choose(panels[next]); document.getElementById('tab-' + panels[next])?.focus(); }
        }}>{name[0].toUpperCase() + name.slice(1)}</button>)}
    </div>
    {busy && <p className="news-progress" role="status">{message || 'Gathering context…'}</p>}
    <div onTouchStart={event => { const point = event.touches[0]; touch.current = { x: point.clientX, y: point.clientY }; }}
      onTouchEnd={event => {
        const start = touch.current; touch.current = null;
        if (!start || !window.getSelection()?.isCollapsed) return;
        const point = event.changedTouches[0];
        const dx = point.clientX - start.x, dy = point.clientY - start.y;
        if (Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 1.5) choose(panels[Math.max(0, Math.min(2, panels.indexOf(panel) + (dx < 0 ? 1 : -1)))]);
      }} onTouchCancel={() => { touch.current = null; }}>
      {panels.map(name => <div key={name} id={'panel-' + name} role="tabpanel" aria-labelledby={'tab-' + name}
        hidden={panel !== name} aria-hidden={panel !== name} className="news-panel" tabIndex={0}>
        <Renderer library={explorationLibrary} response={buildExplorationProgram(display, name)} isStreaming={false} publishObservability={false} />
        {name === 'answer' && !display.insight && !display.research && <p className="news-empty">Ask a follow-up question by voice. Your answer will appear here.</p>}
      </div>)}
    </div>
  </section>;
}
