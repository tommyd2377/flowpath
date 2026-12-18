export type IPhoneEngagement = 'stay' | 'deeper' | 'sources' | 'unspecified';

const stopWords = new Set(['about', 'after', 'amid', 'and', 'are', 'but', 'for', 'from', 'has',
  'have', 'into', 'its', 'more', 'over', 'says', 'that', 'the', 'their', 'this', 'was', 'were',
  'what', 'when', 'where', 'which', 'with', 'would', 'your']);

/** Recognize explicit engagement with the currently focused headline.
 * Ambiguous requests remain with the regular conversation handler. */
export function iphoneEngagement(utterance: string, headlineTitle?: string): IPhoneEngagement {
  const text = utterance.toLowerCase().replace(/[’]/g, "'").replace(/[^a-z0-9'\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return 'unspecified';
  if (/\b(?:don't|do not|never|without|stop|avoid)\s+(?:automatically\s+)?(?:open(?:ing)?|switch(?:ing)?|show(?:ing)?|mov(?:e|ing)|look(?:ing)? up|research(?:ing)?|search(?:ing)?|dig(?:ging)?)\b/.test(text)
      || /\b(?:don't|do not|never) look (?:it|this|that) up\b/.test(text)
      || /\b(?:stay|keep (?:me|us)) (?:right )?(?:here|on (?:this|the) (?:list|screen|headlines))\b/.test(text)
      || /\b(?:quick|brief|short) (?:summary|overview|headline)\b/.test(text)
      || /\b(?:more|other|next|additional) (?:news |main )?(?:headlines|stories|articles)\b/.test(text)) return 'stay';
  if (!headlineTitle?.trim()) return 'unspecified';

  const refersToStory = /\b(?:this|that|the|current|highlighted|selected) (?:news )?(?:story|article|headline|report|issue|topic)\b/.test(text)
    || /\b(?:it|its)\b/.test(text)
    || /\b(?:this|that|these|those)\b(?!\s+(?:week|month|year|morning|evening|afternoon|day|hour|time|decade|weekend)\b)/.test(text);
  const titleWords = [...new Set((headlineTitle.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter(word => word.length >= 4 && !stopWords.has(word)))];
  const words = new Set(text.match(/[a-z0-9]+/g) ?? []);
  const titleMatches = titleWords.filter(word => words.has(word)).length;
  const refersToTitle = titleMatches >= 2 || titleWords.length === 1 && titleMatches === 1;
  const sources = /\b(?:sources?|citations?|reporting|reports|references)\b/.test(text)
    && /\b(?:show|see|read|what|which|where|find|open|check|look|list|give|tell)\b/.test(text);
  const attribution = /\b(?:who (?:reported|reported on|wrote|published|said) (?:this|that|it)|where (?:did|does) (?:you|that|this) (?:get|come from|find)|where did you get that)\b/.test(text);
  if ((sources && (refersToStory || refersToTitle || /^(?:show|see|open|check|list) (?:me )?(?:the |your )?(?:sources|citations|references)$/.test(text))) || attribution) return 'sources';
  const deep = /\b(?:why|how|explain|elaborate|details?|context|background|compare|comparison|impact|implications?|consequences?|research|investigate|search|look up|find out|learn more|dig (?:in|into|deeper)|more (?:about|information|details|context))\b/.test(text);
  if (((deep || /\b(?:go deeper|tell me more|look (?:this|that|it) up)\b/.test(text)) && (refersToStory || refersToTitle))
      || /^(?:(?:please|can you|could you) )*(?:tell me more|go deeper|look it up|elaborate|explain further|give me more context)$/.test(text)) return 'deeper';
  return 'unspecified';
}
