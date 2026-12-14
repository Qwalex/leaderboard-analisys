import { leaderboardRows, traders } from "@leaderboard/db";
import type { LeaderRow } from "@leaderboard/polymarket";
import { and, eq, sql } from "drizzle-orm";
import { chunk } from "../chunk";
import type { WorkerContext } from "../context";

const NICHE_CATEGORIES = [
  "politics",
  "sports",
  "esports",
  "crypto",
  "weather",
  "economics",
  "tech",
  "finance",
  "culture",
  "mentions",
] as const;

type BoardSpec = {
  category: string;
  period: "all" | "month" | "week";
  depth: number;
};

function buildPlan(ctx: WorkerContext): BoardSpec[] {
  const plan: BoardSpec[] = [
    { category: "overall", period: "all", depth: Math.max(600, ctx.config.leaderboardDepthAll) },
    { category: "overall", period: "month", depth: Math.max(250, ctx.config.leaderboardDepthMonth) },
    { category: "overall", period: "week", depth: Math.max(100, ctx.config.leaderboardDepthWeek) },
  ];
  for (const category of NICHE_CATEGORIES) {
    plan.push(
      { category, period: "all", depth: 150 },
      { category, period: "month", depth: 100 },
      { category, period: "week", depth: 50 },
    );
  }
  return plan;
}

export async function discover(ctx: WorkerContext) {
  let count = 0;
  const plan = buildPlan(ctx);
  for (const spec of plan) {
    let rows: LeaderRow[];
    try {
      rows = dedupe(await pullBoard(ctx, spec.category, spec.period, spec.depth));
    } catch (error) {
      ctx.logger.warn({ category: spec.category, period: spec.period, err: error }, "пропуск доски из-за ошибки API");
      continue;
    }
    const capturedAt = new Date();
    if (rows.length > 0) {
      for (const part of chunk(rows, 100)) {
        await ctx.db
          .insert(traders)
          .values(
            part.map((row) => ({
              wallet: row.wallet,
              userName: row.userName,
              profileImage: row.profileImage,
              xUsername: row.xUsername,
              verified: row.verified,
              updatedAt: capturedAt,
            })),
          )
          .onConflictDoUpdate({
            target: traders.wallet,
            set: {
              userName: sql`case when excluded.user_name <> '' then excluded.user_name else ${traders.userName} end`,
              profileImage: sql`case when excluded.profile_image <> '' then excluded.profile_image else ${traders.profileImage} end`,
              xUsername: sql`case when excluded.x_username <> '' then excluded.x_username else ${traders.xUsername} end`,
              verified: sql`excluded.verified or ${traders.verified}`,
              updatedAt: capturedAt,
            },
          });
      }
    }
    await ctx.db.transaction(async (tx) => {
      await tx
        .delete(leaderboardRows)
        .where(and(eq(leaderboardRows.category, spec.category), eq(leaderboardRows.timePeriod, spec.period)));
      for (const part of chunk(rows, 100)) {
        await tx.insert(leaderboardRows).values(
          part.map((row) => ({
            category: spec.category,
            timePeriod: spec.period,
            wallet: row.wallet,
            rank: row.rank,
            pnl: row.pnl,
            volume: row.volume,
            capturedAt,
          })),
        );
      }
    });
    count += rows.length;
    ctx.logger.info({ category: spec.category, period: spec.period, rows: rows.length }, "доска обновлена");
  }
  await ctx.heavy.add("enrich", {}, { removeOnComplete: 50, removeOnFail: 20 });
  return count;
}

async function pullBoard(
  ctx: WorkerContext,
  category: string,
  timePeriod: "all" | "month" | "week",
  depth: number,
) {
  const rows: LeaderRow[] = [];
  let cursor: string | null = null;
  while (rows.length < depth) {
    const page = await ctx.client.getLeaderboard({
      timePeriod,
      category,
      sortBy: "PNL",
      limit: Math.min(100, depth - rows.length),
      cursor,
    });
    rows.push(...page.data);
    if (!page.hasMore || !page.nextCursor || page.data.length === 0) break;
    cursor = page.nextCursor;
  }
  return rows.slice(0, depth);
}

function dedupe(rows: LeaderRow[]) {
  const byWallet = new Map<string, LeaderRow>();
  for (const row of rows) {
    const wallet = row.wallet.toLowerCase();
    const normalized = { ...row, wallet };
    const previous = byWallet.get(wallet);
    if (!previous || normalized.rank < previous.rank) byWallet.set(wallet, normalized);
  }
  return [...byWallet.values()];
}
