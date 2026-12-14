import type Redis from "ioredis";

const TOKEN_BUCKET = `
local cool = redis.call('PTTL', KEYS[2])
if cool > 0 then
  return cool
end
local key = KEYS[1]
local rate = tonumber(ARGV[1])
local burst = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local data = redis.call('HMGET', key, 'tokens', 'ts')
local tokens = tonumber(data[1])
local ts = tonumber(data[2])
if tokens == nil then
  tokens = burst
  ts = now
end
local delta = math.max(0, now - ts) / 1000.0
tokens = math.min(burst, tokens + delta * rate)
local wait = 0
if tokens >= 1 then
  tokens = tokens - 1
else
  wait = math.ceil(((1 - tokens) / rate) * 1000)
end
redis.call('HSET', key, 'tokens', tostring(tokens), 'ts', tostring(now))
redis.call('PEXPIRE', key, 120000)
return wait
`;

export function createRedisLimiter(
  redis: Redis,
  options: { ratePerSecond: number; burst: number; key?: string },
) {
  const key = options.key ?? "polymarket:tokens";
  const cooldownKey = `${key}:cooldown`;
  const rate = Math.max(0.1, options.ratePerSecond);
  const burst = Math.max(1, options.burst);
  return {
    async acquire() {
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const wait = Number(
          await redis.eval(TOKEN_BUCKET, 2, key, cooldownKey, String(rate), String(burst), String(Date.now())),
        );
        if (!Number.isFinite(wait) || wait <= 0) return;
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
      throw new Error("Превышено ожидание лимитера Polymarket");
    },
    async pause(ms: number) {
      if (ms > 0) await redis.set(cooldownKey, "1", "PX", Math.ceil(ms));
    },
  };
}
