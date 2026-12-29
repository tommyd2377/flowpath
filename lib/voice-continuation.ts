import { z } from 'zod';
import { InsightSchema, ResearchDisplaySchema } from './visual-contracts';

const storyId = z.string().regex(/^[a-zA-Z0-9_-]{8,64}$/);
export const VoiceContinuationSchema = z.object({
  history: z.array(z.object({
    role: z.enum(['user', 'assistant']),
    text: z.string().min(1).max(1600),
  }).strict()).max(8),
  resume: z.literal(true).optional(),
  focusedStoryId: storyId.optional(),
  answer: z.object({
    storyId,
    insight: InsightSchema.optional(),
    research: ResearchDisplaySchema.optional(),
  }).strict().refine(value => new TextEncoder().encode(JSON.stringify(value)).length <= 12_000).optional(),
}).strict().refine(value => new TextEncoder().encode(value.history.map(item => item.text).join('')).length <= 6400);

export type VoiceContinuation = z.infer<typeof VoiceContinuationSchema>;
