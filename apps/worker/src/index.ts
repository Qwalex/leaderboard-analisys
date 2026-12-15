import { createDb, jobRuns, migrate, traderScores } from "@leaderboard/db";
import { createPolymarketClient, createRedisLimiter } from "@leaderboard/polymarket";
import { Queue, Worker, type Job } from "bullmq";
import { eq, sql } from "drizzle-orm";
import { createServer } from "node:http";
import IORedis from "ioredis";
import { loadConfig } from "./config";
import type { WorkerContext } from "./context";
import { auditTopTraders } from "./jobs/audit";
import { backfillWallet, extendHistory } from "./jobs/backfill";
import { discover } from "./jobs/discovery";
import { enrich } from "./jobs/enrich";
import { pollActivity, pollOutsideBasket, pollPnl, pollPositions } from "./jobs/live";
import { ensureCopySource, forwardCopy } from "./jobs/copy";
import { scoreAll } from "./jobs/score";
import { logger } from "./log";
import {
  httpRequests,
  ingestLag,
  jobDuration,
  jobLastSuccess,
  lastSuccess,
  rateLimits,
  register,
  watchlistSize,
} from "./metrics";

const config = loadConfig();
logger.level = config.logLevel;

const { db, sql: pg } = createDb(config.databaseUrl);
const redis = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
const connection = { url: config.redisUrl };
const jobOptions = {
  attempts: 3,
  backoff: { type: "exponential" as const, delay: 5_000 },
  removeOnComplete: 100,
  removeOnFail: 50,
};
const heavy = new Queue("heavy", { connection, defaultJobOptions: jobOptions });
const live = new Queue("live", {
  connection,
  defaultJobOptions: { attempts: 1, removeOnComplete: 100, removeOnFail: 30 },
});

const limiter = createRedisLimiter(redis, {
  ratePerSecond: config.polymarketRps,
  burst: config.polymarketBurst,
});

const ctx: WorkerContext = {
  db,
  sql: pg,
  config,
  logger,
  redis,
  heavy,
  client: createPolymarketClient({
    baseUrl: config.polymarketBaseUrl,
    acquire: limiter.acquire,
    penalize: limiter.pause,
    onResponse({ route, status }) {
      httpRequests.inc({ route, status: String(status) });
      if (status === 429 || status === 503) rateLimits.inc({ status: String(status) });
    },
  }),
};

async function record(name: string, fn: () => Promise<number>) {
  const startedAt = new Date();
  const [run] = await db
    .insert(jobRuns)
    .values({ job: name, status: "running", startedAt })
    .returning({ id: jobRuns.id });
  const stop = jobDuration.startTimer({ job: name });
  try {
    const rowCount = await fn();
    await db
      .update(jobRuns)
      .set({ status: "success", finishedAt: new Date(), rowCount })
      .where(eq(jobRuns.id, run.id));
    const ts = Date.now() / 1000;
    lastSuccess.set(name, ts);
    jobLastSuccess.set({ job: name }, ts);
    return rowCount;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await db
      .update(jobRuns)
      .set({ status: "error", finishedAt: new Date(), error: message.slice(0, 2000) })
      .where(eq(jobRuns.id, run.id));
    logger.error({ job: name, err: error }, "задача завершилась ошибкой");
    throw error;
  } finally {
    stop();
  }
}

function stale(job: Job, budgetMs: number) {
  return typeof job.timestamp === "number" && Date.now() - job.timestamp > budgetMs * 2;
}

const heavyWorker = new Worker(
  "heavy",
  async (job) => {
    if (job.name === "discovery") return record(job.name, () => discover(ctx));
    if (job.name === "enrich") return record(job.name, () => enrich(ctx));
    if (job.name === "score") return record(job.name, () => scoreAll(ctx));
    if (job.name === "audit") return record(job.name, () => auditTopTraders(ctx));
    if (job.name === "backfill") {
      const data = job.data as { wallet?: string; days?: number };
      if (!data.wallet) return 0;
      return record("backfill", () => backfillWallet(ctx, data.wallet!, data.days ?? config.backfillDays));
    }
    if (job.name === "extend-history") return record(job.name, () => extendHistory(ctx));
    if (job.name === "watch-nightly") return record(job.name, () => pollOutsideBasket(ctx));
    throw new Error(`Неизвестная задача ${job.name}`);
  },
  { connection, concurrency: 1 },
);

const liveBudgets: Record<string, number> = {
  "activity-live": config.liveLeaderPollMs,
  "activity-copy": config.copyPollMs,
  positions: config.positionsPollMs,
  pnl: config.pnlPollMs,
};

const liveWorker = new Worker(
  "live",
  async (job) => {
    const budget = liveBudgets[job.name];
    if (budget && stale(job, budget)) {
      logger.info({ job: job.name, id: job.id }, "пропуск устаревшего тика");
      return 0;
    }
    if (job.name === "activity-live") return record(job.name, () => pollActivity(ctx, "live"));
    if (job.name === "activity-copy") return record(job.name, () => pollActivity(ctx, "copy"));
    if (job.name === "activity") {
      logger.info({ id: job.id }, "дневной опрос кошельков вне корзины отключён");
      return 0;
    }
    if (job.name === "positions") return record(job.name, () => pollPositions(ctx));
    if (job.name === "pnl") return record(job.name, () => pollPnl(ctx));
    throw new Error(`Неизвестная задача ${job.name}`);
  },
  { connection, concurrency: 3 },
);

heavyWorker.on("failed", (job, error) => logger.error({ job: job?.name, err: error }, "heavy failed"));
liveWorker.on("failed", (job, error) => logger.error({ job: job?.name, err: error }, "live failed"));

