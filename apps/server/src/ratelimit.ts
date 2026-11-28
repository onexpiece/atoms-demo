import type { Redis } from 'ioredis';
import { ApiError, ErrCode } from '@atoms/protocol';

const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refill_per_sec = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local state = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(state[1])
local ts = tonumber(state[2])
if tokens == nil then tokens = capacity; ts = now end
tokens = math.min(capacity, tokens + (now - ts) * refill_per_sec)
if tokens < 1 then
  redis.call('HSET', key, 'tokens', tokens, 'ts', now)
  redis.call('EXPIRE', key, 120)
  return 0
end
redis.call('HSET', key, 'tokens', tokens - 1, 'ts', now)
redis.call('EXPIRE', key, 120)
return 1
`;

export class RateLimiter {
  constructor(
    private redis: Redis,
    private userPerMin: number,
    private workspacePerMin: number
  ) {}

  async check(userId: number, workspaceId: number | null): Promise<void> {
    const now = Date.now() / 1000;
    const checks: Array<[string, number]> = [[`rl:u:${userId}`, this.userPerMin]];
    if (workspaceId !== null) checks.push([`rl:w:${workspaceId}`, this.workspacePerMin]);
    for (const [key, perMin] of checks) {
      const allowed = (await this.redis.eval(TOKEN_BUCKET_LUA, 1, key, perMin, perMin / 60, now)) as number;
      if (allowed !== 1) throw new ApiError(ErrCode.RATE_LIMITED, '请求过于频繁，请稍后再试');
    }
  }
}