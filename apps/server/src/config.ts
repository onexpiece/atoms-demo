import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(8080),
  OPS_PORT: z.coerce.number().default(9090),
  PUBLIC_BASE_URL: z.string().url().default('http://localhost'),
  DATABASE_URL: z.string().default('postgres://app_user:CHANGE_ME@localhost:5432/atoms'),
  DATABASE_ADMIN_URL: z.string().default('postgres://app_admin:CHANGE_ME@localhost:5432/atoms'),
  DATABASE_MIGRATOR_URL: z.string().default('postgres://migrator:CHANGE_ME@localhost:5432/atoms'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-0123456789'),
  JWT_TTL_SEC: z.coerce.number().default(60 * 60 * 24 * 7),
  LLM_BASE_URL: z.string().url().default('https://dashscope.aliyuncs.com/compatible-mode/v1'),
  LLM_API_KEY: z.string().default(''),
  LLM_DEFAULT_MODEL: z.string().default('qwen-max'),
  LLM_ENGINEER_MODEL: z.string().default('qwen3.8-flash'),
  LLM_ENGINEER_THINKING: z.coerce.boolean().default(true),
  LLM_ENGINEER_THINKING_BUDGET: z.coerce.number().int().default(4096),
  LLM_ENGINEER_MAX_TOKENS: z.coerce.number().default(16384),
  SANDBOX_DRIVER: z.enum(['docker-local', 'docker-remote', 'local-process']).default('local-process'),
  SANDBOX_WORKDIR: z.string().default('./.sandboxes'),
  MINIO_ENDPOINT: z.string().default('http://localhost:9000'),
  MINIO_ACCESS_KEY: z.string().default(''),
  MINIO_SECRET_KEY: z.string().default(''),
  MINIO_BUCKET_FILES: z.string().default('files'),
  MINIO_BUCKET_PUBLISHES: z.string().default('publishes'),
  RATE_USER_PER_MIN: z.coerce.number().default(60),
  RATE_WORKSPACE_PER_MIN: z.coerce.number().default(300),
  DEMO_ACCOUNT_EMAIL: z.string().default('demo@atoms.demo'),
  DEMO_ACCESS_TOKEN: z.string().default(''),
  MONITOR_TARGETS: z.string().default(''),
  PROMETHEUS_URL: z.string().default('http://prometheus:9090')
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  return envSchema.parse(env);
}

export interface MonitorTarget {
  name: string;
  kind: 'service' | 'datastore' | 'edge';
  readyUrl: string;
}

export function monitorTargets(cfg: AppConfig): MonitorTarget[] {
  if (cfg.MONITOR_TARGETS) {
    return JSON.parse(cfg.MONITOR_TARGETS) as MonitorTarget[];
  }
  const host = cfg.NODE_ENV === 'production' ? '' : 'localhost';
  const u = (name: string, port: number, path: string) => `http://${host || name}:${port}${path}`;
  return [
    { name: 'web', kind: 'service', readyUrl: u('web', 3000, '/readyz') },
    { name: 'server', kind: 'service', readyUrl: `http://localhost:${cfg.OPS_PORT}/readyz` },
    { name: 'admin', kind: 'service', readyUrl: u('admin', 80, '/readyz') },
    { name: 'postgres', kind: 'datastore', readyUrl: '' },
    { name: 'redis', kind: 'datastore', readyUrl: '' },
    { name: 'minio', kind: 'datastore', readyUrl: u('minio', 9000, '/minio/health/live') },
    { name: 'traefik', kind: 'edge', readyUrl: u('traefik', 8082, '/ping') }
  ];
}