const server = createServer(async (request, response) => {
  const path = request.url?.split("?")[0];
  if (path === "/metrics") {
    response.setHeader("Content-Type", register.contentType);
    response.end(await register.metrics());
    return;
  }
  if (path === "/health") {
    try {
      await pg`select 1`;
      await redis.ping();
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ ok: true }));
    } catch (error) {
      response.statusCode = 503;
      response.setHeader("Content-Type", "application/json");
      response.end(JSON.stringify({ ok: false, error: error instanceof Error ? error.message : "unavailable" }));
    }
    return;
  }
  if (path === "/status") {
    const [heavyCounts, liveCounts, watched] = await Promise.all([
      heavy.getJobCounts("waiting", "active", "delayed", "failed"),
      live.getJobCounts("waiting", "active", "delayed", "failed"),
      db.select({ value: sql<number>`count(*)::int` }).from(traderScores).where(eq(traderScores.watched, true)),
    ]);
    response.setHeader("Content-Type", "application/json");
    response.end(
      JSON.stringify({
        queues: { heavy: heavyCounts, live: liveCounts },
        watchlist: Number(watched[0]?.value ?? 0),
        now: new Date().toISOString(),
      }),
    );
    return;
  }
  response.statusCode = 404;
  response.end("not found");
});

const lagTimer = setInterval(() => {
  const now = Date.now() / 1000;
  for (const [job, ts] of lastSuccess) ingestLag.set({ job }, Math.max(0, now - ts));
}, 15_000);
lagTimer.unref();

let liveLeaderTimer: ReturnType<typeof setInterval> | undefined;
let copyTimer: ReturnType<typeof setInterval> | undefined;

async function main() {
  await migrate(pg);
  const history = await db.execute<{ job: string; ts: number | string }>(
    sql`select job, extract(epoch from max(finished_at)) as ts from job_runs where status = 'success' group by job`,
  );
  for (const row of history) {
    const ts = Number(row.ts);
    if (!Number.isFinite(ts)) continue;
    lastSuccess.set(String(row.job), ts);
    jobLastSuccess.set({ job: String(row.job) }, ts);
  }
  const watched = await db
    .select({ value: sql<number>`count(*)::int` })
    .from(traderScores)
    .where(eq(traderScores.watched, true));
  watchlistSize.set(Number(watched[0]?.value ?? 0));
  await ensureCopySource(ctx);
  await forwardCopy(ctx, []);

  await new Promise<void>((resolve) => server.listen(config.metricsPort, "0.0.0.0", resolve));
  await heavy.upsertJobScheduler("discovery", { every: config.discoveryEveryMs }, { name: "discovery", data: {} });
  await heavy.upsertJobScheduler("enrich", { every: config.enrichEveryMs }, { name: "enrich", data: {} });
  await heavy.upsertJobScheduler("score", { every: config.scoreEveryMs }, { name: "score", data: {} });
  await heavy.upsertJobScheduler("audit", { every: 12 * 60 * 60 * 1000 }, { name: "audit", data: {} });
  await heavy.upsertJobScheduler("extend-history", { pattern: "15 3 * * *" }, { name: "extend-history", data: {} });
  await live.removeJobScheduler("activity-live");
  await live.removeJobScheduler("activity-copy");
  await live.removeJobScheduler("activity");
  // 03:00 МСК: один проход кошельков вне корзины, по очереди.
  await heavy.upsertJobScheduler("watch-nightly", { pattern: "0 0 * * *" }, { name: "watch-nightly", data: {} });
  await live.upsertJobScheduler("positions", { every: config.positionsPollMs }, { name: "positions", data: {} });
  await live.upsertJobScheduler("pnl", { every: config.pnlPollMs }, { name: "pnl", data: {} });
  await heavy.add("discovery", {}, { jobId: `discovery-boot-${Date.now()}` });
  let liveLeaderBusy = false;
  const pollLiveLeader = () => {
    if (liveLeaderBusy) return;
    liveLeaderBusy = true;
    void record("activity-live", () => pollActivity(ctx, "live"))
      .catch((error) => {
        logger.error({ err: error }, "быстрый опрос живого лидера не прошёл");
      })
      .finally(() => {
        liveLeaderBusy = false;
      });
  };
  pollLiveLeader();
  liveLeaderTimer = setInterval(pollLiveLeader, config.liveLeaderPollMs);
  liveLeaderTimer.unref();
  let copyBusy = false;
  const pollCopyLeaders = () => {
    if (copyBusy) return;
    copyBusy = true;
    void record("activity-copy", () => pollActivity(ctx, "copy"))
      .catch((error) => {
        logger.error({ err: error }, "опрос бумажной корзины не прошёл");
      })
      .finally(() => {
        copyBusy = false;
      });
  };
  pollCopyLeaders();
  copyTimer = setInterval(pollCopyLeaders, config.copyPollMs);
  copyTimer.unref();
  await live.add("positions", {});
  logger.info({ metricsPort: config.metricsPort }, "воркер запущен");
}

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "остановка");
  clearInterval(lagTimer);
  if (liveLeaderTimer) clearInterval(liveLeaderTimer);
  if (copyTimer) clearInterval(copyTimer);
  server.close();
  await heavyWorker.close();
  await liveWorker.close();
  await heavy.close();
  await live.close();
  await redis.quit();
  await pg.end({ timeout: 5 });
  process.exit(0);
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

main().catch((error) => {
  logger.error({ err: error }, "воркер не стартовал");
  process.exit(1);
});
