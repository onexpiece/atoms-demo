import { z } from 'zod';

/** 积分最小单位：1 credit = 1e5 quota（对齐 atoms 整数账本） */
export const QUOTA_PER_CREDIT = 100000;

export const walletSchema = z.object({
  balance_quota: z.number().int(),
  daily_free_quota: z.number().int(),
  reset_at: z.string()
});
export type Wallet = z.infer<typeof walletSchema>;

export const ledgerEntrySchema = z.object({
  id: z.number().int(),
  delta_quota: z.number().int(),
  reason: z.string(),
  chat_id: z.string().nullable(),
  round_id: z.number().int().nullable(),
  ref_message_id: z.number().int().nullable(),
  created_at: z.string()
});
export type LedgerEntry = z.infer<typeof ledgerEntrySchema>;

export function quotaToCredits(quota: number): number {
  return quota / QUOTA_PER_CREDIT;
}