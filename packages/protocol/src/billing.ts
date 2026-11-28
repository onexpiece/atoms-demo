import { z } from 'zod';
import { planSchema } from './auth.js';
import { QUOTA_PER_CREDIT } from './wallet.js';

export type Plan = z.infer<typeof planSchema>;

export interface PlanEntitlements {
  concurrency: number;
  daily_free_quota: number;
  monthly_price_cny: number;
}

export const PLAN_CATALOG: Record<z.infer<typeof planSchema>, PlanEntitlements> = {
  free: { concurrency: 1, daily_free_quota: 100 * QUOTA_PER_CREDIT, monthly_price_cny: 0 },
  pro: { concurrency: 2, daily_free_quota: 300 * QUOTA_PER_CREDIT, monthly_price_cny: 99 },
  max: { concurrency: 4, daily_free_quota: 1000 * QUOTA_PER_CREDIT, monthly_price_cny: 399 }
};

export const planCatalogEntrySchema = z.object({
  plan: planSchema,
  concurrency: z.number().int(),
  daily_free_quota: z.number().int(),
  monthly_price_cny: z.number()
});

export const upgradeInputSchema = z.object({ plan: z.enum(['pro', 'max']) });

export const UPGRADE_BONUS_QUOTA = 10 * QUOTA_PER_CREDIT;