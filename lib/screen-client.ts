import { SCREEN_SECTIONS, catalogScreenReady, limitVisibleContent, pathScreenReady, screenContextKey, type ScreenReport, type ScreenRequest } from './screen-contracts';
import type { ExplorationDisplay } from './visual-contracts';
import { MAX_CURATED_STORIES } from './story-contracts';

type Section = typeof SCREEN_SECTIONS[number];
function pageGeometry() {
  const viewport = window.visualViewport;
  const top = viewport?.offsetTop ?? 0;
  const bottom = top + (viewport?.height ?? window.innerHeight);
  const dock = document.querySelector('.voice-stage')?.getBoundingClientRect().bottom ?? top;
  return { top: Math.max(top, dock) + 16, bottom: bottom - 20, visibleTop: Math.max(top, dock), visibleBottom: bottom,
    width: Math.round(viewport?.width ?? window.innerWidth), height: Math.round(viewport?.height ?? window.innerHeight) };
}
function contentElements() {
  const root = document.querySelector('.dashboard-view:not([aria-hidden="true"])');
  const allSections = Array.from(root?.querySelectorAll<HTMLElement>('.news-section, [data-motion-section]') ?? [])
    .map(element => ({ element, name: (element.matches('.news-section') ? 'stories' : element.dataset.motionSection) as Section }))
    .filter(item => SCREEN_SECTIONS.includes(item.name));
  const sections = allSections.filter(({ element }) => !element.closest('[aria-hidden="true"], [inert]') && element.getBoundingClientRect().height > 0);
  const cards = Array.from(root?.querySelectorAll<HTMLElement>('[data-story-id]') ?? [])
    .filter(element => !element.closest('[aria-hidden="true"], [inert]') && element.getBoundingClientRect().height > 0);
  const paths = Array.from(root?.querySelectorAll<HTMLElement>('.possibility-card[data-path-id], .scenario-detail[data-path-id]') ?? [])
    .filter(element => !element.closest('[aria-hidden="true"], [inert]') && element.getBoundingClientRect().height > 0);
  return { sections, cards, paths, allSections };
}

function visibleDetails(element: HTMLElement, area: ReturnType<typeof pageGeometry>) {
  return Array.from(element.querySelectorAll<HTMLElement>('[data-screen-kind]')).filter(item => {
    if (item.closest('[aria-hidden="true"], [inert], details:not([open])')) return false;
    const box = item.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.right > 0 && box.left < area.width
      && Math.min(box.bottom, area.visibleBottom) - Math.max(box.top, area.visibleTop) >= Math.min(24, box.height);
  });
}

