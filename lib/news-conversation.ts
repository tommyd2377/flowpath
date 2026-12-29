import { VoiceContinuationSchema, type VoiceContinuation } from './voice-continuation';
import type { ExplorationDisplay } from './visual-contracts';

// Signaling metadata passes through Headers before becoming a JSON body/frame.
// Escape Unicode so ordinary punctuation and non-Latin speech survive ByteString.
export function continuationHeader(value: VoiceContinuation) {
  return JSON.stringify(value).replace(/[\u007f-\uffff]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
}

export function appendConversation(history: VoiceContinuation['history'], role: 'user' | 'assistant', delta: string) {
  if (!delta) return history;
  const next = history.map(item => ({ ...item }));
  const previous = next.at(-1)?.role === role ? next.pop()!.text : '';
  next.push({ role, text: Array.from(previous + delta).slice(-800).join('') });
  while (next.length > 8 || new TextEncoder().encode(next.map(item => item.text).join('')).length > 6400) next.shift();
  return next;
}

export function conversationContinuation(history: VoiceContinuation['history'], focusedStoryId: string | undefined, display: ExplorationDisplay | null): VoiceContinuation {
  const candidate: VoiceContinuation = { history, resume: true, ...(focusedStoryId ? { focusedStoryId } : {}) };
  if (display?.headline && (display.insight || display.research)) {
    const answer = { storyId: display.headline.id, ...(display.insight ? { insight: display.insight } : {}), ...(display.research ? { research: display.research } : {}) };
    if (new TextEncoder().encode(JSON.stringify(answer)).length <= 12_000) candidate.answer = answer;
  }
  const parsed = VoiceContinuationSchema.safeParse(candidate);
  return parsed.success ? parsed.data : { history: [], resume: true };
}
