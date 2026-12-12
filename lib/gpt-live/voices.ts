export const NEWS_VOICES = [
  { id: 'marin', name: 'Marin', label: 'Default' },
  { id: 'gleam', name: 'Gleam', label: 'North American' },
  { id: 'meridian', name: 'Meridian', label: 'North American' },
  { id: 'halo', name: 'Halo', label: 'British' },
  { id: 'vesper', name: 'Vesper', label: 'British' },
  { id: 'willow', name: 'Willow', label: 'Irish' },
  { id: 'stone', name: 'Stone', label: 'Irish' },
] as const;

export type NewsVoice = typeof NEWS_VOICES[number]['id'];
export const DEFAULT_VOICE = NEWS_VOICES[0].id;
export function isNewsVoice(value: unknown): value is NewsVoice {
  return NEWS_VOICES.some(voice => voice.id === value);
}