export function readScreen(display: ExplorationDisplay | null): ScreenReport['screen'] {
  const area = pageGeometry();
  const { sections, cards, paths, allSections } = contentElements();
  const visible = (element: HTMLElement, fully = false) => {
    const box = element.getBoundingClientRect();
    return box.right > 0 && box.left < area.width && (fully
      ? box.top >= area.visibleTop - 1 && box.bottom <= area.visibleBottom + 1
      : Math.min(box.bottom, area.visibleBottom) - Math.max(box.top, area.visibleTop) >= Math.min(32, box.height));
  };
  const visibleCards = cards.filter(card => visible(card));
  const visiblePaths = paths.filter(path => visible(path));
  const focused = (elements: HTMLElement[]) => {
    const readable = elements.filter(element => {
      const box = element.getBoundingClientRect();
      const overlap = Math.min(box.bottom, area.visibleBottom) - Math.max(box.top, area.visibleTop);
      return overlap >= Math.min(box.height, area.visibleBottom - area.visibleTop) / 2;
    });
    return readable.find(element => element.contains(document.activeElement))
      ?? readable.find(element => element.dataset.spotlight === 'true')
      ?? readable.find(element => element.dataset.expanded === 'true');
  };
  const primary = sections.filter(item => visible(item.element)).sort((a, b) => {
    const overlap = (element: HTMLElement) => {
      const box = element.getBoundingClientRect();
      return Math.min(box.bottom, area.visibleBottom) - Math.max(box.top, area.visibleTop);
    };
    return overlap(b.element) - overlap(a.element);
  })[0];
  const selection = document.getSelection?.();
  const visibleContent = sections.flatMap(({ element, name }) =>
    visibleDetails(element, area).flatMap<NonNullable<ScreenReport['screen']['visibleContent']>[number]>(item => {
      const kind = item.dataset.screenKind;
      if (kind !== 'text' && kind !== 'fact' && kind !== 'source' && kind !== 'comparison') return [];
      const text = item.innerText.trim().slice(0, 600);
      if (!text) return [];
      let sourceIds: string[] | undefined;
      if (item.dataset.screenSourceIds) {
        try {
          const parsed: unknown = JSON.parse(item.dataset.screenSourceIds);
          if (Array.isArray(parsed)) sourceIds = parsed.filter((id): id is string => typeof id === 'string').map(id => id.slice(0, 120)).slice(0, 8);
        } catch { /* Ignore malformed attributes. */ }
      }
      const pathId = item.closest<HTMLElement>('[data-screen-path-id]')?.dataset.screenPathId
        ?? item.closest<HTMLElement>('[data-path-id]')?.dataset.pathId;
      const selected = selection && !selection.isCollapsed && item.contains(selection.anchorNode) && item.contains(selection.focusNode);
      return [{ section: name, kind, text, ...(sourceIds ? { sourceIds } : {}),
        ...(selected || item.contains(document.activeElement) ? { focused: true } : {}),
        ...(pathId && /^[a-f0-9-]{36}$/i.test(pathId) ? { pathId } : {}) }];
    })).slice(0, 20);
  const storyCatalogId = sections.find(item => item.name === 'stories')?.element.dataset.storyCatalogId;
  return {
    contextKey: screenContextKey(display), view: display?.view ?? 'stories', width: area.width, height: area.height,
    scrollY: Math.max(0, Math.round(window.scrollY)), atTop: window.scrollY <= 2,
    atBottom: window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2,
    hidden: document.visibilityState === 'hidden',
    ...(storyCatalogId ? { storyCatalogId, renderedStoryIds: cards.map(card => card.dataset.storyId!).slice(0, MAX_CURATED_STORIES) } : {}),
    visibleStoryIds: cards.filter(card => visible(card)).map(card => card.dataset.storyId!).slice(0, MAX_CURATED_STORIES),
    fullyVisibleStoryIds: cards.filter(card => visible(card, true)).map(card => card.dataset.storyId!).slice(0, MAX_CURATED_STORIES),
    visiblePathIds: paths.filter(path => visible(path)).map(path => path.dataset.pathId!).slice(0, 6),
    fullyVisiblePathIds: paths.filter(path => visible(path, true)).map(path => path.dataset.pathId!).slice(0, 6),
    focusedStoryId: focused(visibleCards)?.dataset.storyId ?? null,
    focusedPathId: focused(visiblePaths)?.dataset.pathId ?? null,
    primarySection: primary?.name ?? null,
    busy: document.querySelector('.exploration-section')?.getAttribute('aria-busy') === 'true',
    expandedPathIds: visiblePaths.filter(path => path.dataset.expanded === 'true').map(path => path.dataset.pathId!).slice(0, 6),
    visibleSections: sections.filter(item => visible(item.element)).map(item => item.name),
    availableSections: [...new Set(allSections.map(item => item.name))],
    visibleContent: limitVisibleContent(visibleContent),
  };
}

