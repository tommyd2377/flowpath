'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { layoutTransition, revealTransition, useSpotlightScroll, useCardHover } from './motion-primitives';
import type { HeadlineItem } from '@/lib/atlas/contracts';
import { briefingStatus, formatStoriesUpdatedAt, type CuratedStory, type StoryCatalogResponse } from '@/lib/story-contracts';
import { ArrowUpRight, RefreshCw } from 'lucide-react';

type StoryCard = HeadlineItem & Partial<Pick<CuratedStory, 'summary' | 'whyItMatters' | 'scope' | 'headlines'>>;

type Props = {
  headlines: StoryCard[];
  selectedHeadlineId: string | null;
  spotlightStoryId?: string | null;
  loading: boolean;
  catalog: StoryCatalogResponse | null;
  storyCatalogId?: string;
  error: string;
  onRefresh: () => void;
  onSelect: (headline: HeadlineItem) => void;
  voiceActive?: boolean;
};

function formatDate(value: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Date unavailable';
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value));
}

function sameStoryText(left: string | undefined, right: string | undefined) {
  const normalize = (value: string | undefined) => (value ?? '').toLocaleLowerCase().replace(/[\s\p{P}]+/gu, '');
  return normalize(left) === normalize(right);
}

export default function HeadlineGrid({ headlines, selectedHeadlineId, spotlightStoryId, loading, catalog, storyCatalogId, error, onRefresh, onSelect, voiceActive = false }: Props) {
  const filling = catalog?.complete === false;
  const reduced = useReducedMotion();
  const grid = useRef<HTMLDivElement>(null);
  const [hovered, setHovered] = useCardHover();
  const [focused, setFocused] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const held = useRef(false);
  const touchPointer = useRef(false);
  const endPreview = () => { if (press.current) clearTimeout(press.current.timer); press.current = null; setPreview(null); };
  useEffect(() => () => { if (press.current) clearTimeout(press.current.timer); }, []);
  const refreshAt = catalog?.nextRefreshAt ? Date.parse(catalog.nextRefreshAt) : 0;
  const [clock, setClock] = useState(Date.now);
  const busy = loading || filling;
  const cooling = refreshAt > clock;
  const status = catalog && briefingStatus(catalog);
  useEffect(() => {
    if (!cooling) return;
    // Only unlock the local control. A visit or an explicit refresh starts the shared work.
    const timer = window.setTimeout(() => setClock(Math.max(refreshAt, Date.now())), Math.max(0, refreshAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [refreshAt, cooling]);
  const refreshLabel = busy ? (headlines.length ? 'Refreshing…' : 'Loading stories…') : cooling
    ? `Refresh available at ${new Date(refreshAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`
    : 'Refresh stories';
  useSpotlightScroll(grid, spotlightStoryId, reduced);
  return (
    <section className="news-section" data-story-catalog-id={storyCatalogId} aria-label="Choose a news story" aria-busy={loading || filling}>
      <div className="stories-update">
        {status ? <span>{filling ? 'More stories arriving ·' : status.label} <time dateTime={status.updatedAt}>{formatStoriesUpdatedAt(status.updatedAt)}</time></span> : !loading && <span>Stories unavailable</span>}
        <button type="button" className="stories-refresh" onClick={onRefresh} disabled={busy || cooling} aria-label="Refresh stories" aria-describedby={busy || cooling ? 'refresh-status' : undefined} aria-busy={busy}>
          <RefreshCw size={14} aria-hidden="true" />
          <span id="refresh-status">{refreshLabel}</span>
        </button>
      </div>
      {(error || status?.notice) && <p className="stories-notice">{error || status?.notice}</p>}
      <motion.div ref={grid} layout={!reduced} className="headline-grid" data-spotlighting={Boolean(spotlightStoryId)}><AnimatePresence initial={false}>
        {loading && headlines.length === 0
          ? Array.from({ length: 6 }, (_, index) => <div key={index} className="headline-card headline-skeleton" aria-hidden="true" />)
          : headlines.map((headline, index) => {
            const expanded = spotlightStoryId ? spotlightStoryId === headline.id : preview === headline.id || hovered === headline.id || focused === headline.id;
            const context = catalog?.curated === false
              ? headline.summary !== headline.title ? headline.summary : ''
              : headline.whyItMatters || headline.summary;
            const summary = headline.summary && !sameStoryText(headline.summary, headline.title) && !sameStoryText(headline.summary, context)
              ? headline.summary : '';
            return (
            <motion.div key={headline.id} layout={!reduced} className="headline-entry">
            <motion.button
              layout={!reduced} layoutId={reduced ? undefined : `story-${headline.id}`} data-story-id={headline.id}
              initial={reduced ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0, scale: spotlightStoryId === headline.id && !reduced ? 1.025 : 1 }} exit={{ opacity: 0, y: -10 }}
              transition={{ ...revealTransition, delay: reduced ? 0 : Math.min(index, 5) * 0.035, layout: layoutTransition }}
              whileHover={reduced ? undefined : { y: -3 }} whileTap={reduced ? undefined : { scale: 0.99 }}
              style={{ borderRadius: 13 }}
              className="headline-card"
              data-spotlight={spotlightStoryId === headline.id}
              data-expanded={expanded}
              onHoverStart={() => setHovered(headline.id)} onHoverEnd={() => setHovered(null)}
              onFocus={() => { if (!touchPointer.current) setFocused(headline.id); }} onBlur={() => setFocused(null)}
              onKeyDown={() => { touchPointer.current = false; setFocused(headline.id); }}
              aria-current={spotlightStoryId === headline.id ? true : undefined}
              key={headline.id}
              type="button"
              aria-pressed={selectedHeadlineId === headline.id}
              onPointerDown={event => {
                touchPointer.current = event.pointerType !== 'mouse';
                held.current = false;
                if (voiceActive || event.pointerType === 'mouse') return;
                endPreview();
                const { clientX: x, clientY: y } = event;
                press.current = { x, y, timer: setTimeout(() => { held.current = true; setPreview(headline.id); }, 350) };
              }}
              onPointerMove={event => { if (press.current && Math.hypot(event.clientX - press.current.x, event.clientY - press.current.y) > 10) endPreview(); }}
              onPointerUp={() => { endPreview(); if (touchPointer.current) setFocused(null); setTimeout(() => { held.current = false; }, 0); }}
              onPointerCancel={() => { endPreview(); setFocused(null); held.current = false; }}
              onContextMenu={event => { if (held.current) event.preventDefault(); }}
              onClick={event => { if (held.current) { event.preventDefault(); held.current = false; return; } onSelect(headline); }}
            >
              <span className="headline-kicker"><span>{String(index + 1).padStart(2, '0')} <span aria-hidden="true">/</span> {headline.scope === 'us' ? 'U.S. AFFAIRS' : headline.scope === 'both' ? 'U.S. & WORLD' : 'GLOBAL AFFAIRS'}</span><ArrowUpRight size={14} aria-hidden="true" /></span>
              <motion.span layout={reduced ? false : 'position'} layoutId={reduced ? undefined : `story-title-${headline.id}`} className="headline-title">{headline.title}</motion.span>
              {context && <motion.span className="card-copy" aria-hidden={!expanded} initial={false} animate={{ height: expanded ? 'auto' : 0, opacity: expanded ? 1 : 0 }} transition={{ ...revealTransition, duration: reduced ? 0 : 0.45 }}>
                {summary && <span className="headline-mobile-summary"><span className="headline-context-label">The story</span><span className="headline-summary">{summary}</span></span>}
                <span>{summary && <span className="headline-context-label">Why it matters</span>}<span className="headline-context">{context}</span></span>
              </motion.span>}
              <small>{headline.headlines && headline.headlines.length > 1 ? `${headline.headlines.length} reports` : headline.publisher ?? 'News source'} · {formatDate(headline.publishedAt)}</small>
            </motion.button>
            <a className="headline-source" href={headline.googleNewsUrl} target="_blank" rel="noopener noreferrer" aria-label={`Read source for ${headline.title}`}>
              Source <ArrowUpRight size={11} aria-hidden="true" />
            </a>
            </motion.div>
          ); })}
        {filling && Array.from({ length: Math.max(0, 6 - headlines.length) }, (_, index) => <div key={`pending-${index}`} className="headline-card headline-skeleton" aria-hidden="true" />)}
      </AnimatePresence></motion.div>
    </section>
  );
}
