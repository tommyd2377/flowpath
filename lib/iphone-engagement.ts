export type IPhoneEngagement = 'stay' | 'deeper' | 'sources' | 'unspecified';

const stopWords = new Set(['about', 'after', 'amid', 'and', 'are', 'but', 'for', 'from', 'has',
  'have', 'into', 'its', 'more', 'over', 'says', 'that', 'the', 'their', 'this', 'was', 'were',
  'what', 'when', 'where', 'which', 'with', 'would', 'your']);

const normalize = (utterance: string) => utterance.toLowerCase().replace(/[’]/g, "'")
  .replace(/[^a-z0-9'\s]/g, ' ').replace(/\s+/g, ' ').trim();

const briefRequest = /\b(?:(?:quick|brief|short|simple) (?:summary|overview|recap|version|headline)|(?:don't|do not|no need to|without) (?:go(?:ing)?|dig(?:ging)?|div(?:e|ing)) (?:any )?deeper)\b/;
const followUp = /^(?:(?:please|can you|could you|would you|let's|okay|so) )*(?:tell me more|(?:go|dig|dive) (?:a (?:bit|little) )?deeper|look it up|elaborate|explain further|give me more (?:context|details)|what (?:could|might|will) happen next|what are the (?:broader )?(?:implications|consequences))(?: please)?$/;

// Decide how much reasoning this question needs independently of whether
// the listener wants to change screens. Never classify prior turns or tool text.
export function isDeepStoryQuestion(utterance: string): boolean {
  const text = normalize(utterance);
  if (briefRequest.test(text) || /\b(?:don't|do not|never|stop|no need to) (?:research|search|look|explain|compare|investigate|tell me more)\b/.test(text)) return false;
  if (/\b(?:on (?:my|the) screen|how (?:do|can) i (?:open|close|use|scroll|change)|why (?:did you|aren't you|won't you))\b/.test(text)) return false;
  return followUp.test(text)
    || /\b(?:deeper|deep dive|in depth|details?|context|background|elaborate|explain|analy[sz]e|analysis|walk me through|break (?:it|this|that) down|tell me more|learn more|more (?:about|information)|dig (?:in|into))\b/.test(text)
    || /\b(?:what if|what (?:caused|triggered|led to|drove)|what happens (?:if|next)|what's (?:next|at stake)|what is at stake|how likely|scenarios?|possible outcomes?|long term|root causes?)\b/.test(text)
    || /\b(?:why|how (?:did|does|do|will|would|can|could|might|has|have)|what (?:does|would|could|might) .+ mean|what (?:could|might|will) happen|impact|implications?|consequences?|affect|effects?|outlook|risks?|trade offs?)\b/.test(text)
    || /\b(?:compar(?:e|ed|ing|ison)|differ(?:s|ence|ences)?|versus|vs|year (?:over|by) year|research|investigate|search|look (?:up|(?:this|that|it) up)|find out|fact check|verify)\b/.test(text);
}

export function mentionsHeadline(utterance: string, headlineTitle: string): boolean {
  const titleWords = [...new Set((headlineTitle.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter(word => word.length >= 4 && !stopWords.has(word)))];
  const words = new Set(utterance.toLowerCase().match(/[a-z0-9]+/g) ?? []);
  const titleMatches = titleWords.filter(word => words.has(word)).length;
  return titleMatches >= 2 || titleWords.length === 1 && titleMatches === 1;
}

/** Recognize explicit engagement with the currently focused headline.
 * Ambiguous requests remain with the regular conversation handler. */
export function iphoneEngagement(utterance: string, headlineTitle?: string): IPhoneEngagement {
  const text = normalize(utterance);
  if (!text) return 'unspecified';
  if (/\b(?:don't|do not|never|without|stop|avoid)\s+(?:automatically\s+)?(?:open(?:ing)?|switch(?:ing)?|show(?:ing)?|mov(?:e|ing)|look(?:ing)? up|research(?:ing)?|search(?:ing)?|dig(?:ging)?)\b/.test(text)
      || /\b(?:don't|do not|never) look (?:it|this|that) up\b/.test(text)
      || /\b(?:stay|keep (?:me|us)) (?:right )?(?:here|on (?:this|the) (?:list|screen|headlines))\b/.test(text)
      || briefRequest.test(text)
      || /\b(?:more|other|next|additional) (?:news |main )?(?:headlines|stories|articles)\b/.test(text)) return 'stay';
  if (!headlineTitle?.trim()) return 'unspecified';

  const refersToStory = /\b(?:this|that|the|current|highlighted|selected) (?:news )?(?:story|article|headline|report|issue|topic)\b/.test(text)
    || /\b(?:it|its)\b/.test(text)
    || /\b(?:this|that|these|those)\b(?!\s+(?:week|month|year|morning|evening|afternoon|day|hour|time|decade|weekend)\b)/.test(text);
  const refersToTitle = mentionsHeadline(text, headlineTitle);
  const sources = /\b(?:sources?|citations?|reporting|reports|references)\b/.test(text)
    && /\b(?:show|see|read|what|which|where|find|open|check|look|list|give|tell)\b/.test(text);
  const attribution = /\b(?:who (?:reported|reported on|wrote|published|said) (?:this|that|it)|where (?:did|does) (?:you|that|this) (?:get|come from|find)|where did you get that)\b/.test(text);
  if ((sources && (refersToStory || refersToTitle || /^(?:show|see|open|check|list) (?:me )?(?:the |your )?(?:sources|citations|references)$/.test(text))) || attribution) return 'sources';
  if (followUp.test(text) || ((refersToStory || refersToTitle)
      && (isDeepStoryQuestion(text) || /\bhow\b/.test(text)))) return 'deeper';
  return 'unspecified';
}
