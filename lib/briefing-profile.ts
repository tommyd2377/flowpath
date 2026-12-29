import { z } from 'zod';
import { MAX_CURATED_STORIES, type CuratedStory } from './story-contracts';
import type { BriefingGuidance } from './briefing-guidance';

export const BriefingProfileSchema = z.object({
  name: z.string().max(80).default(''), background: z.string().max(240).default(''),
  region: z.string().max(120).default(''), interests: z.array(z.string().min(1).max(80)).max(12).default([]),
  depth: z.enum(['quick', 'balanced', 'deep']).default('balanced'),
  minutes: z.number().int().min(1).max(30).default(5), perspective: z.string().max(240).default(''),
}).strict();
export type BriefingProfile = z.infer<typeof BriefingProfileSchema>;
export const PROFILE_KEY = 'flowpath.news.briefing';

export function loadBriefingProfile(): BriefingProfile | null {
  try { const parsed = BriefingProfileSchema.safeParse(JSON.parse(localStorage.getItem(PROFILE_KEY) ?? 'null')); return parsed.success ? parsed.data : null; }
  catch { return null; }
}

// Keep this deterministic, device-local matching in sync with BriefingProfile.swift.
const excluded = new Set('about their there which would could should people understand things news stories world today want more work interested interest like with from that this have live living based city region'.split(' '));
const topicFamilies = [
  'actor acting film films filmmaker cinema movie movies theater theatre entertainment streaming hollywood',
  'artist art arts museum museums gallery galleries cultural culture',
  'musician music musicians concert concerts recording orchestra',
  'teacher teachers teaching education school schools classroom student students university college',
  'doctor doctors nurse nurses nursing physician medical medicine healthcare hospital hospitals patient patients',
  'developer developers programmer programming coding software technology tech computing cybersecurity ai',
  'scientist scientists science scientific research researcher researchers laboratory discovery',
  'engineer engineers engineering infrastructure construction transit transportation',
  'lawyer lawyers attorney attorneys legal law court courts judicial litigation',
  'entrepreneur entrepreneurs business startup startups retail commerce',
  'finance financial banking banker banks economy economic markets investment investor investors',
  'housing rent rents rental renter renters mortgage mortgages property realtor realtors',
  'climate environment environmental renewable renewables energy solar wind emissions',
  'journalist journalists journalism media newspaper newspapers publishing publisher publishers',
  'chef chefs cooking restaurant restaurants food agriculture farming farmer farmers',
].map(family => family.split(' '));
const metroAliases = [
  ['nyc', 'new york', 'new york city', 'brooklyn', 'queens', 'manhattan', 'bronx', 'staten island'],
  ['san francisco', 'sf', 'bay area', 'oakland', 'san jose'],
  ['los angeles', 'hollywood', 'long beach'],
  ['washington dc', 'washington d c', 'district of columbia'],
  ['boston', 'cambridge massachusetts'],
];
const normalized = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const contains = (text: string, phrase: string) => (` ${text} `).includes(` ${normalized(phrase)} `);
const terms = (text: string) => new Set(normalized(text).split(' ').filter(word => (word.length >= 4 || ['ai', 'vr', 'ux'].includes(word)) && !excluded.has(word)));

function affinity(preference: string, content: string) {
  const direct = [...terms(preference)].filter(word => contains(content, word)).length;
  const related = topicFamilies.filter(family => family.some(word => contains(normalized(preference), word)) && family.some(word => contains(content, word))).length;
  return Math.min(3, direct * 2 + related);
}

function localMatch(region: string, content: string) {
  // Match whole place names, never individual words such as "new" or "north".
  const places = region.split(/[,;]+/).map(normalized).filter(place => place.length >= 3);
  const aliases = metroAliases.filter(group => group.some(place => places.some(value => contains(value, place))));
  return [...places, ...aliases.flat().filter(place => place.length >= 3)].some(place => contains(content, place));
}

export function orderBriefing<T extends Pick<CuratedStory, 'id' | 'title' | 'summary' | 'whyItMatters'>>(stories: T[], profile: BriefingProfile | null): T[] {
  if (!profile) return stories;
  const score = (story: T) => {
    const content = normalized([story.title, story.summary, story.whyItMatters].join(' '));
    return (localMatch(profile.region, content) ? 24 : 0)
      + affinity(profile.interests.join(' '), content) * 4
      + affinity(profile.background, content) * 3
      + affinity(profile.perspective, content);
  };
  return [...stories.slice(0, 3), ...stories.slice(3).map((story, index) => ({ story, index, score: score(story) }))
    .sort((a, b) => b.score - a.score || a.index - b.index).map(item => item.story)];
}

export function briefingGuidance(profile: BriefingProfile | null, stories: { id: string }[]): BriefingGuidance | undefined {
  return profile ? { mode: 'personalized', depth: profile.depth, minutes: profile.minutes,
    order: [...new Set(stories.map(story => story.id).filter(id => /^[a-zA-Z0-9_-]{1,64}$/.test(id)))].slice(0, MAX_CURATED_STORIES) } : undefined;
}