export async function handleScreenRequest(request: ScreenRequest, getDisplay: () => ExplorationDisplay | null, signal: AbortSignal): Promise<ScreenReport | null> {
  // Let React commit any display update immediately preceding the command.
  await new Promise(resolve => window.setTimeout(resolve, 40));
  if (signal.aborted) return null;
  const report = (outcome: ScreenReport['outcome']): ScreenReport => ({ requestId: request.requestId, outcome, screen: readScreen(getDisplay()) });
  if (screenContextKey(getDisplay()) !== request.contextKey) return report('view_changed');
  if (document.visibilityState === 'hidden') return report('hidden');
  if (request.detail) {
    const { section, phrase } = request.detail;
    const area = pageGeometry();
    const matches = contentElements().sections.filter(item => item.name === section)
      .flatMap(item => visibleDetails(item.element, area))
      .filter(item => item.innerText.trim().slice(0, 600).includes(phrase));
    if (matches.length !== 1) return report('section_unavailable');
    const target = matches[0];
    const highlight = target.animate({ backgroundColor: ['#36599480', '#36599480', 'transparent'], offset: [0, 0.8, 1] },
      { duration: 6500, id: 'voice-reference' });
    const cancel = () => highlight.cancel();
    signal.addEventListener('abort', cancel, { once: true });
    highlight.onfinish = highlight.oncancel = () => signal.removeEventListener('abort', cancel);
    return report('ok');
  }
  if (request.catalog || request.pathId) {
    // A current display reference is not proof that React has committed it.
    // Confirm the DOM's catalog marker, every card, and the first readable card.
    const catalog = request.catalog;
    let interrupted = false;
    const cancel = () => { interrupted = true; };
    const inputs = ['touchstart', 'wheel', 'pointerdown', 'keydown'] as const;
    inputs.forEach(event => window.addEventListener(event, cancel, { passive: true }));
    const deadline = performance.now() + 3_000;
    try {
      while (performance.now() < deadline) {
        if (signal.aborted) return null;
        if (interrupted) return report('interrupted');
        if (document.hidden) return report('hidden');
        if (screenContextKey(getDisplay()) !== request.contextKey || catalog && getDisplay()?.storyCatalogId !== catalog.id
          || request.pathId && getDisplay()?.spotlightPathId !== request.pathId) return report('view_changed');
        const screen = readScreen(getDisplay());
        const target = catalog ? contentElements().cards.find(card => card.dataset.storyId === catalog.storyIds[0])
          : contentElements().paths.find(path => path.dataset.pathId === request.pathId && path.dataset.spotlight === 'true');
        if ((catalog ? catalogScreenReady(screen, catalog) : pathScreenReady(screen, request.pathId!))
          && target && Number(getComputedStyle(target).opacity) >= 0.95) {
          return { requestId: request.requestId, outcome: 'ok', screen };
        }
        await new Promise(resolve => window.setTimeout(resolve, 40));
      }
      return report('section_unavailable');
    } finally {
      inputs.forEach(event => window.removeEventListener(event, cancel));
    }
  }
  if (!request.scroll) return report('ok');
  if (request.scroll.section) {
    window.dispatchEvent(new CustomEvent('news-section', { detail: request.scroll.section }));
    await new Promise(resolve => window.setTimeout(resolve, 80));
    if (signal.aborted) return null;
    if (screenContextKey(getDisplay()) !== request.contextKey) return report('view_changed');
  }
  // Cancel a delayed automatic spotlight scroll before honoring manual navigation.
  window.dispatchEvent(new Event('voice-scroll'));
  // Hover/spotlight collapse changes the document height. Let it settle before
  // native smooth scrolling, which browsers can cancel during a size change.
  let lastHeight = document.documentElement.scrollHeight;
  let stableHeight = 0;
  let movedManually = false;
  const cancelPreparation = () => { movedManually = true; };
  const preparationInputs = ['touchstart', 'wheel', 'pointerdown', 'keydown'] as const;
  preparationInputs.forEach(event => window.addEventListener(event, cancelPreparation, { passive: true }));
  try {
    for (let frame = 0; frame < 14 && stableHeight < 3; frame++) {
      await new Promise(resolve => window.setTimeout(resolve, 50));
      if (signal.aborted) return null;
      if (movedManually) return report('interrupted');
      if (document.hidden) return report('hidden');
      if (screenContextKey(getDisplay()) !== request.contextKey) return report('view_changed');
      const height = document.documentElement.scrollHeight;
      stableHeight = height === lastHeight ? stableHeight + 1 : 0;
      lastHeight = height;
    }
  } finally {
    preparationInputs.forEach(event => window.removeEventListener(event, cancelPreparation));
  }
  const { direction, section } = request.scroll;
  const area = pageGeometry();
  const { sections, cards } = contentElements();
  const step = Math.max(80, (area.bottom - area.top) * 0.85);
  const start = window.scrollY;
  let target = start;
  if (direction === 'top') target = 0;
  else if (direction === 'bottom') target = document.documentElement.scrollHeight;
  else if (direction === 'down' || direction === 'up') target += direction === 'down' ? step : -step;
  else {
    // A grid's next section is its next row. Other views use their semantic sections.
    const elements = getDisplay()?.view === 'exploration' ? sections.map(item => item.element) : cards;
    let destination: HTMLElement | undefined;
    if (direction === 'section') destination = sections.find(item => item.name === section)?.element;
    else if (direction === 'next_section') {
      const firstVisible = elements.find(element => element.getBoundingClientRect().bottom > area.top + 24);
      const currentTop = Math.max(area.top, firstVisible?.getBoundingClientRect().top ?? area.top);
      destination = elements.find(element => element.getBoundingClientRect().top > currentTop + 24);
    }
    else destination = elements.findLast(element => element.getBoundingClientRect().top < area.top - 24);
    if (direction === 'section' && !destination) return report('section_unavailable');
    target = destination ? start + destination.getBoundingClientRect().top - area.top : start + (direction === 'previous_section' ? -step : step);
  }
  target = Math.max(0, Math.min(target, document.documentElement.scrollHeight - window.innerHeight));
  if (Math.abs(target - start) < 2) return report('boundary');
  let interrupted = false;
  const interrupt = () => { interrupted = true; window.scrollTo({ top: window.scrollY, behavior: 'instant' }); };
  const inputEvents = ['touchstart', 'wheel', 'pointerdown', 'keydown'] as const;
  for (const event of inputEvents) window.addEventListener(event, interrupt, { passive: true, once: true });
  signal.addEventListener('abort', interrupt, { once: true });
  window.scrollTo({ top: target, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
  try {
    const began = performance.now();
    let stable = 0;
    let adjustments = 0;
    let previous = start;
    // Wait for the actual scroll before telling the model which cards are visible.
    while (!signal.aborted && !interrupted && performance.now() - began < 2500) {
      await new Promise(resolve => window.setTimeout(resolve, 50));
      if (screenContextKey(getDisplay()) !== request.contextKey) { interrupt(); return report('view_changed'); }
      if (document.hidden) { interrupt(); return report('hidden'); }
      stable = Math.abs(window.scrollY - previous) < 1 ? stable + 1 : 0;
      previous = window.scrollY;
      if (stable >= 3) {
        // Expanding cards can change document height during the glide. Recheck
        // explicit page boundaries after layout settles, with bounded corrections.
        const boundary = direction === 'bottom' ? document.documentElement.scrollHeight - window.innerHeight : direction === 'top' ? 0 : undefined;
        if (boundary !== undefined && Math.abs(window.scrollY - boundary) > 2 && adjustments < 2) {
          target = Math.max(0, boundary);
          window.scrollTo({ top: target, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
          adjustments++;
          stable = 0;
          continue;
        }
        break;
      }
    }
    if (signal.aborted) return null;
    return report(interrupted || Math.abs(window.scrollY - target) > 3 ? 'interrupted' : 'ok');
  } finally {
    for (const event of inputEvents) window.removeEventListener(event, interrupt);
    signal.removeEventListener('abort', interrupt);
  }
}


// Local observations keep the sideband aware after touch, scroll, resize and focus
// changes. They do not request model responses or persist screen history.
export function observeScreen(getDisplay: () => ExplorationDisplay | null, publish: (screen: ScreenReport['screen'], sequence: number) => Promise<unknown>, signal: AbortSignal) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = '';
  let sequence = 0;
  let publishing: Promise<void> | undefined;
  let failures = 0;
  const send = async (force = false) => {
    timer = undefined;
    if (signal.aborted) return;
    while (publishing) { await publishing.catch(() => {}); if (signal.aborted) return; }
    const screen = readScreen(getDisplay());
    const serialized = JSON.stringify(screen);
    if (!force && serialized === last) return;
    const operation = (async () => {
      const response = await publish(screen, ++sequence);
      if (response instanceof Response && !response.ok) throw new Error('Screen observation was rejected.');
      last = serialized;
      failures = 0;
    })();
    publishing = operation;
    try { await operation; }
    catch (error) {
      last = ''; // A forced report can fail even when the view hasn't changed.
      if (++failures <= 3) schedule(500 * failures);
      throw error;
    } finally { if (publishing === operation) publishing = undefined; }
  };
  const schedule = (delay = 200) => { if (!signal.aborted && !timer) timer = setTimeout(() => { void send().catch(() => {}); }, delay); };
  const mutations = new MutationObserver(() => schedule());
  const resize = new ResizeObserver(() => schedule());
  const main = document.querySelector('main');
  if (main) {
    mutations.observe(main, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-spotlight', 'data-expanded', 'aria-hidden', 'data-view', 'aria-busy', 'open'] });
    resize.observe(main);
    const dock = main.querySelector('.voice-stage');
    if (dock) resize.observe(dock);
    const dashboard = main.querySelector('.dashboard-stage');
    if (dashboard) resize.observe(dashboard);
  }
  const changed = () => schedule();
  window.addEventListener('scroll', changed, { passive: true });
  window.addEventListener('resize', changed);
  window.visualViewport?.addEventListener('resize', changed);
  document.addEventListener('visibilitychange', changed);
  document.addEventListener('focusin', changed);
  document.addEventListener('focusout', changed);
  document.addEventListener('toggle', changed, true);
  window.addEventListener('scrollend', changed);
  window.addEventListener('voice-layout', changed);
  const stop = () => {
    clearTimeout(timer); mutations.disconnect(); resize.disconnect();
    window.removeEventListener('scroll', changed); window.removeEventListener('resize', changed);
    window.visualViewport?.removeEventListener('resize', changed);
    document.removeEventListener('visibilitychange', changed);
    document.removeEventListener('focusin', changed); document.removeEventListener('focusout', changed);
    document.removeEventListener('toggle', changed, true); window.removeEventListener('scrollend', changed);
    window.removeEventListener('voice-layout', changed);
    signal.removeEventListener('abort', stop);
  };
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop(); else schedule();
  return { flush: async () => { clearTimeout(timer); timer = undefined; await send(true); } };
}
