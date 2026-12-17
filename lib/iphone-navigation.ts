import type { ScrollArgs } from './screen-contracts';

type Navigation = { name: 'show_stories'; args: Record<string, never> } | { name: 'choose_story'; args: { number?: number } } | { name: 'scroll_page'; args: ScrollArgs };

// Only unambiguous, standalone imperatives get the fast path. Questions about a
// past action, negations and requests with a second task need the full context.
export function iphoneNavigation(transcript: string): Navigation | undefined {
  if (transcript.length > 240) return;
  // Transcription can retain an earlier sentence, breath markers and fillers.
  // Only consider a final standalone imperative and reject quoted speech.
  if (/["“”‘]/.test(transcript) || /\?.+\S/.test(transcript)) return;
  const parts = transcript.toLowerCase().replace(/\[(?:breath|sigh|inhale|exhale)\]/g, ' ')
    .replace(/[’]/g, "'").replace(/\?\s*$/, '').split(/[.!…]+/).map(part => part.trim()).filter(Boolean);
  if (parts.length > 1 && /\b(?:don'?t|do not|never|not|did you|did i|should i|whether|if|scroll|open|show|go back|take me|return)\b/.test(parts.slice(0, -1).join(' '))) return;
  const words = (parts.at(-1) ?? '').replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:you know|let's|lets|let us|okay|ok|all right|alright|yeah|yes|please|just|um|uh|can you|could you|would you|no i said|i said) )+/, '')
    .replace(/(?: please| i said)$/, '');
  const numberMatch = /^(?:open(?: up)?|go to|take me to|show(?: me)?) (?:the )?(?:(?:story|article|number) )?(#?[a-z0-9]+)(?: (?:story|article))?$/.exec(words);
  if (numberMatch) {
    const names = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
    const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
    const token = numberMatch[1].replace(/^#/, '');
    const number = /^\d{1,2}$/.test(token) ? Number(token) : Math.max(names.indexOf(token), ordinals.indexOf(token)) + 1;
    if (number >= 1 && number <= 20) return { name: 'choose_story', args: { number } };
  }
  if (/^open(?: up)? (?:it|this|that|this one|that one|the story|the article|this story|that story|this article|that article)$/.test(words)) {
    return { name: 'choose_story', args: {} };
  }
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
