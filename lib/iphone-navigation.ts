import type { ScrollArgs } from './screen-contracts';
import { MAX_CURATED_STORIES } from './story-contracts';

const numberToken = '#?(?:twenty(?:[- ](?:one|two|three|four|five|six|seven|eight|nine|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth))?|[a-z0-9]+)';

// Spoken requests to hear headlines need a substantive answer after any
// navigation, even when the model omits continueDiscussion.
export function wantsMoreHeadlines(transcript: string): boolean {
  const words = transcript.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9' ]/g, ' ').replace(/\s+/g, ' ');
  if (/\b(?:let me|by myself|on my own|don't|do not|stop|no more)\b/.test(words)) return false;
  return (/^(?:more|next|other) (?:headlines|stories|articles)(?: please)?$/.test(words.trim())
    || /\b(?:tell|give|read|say|hear|talk|what are|what's)\b/.test(words))
    && /\b(?:more|other|next|another|couple)\b/.test(words)
    && /\b(?:headlines|stories|articles)\b/.test(words);
}

// Reuse the same numbered-story vocabulary for questions and direct commands.
export function storyReference(text: string) {
  const matches = [...text.toLowerCase().matchAll(new RegExp(`\\b(?:(?:story|article|headline) (?:number )?(${numberToken})|(${numberToken})(?= (?:story|article|headline)\\b))\\b`, 'g'))];
  const numbers = matches.flatMap(match => {
    const command = iphoneNavigation('open story ' + (match[1] ?? match[2]));
    return command?.name === 'choose_story' && command.args.number ? [command.args.number] : [];
  });
  return numbers.length === 1 ? numbers[0] : undefined;
}

type Navigation = { name: 'show_stories' | 'return_to_story' | 'browse' | 'go_back'; args: Record<string, never> } | { name: 'choose_story'; args: { number?: number } } | { name: 'scroll_page'; args: ScrollArgs };

// Match the whole utterance. A greeting followed by a new task must still
// interrupt the previous answer. Ignore punctuation split across turns.
export function voiceCheckIn(transcript: string, working: boolean) {
  const text = transcript.toLowerCase().replace(/’/g, "'").replace(/\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9']+/g, ' ').trim().replace(/^(?:(?:and|um|uh|well|hey|hello|okay|or|so) (?!there$))+/, '');
  if (/^(?:hi|hey|hello|(?:hi|hey|hello) there|are you (?:still )?(?:here|there|listening|working)|can you (?:still )?hear me|did you hear me|did you (?:just )?(?:completely )?stop(?: working)?(?: now)?)$/.test(text)) return true;
  if (/^(?:are you (?:here|there) )?(?:i can'?t hear you|(?:(?:i'm|i am) not [a-z]+ ){0,2}(?:i'm|i am) not hearing (?:anything|from you|you))$/.test(text)) return true;
  if (!working) return false;
  const status = text.replace(/^(?:i'm|i am) (?:still )?waiting(?: for you)?\b\s*/, '');
  return (!status && !!text) || /^(?:what did you (?:find(?: out)?|learn)|any (?:news|updates?|results?)|are you (?:still )?(?:looking|searching|checking)(?: (?:it up|on that))?|how(?:'s| is) (?:it|that) going)$/.test(status);
}

// A complete, unanswered news question can use the ordinary analyst once
// when Live never delegates. Don't infer a task from noises or backchannels.
export function unansweredRequest(transcript: string) {
  const text = transcript.toLowerCase().replace(/\[[^\]]*\]/g, ' ').replace(/[’]/g, "'")
    .replace(/[^a-z0-9']+/g, ' ').trim().replace(/^(?:(?:and|um|uh|well|hey|okay|so|please|all right) )+/, '');
  if (/^(?:(?:go|dig|dive) (?:a (?:bit|little) )?deeper|tell me more|elaborate|explain further)(?: please)?$/.test(text)) return true;
  return text.length >= 12 && !/\b(?:don't|do not|never|stop|cancel|are you there|did you hear me|go back|scroll|take me back)\b/.test(text)
    && /^(?:what(?:'s| are| is| did| does| do| will| happened| was| were)|when|why|where|who|how|explain|compare|tell me|give me|look up|search for|can you|could you|would you|i (?:want to|wanna) (?:understand|know))\s+\S/.test(text);
}

// Only unambiguous, standalone imperatives get the fast path. Questions about a
// past action, negations and requests with a second task need the full context.
export function iphoneNavigation(transcript: string): Navigation | undefined {
  if (transcript.length > 240) return;
  // An acknowledgment question can precede an explicit correction. Other
  // questions and earlier actions remain subject to the compound guard.
  transcript = transcript.replace(/^[\s.?!…]+/, '').replace(/^did you hear me\?\s*(?=(?:i said|i meant)\b)/i, '')
    .replace(/^(?:oh[, ]+)?what happened\?\s*(?=(?:can|could|would) you go back\??\s*$)/i, '');
  // Transcription can retain an earlier sentence, breath markers and fillers.
  // Only consider a final standalone imperative and reject quoted speech.
  if (/["“”‘]/.test(transcript) || /\?.+\S/.test(transcript)) return;
  const parts = transcript.toLowerCase().replace(/\[(?:breath|sigh|inhale|exhale)\]/g, ' ')
    .replace(/[’]/g, "'").replace(/\?\s*$/, '').split(/[.!…]+/).map(part => part.trim()).filter(Boolean);
  if (parts.length > 1 && /\b(?:don'?t|do not|never|not|did you|did i|should i|whether|if|scroll|open|show|go back|take me|return)\b/.test(parts.slice(0, -1).join(' '))) return;
  const words = (parts.at(-1) ?? '').replace(/[,]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:you know|let's|lets|let us|okay|ok|all right|alright|hey|yeah|yes|please|just|at least|um|uh|wait|can you|could you|would you|no i said|i said|no i meant|i meant) )+/, '')
    .replace(/^let me (?=go back\b)/, '')
    .replace(/(?: please| i said)$/, '');
  if (/^(?:(?:go |take me |bring me |get me |switch |scroll )?back to|return to|switch to) (?:the |that )?(?:main |original |previous |last )?(?:story|article)(?: we were (?:just )?(?:reading|looking at|talking about))?$/.test(words)
    || /^(?:(?:bring|put|get) it back(?: (?:up|on (?:the |my )?screen))?|(?:show(?: me)?|bring up|reopen) (?:the |that )?(?:original|main|previous|last) (?:article|story))$/.test(words)) {
    return { name: 'return_to_story', args: {} };
  }
  if (/^(?:let me|i(?:'d like| want) to|i'll) (?:just )?(?:read|browse|look (?:around|through|at)|scroll through)(?: (?:some |the |all |other |these |more )*(?:articles|stories|headlines|list|briefing))?(?: (?:on my own|by myself|for myself|in peace|for a (?:minute|bit)|before i (?:pick|choose) one))*$/.test(words)) {
    return { name: 'browse', args: {} };
  }
  const numberMatch = new RegExp(`^(?:open(?: up)?|go to|take me to|show(?: me)?) (?:the )?(?:(?:story|article|number) )?(${numberToken})(?: (?:story|article))?$`).exec(words);
  if (numberMatch) {
    const names = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty'];
    const ordinals = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth', 'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth'];
    names.push(...names.slice(0, 9).map(name => 'twenty ' + name), 'thirty');
    ordinals.push(...ordinals.slice(0, 9).map(name => 'twenty ' + name), 'thirtieth');
    const token = numberMatch[1].replace(/^#/, '').replace(/-/g, ' ');
    const number = /^\d{1,2}$/.test(token) ? Number(token) : Math.max(names.indexOf(token), ordinals.indexOf(token)) + 1;
    if (number >= 1 && number <= MAX_CURATED_STORIES) return { name: 'choose_story', args: { number } };
  }
  if (/^open(?: up)? (?:it|this|that|this one|that one|the story|the article|this story|that story|this article|that article)$/.test(words)
    || /^(?:(?:bring|pull) (?:it|that|this) up|show me (?:the |that )(?:story|article))$/.test(words)) {
    return { name: 'choose_story', args: {} };
  }
  if (/^(?:go back|take me back|back)$/.test(words)) return { name: 'go_back', args: {} };
  if (/^(?:go back |back )?(?:(?:go |take me |bring me |get me )?back to |(?:return|go|take me) to |show (?:me )?)(?:all )?(?:the )?(?:main |news )?(?:articles|stories|headlines|briefing|story list|article list|list of (?:articles|stories))$/.test(words)
    || /^(?:all stories|all articles|back to the list)$/.test(words)) {
    return { name: 'show_stories', args: {} };
  }
  const page = /^(?:scroll|page|move|go) (?:back )?(down|up)(?: (?:a bit|a little|some more|further|farther|more|again|another page|one page))?$/.exec(words);
  if (page || /^(?:no )?scroll (?:down )?(?:further|farther|more)$/.test(words)) {
    return { name: 'scroll_page', args: { direction: page?.[1] === 'up' ? 'up' : 'down' } };
  }
  const edge = /^(?:scroll|go|take me|jump)(?: back)?(?: up| down)?(?: all the way)?(?: to)?(?: the)? (top|bottom)(?: of the (?:page|story|article|list))?$/.exec(words);
  if (edge) return { name: 'scroll_page', args: { direction: edge[1] === 'top' ? 'top' : 'bottom' } };
  if (/^(?:show(?: me)?|(?:can i )?see|open|scroll to|go to|take me to)(?: the| your)? (?:sources|reporting and sources)$/.test(words)) {
    return { name: 'scroll_page', args: { direction: 'section', section: 'EvidencePanel' } };
  }
  if (/^(?:(?:go|scroll) to (?:the )?)?(?:next|previous) section$/.test(words)) {
    return { name: 'scroll_page', args: { direction: words.includes('next') ? 'next_section' : 'previous_section' } };
  }
}
