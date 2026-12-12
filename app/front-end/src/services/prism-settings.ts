import { z } from 'zod';

export const prismSettingsSchema = z.object({
  speedMode: z.enum(['walking', 'cycling', 'transit', 'driving', 'custom']),
  customSpeed: z.number().finite().min(1).max(120),
  timeSlices: z.number().int().min(2).max(30),
  minActivityMinutes: z.number().finite().min(0).max(120),
  speedAdjustment: z.enum(['off', 'auto', 'manual']),
  speedFactor: z.number().finite().min(0.25).max(1.5),
});
