export type Config = {
  databaseUrl: string;
  redisUrl: string;
  polymarketBaseUrl: string;
  leaderboardDepthAll: number;
  leaderboardDepthMonth: number;
  leaderboardDepthWeek: number;
  watchlistSize: number;
  watchlistBuffer: number;
  minAgeDays: number;
  maxInactiveDays: number;
  minDistinctMarkets: number;
  minActiveMonths: number;
  minPositiveMonthRatio: number;
  maxBiggestWinShare: number;
  discoveryEveryMs: number;
  enrichEveryMs: number;
  scoreEveryMs: number;
  enrichStaleHours: number;
  copyPollMs: number;
  liveLeaderPollMs: number;
  liveCopyWallets: string[];
  positionsPollMs: number;
  pnlPollMs: number;
  backfillDays: number;
  historyDays: number;
  polymarketRps: number;
  polymarketBurst: number;
  metricsPort: number;
  logLevel: string;
  copyUrl: string;
  copySecret: string;
};

function integer(name: string, fallback: number) {
  const raw = process.env[name];
  if (raw == null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new Error(`Переменная ${name} должна быть числом`);
  return value;
}

export function loadConfig(): Config {
  return {
    databaseUrl: process.env.DATABASE_URL ?? "postgres://leaderboard:leaderboard@localhost:5432/leaderboard",
    redisUrl: process.env.REDIS_URL ?? "redis://localhost:6379",
    polymarketBaseUrl: process.env.POLYMARKET_BASE_URL ?? "https://data-api.polymarket.com",
    leaderboardDepthAll: integer("LEADERBOARD_DEPTH_ALL", 500),
    leaderboardDepthMonth: integer("LEADERBOARD_DEPTH_MONTH", 200),
    leaderboardDepthWeek: integer("LEADERBOARD_DEPTH_WEEK", 100),
    watchlistSize: integer("WATCHLIST_SIZE", 30),
    watchlistBuffer: integer("WATCHLIST_BUFFER", 40),
    minAgeDays: integer("MIN_AGE_DAYS", 180),
    maxInactiveDays: integer("MAX_INACTIVE_DAYS", 14),
    minDistinctMarkets: integer("MIN_DISTINCT_MARKETS", 25),
    minActiveMonths: integer("MIN_ACTIVE_MONTHS", 6),
    minPositiveMonthRatio: Number(process.env.MIN_POSITIVE_MONTH_RATIO ?? 0.55),
    maxBiggestWinShare: Number(process.env.MAX_BIGGEST_WIN_SHARE ?? 0.55),
    discoveryEveryMs: integer("DISCOVERY_EVERY_MS", 6 * 60 * 60 * 1000),
    enrichEveryMs: integer("ENRICH_EVERY_MS", 24 * 60 * 60 * 1000),
    scoreEveryMs: integer("SCORE_EVERY_MS", 60 * 60 * 1000),
    enrichStaleHours: integer("ENRICH_STALE_HOURS", 24),
    copyPollMs: integer("COPY_POLL_MS", 8_000),
    liveLeaderPollMs: integer("LIVE_LEADER_POLL_MS", 2_000),
    liveCopyWallets: (process.env.LIVE_COPY_WALLETS ?? "0x92839e2d4f467ae41dc141913585afad1d474277,0xcc500cbcc8b7cf5bd21975ebbea34f21b5644c82,0x4b72b21f7e9999d568d9b93f0be110257d9938d5")
      .split(",")
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
    positionsPollMs: integer("POSITIONS_POLL_MS", 120_000),
    pnlPollMs: integer("PNL_POLL_MS", 30 * 60 * 1000),
    backfillDays: integer("BACKFILL_DAYS", 30),
    historyDays: integer("HISTORY_DAYS", 90),
    polymarketRps: integer("POLYMARKET_RPS", 5),
    polymarketBurst: integer("POLYMARKET_BURST", 10),
    metricsPort: integer("METRICS_PORT", 9464),
    logLevel: process.env.LOG_LEVEL ?? "info",
    copyUrl: (process.env.COPY_URL ?? "").trim(),
    copySecret: (process.env.COPY_SECRET ?? "").trim(),
  };
}
