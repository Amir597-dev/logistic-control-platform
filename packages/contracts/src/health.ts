import { z } from 'zod';

export const LivenessSchema = z.object({
  status: z.literal('ok'),
  release: z.string(),
  uptimeSeconds: z.number().int().nonnegative(),
});
export type Liveness = z.infer<typeof LivenessSchema>;

export const HealthCheckStatusSchema = z.enum(['ok', 'failed']);

export const ReadinessSchema = z.object({
  status: z.enum(['ready', 'not_ready']),
  release: z.string(),
  checks: z.object({
    database: HealthCheckStatusSchema,
    migrations: HealthCheckStatusSchema,
    storage: HealthCheckStatusSchema,
  }),
});
export type Readiness = z.infer<typeof ReadinessSchema>;
