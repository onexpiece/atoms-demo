import { z } from 'zod';

export const serviceStatusSchema = z.object({
  name: z.string(),
  kind: z.enum(['service', 'datastore', 'edge', 'sandbox-pool']),
  up: z.boolean(),
  uptime_sec: z.number().nullable(),
  version: z.string().nullable(),
  cpu_pct: z.number().nullable(),
  mem_mb: z.number().nullable(),
  restarts: z.number().int().nullable(),
  detail: z.record(z.unknown())
});

export const monitoringOverviewSchema = z.object({
  services: z.array(serviceStatusSchema),
  queue: z.object({
    waiting: z.number().int(),
    active: z.number().int(),
    delayed: z.number().int(),
    failed: z.number().int()
  }),
  sandboxes: z.object({
    running: z.number().int(),
    sleeping: z.number().int(),
    creating: z.number().int()
  }),
  rounds_active: z.number().int(),
  socket_connections: z.number().int(),
  ts: z.number()
});
export type MonitoringOverview = z.infer<typeof monitoringOverviewSchema>;
export type ServiceStatus = z.infer<typeof serviceStatusSchema>;

export const seriesQuerySchema = z.object({
  metric: z.string().min(1).max(128),
  range: z.enum(['15m', '1h', '6h', '24h']).default('1h')
});