import { z } from 'zod';
import { MAX_CURATED_STORIES } from './story-contracts';

export const BriefingGuidanceSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('interview'), autoSave: z.boolean().optional() }).strict(),
  z.object({ mode: z.literal('personalized'), depth: z.enum(['quick', 'balanced', 'deep']),
    minutes: z.number().int().min(1).max(30),
    order: z.array(z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/)).max(MAX_CURATED_STORIES)
      .refine(values => new Set(values).size === values.length),
  }).strict(),
]);
export type BriefingGuidance = z.infer<typeof BriefingGuidanceSchema>;
