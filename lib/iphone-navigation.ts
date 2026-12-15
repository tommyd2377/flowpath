import type { ScrollArgs } from './screen-contracts';

type Navigation = { name: 'show_stories'; args: Record<string, never> } | { name: 'scroll_page'; args: ScrollArgs };

// Only unambiguous, standalone imperatives get the fast path. Questions about a
// past action, negations and requests with a second task need the full context.
export function iphoneNavigation(transcript: string): Navigation | undefined {
  if (transcript.length > 240) return;
  const words = transcript.toLowerCase().replace(/[.,!?…]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:okay|ok|hey|please|um|uh|can you|could you|would you) )+/, '')
    .replace(/ please$/, '');
  if (/^(?:go back |back )?(?:(?:go |take me |bring me |get me )?back to |(?:return|go|take me) to |show (?:me )?)(?:all )?(?:the )?(?:news )?(?:articles|stories|headlines|briefing|story list|article list|list of (?:articles|stories))$/.test(words)
    || /^(?:go back|take me back|back|all stories|all articles|back to the list)$/.test(words)) {
    return { name: 'show_stories', args: {} };
  }
  const page = /^(?:scroll|page|move|go) (down|up)(?: (?:a bit|a little|some more|further|farther|more|again|another page|one page))?$/.exec(words);
  if (page || /^(?:no )?scroll (?:down )?(?:further|farther|more)$/.test(words)) {
    return { name: 'scroll_page', args: { direction: page?.[1] === 'up' ? 'up' : 'down' } };
  }
  const edge = /^(?:scroll|go|take me|jump)(?: back)?(?: all the way)?(?: to)?(?: the)? (top|bottom)(?: of the (?:page|story|article|list))?$/.exec(words);
  if (edge) return { name: 'scroll_page', args: { direction: edge[1] === 'top' ? 'top' : 'bottom' } };
  if (/^(?:show(?: me)?|open|scroll to|go to|take me to)(?: the)? (?:sources|reporting and sources)$/.test(words)) {
    return { name: 'scroll_page', args: { direction: 'section', section: 'EvidencePanel' } };
  }
  if (/^(?:(?:go|scroll) to (?:the )?)?(?:next|previous) section$/.test(words)) {
    return { name: 'scroll_page', args: { direction: words.includes('next') ? 'next_section' : 'previous_section' } };
  }
}
