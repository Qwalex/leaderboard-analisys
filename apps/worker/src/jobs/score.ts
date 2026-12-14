import { copyAssignments, ingestCursors, pnlPoints, traderScores, traders } from "@leaderboard/db";
import { scoreTrader, selectWatchlist, type PnlPointInput, type ScoreMetrics } from "@leaderboard/scoring";
import { eq, inArray, isNotNull, like, sql } from "drizzle-orm";
import { chunk } from "../chunk";
import type { WorkerContext } from "../context";
import { ensureCopySource } from "./copy";
import { watchlistSize } from "../metrics";

export async function scoreAll(ctx: WorkerContext) {
  const people = await ctx.db.select().from(traders).where(isNotNull(traders.enrichedAt));
  if (people.length === 0) {
    watchlistSize.set(0);
    return 0;
  }
  const wallets = people.map((person) => person.wallet);
  const points = await ctx.db.select().from(pnlPoints).where(inArray(pnlPoints.wallet, wallets));
  const byWallet = new Map<string, PnlPointInput[]>();
  for (const point of points) {
    const list = byWallet.get(point.wallet) ?? [];
    list.push({
      timestamp: Math.floor(point.ts.getTime() / 1000),
      realizedPnl: point.realizedPnl,
      positionPnl: point.positionPnl,
      volumeUsdc: point.volumeUsdc,
      tradeCount: point.tradeCount,
    });
    byWallet.set(point.wallet, list);
  }

  const [previous, assignedRows] = await Promise.all([
    ctx.db
      .select({ wallet: traderScores.wallet, watched: traderScores.watched, metrics: traderScores.metrics })
      .from(traderScores),
    ctx.db.select({ wallet: copyAssignments.wallet }).from(copyAssignments).where(like(copyAssignments.id, "paper-%")),
  ]);
  const previouslyWatched = previous.filter((row) => row.watched).map((row) => row.wallet);
  const existingAudits = new Map<string, ScoreMetrics["audit"]>();
  for (const row of previous) {
    const m = row.metrics as ScoreMetrics | null;
    if (m?.audit) existingAudits.set(row.wallet, m.audit);
  }
  const assignedSet = new Set(assignedRows.map((r) => r.wallet));

  const nowSeconds = Math.floor(Date.now() / 1000);
  const thresholds = {
    minAgeDays: ctx.config.minAgeDays,
    maxInactiveDays: ctx.config.maxInactiveDays,
    minDistinctMarkets: ctx.config.minDistinctMarkets,
    minActiveMonths: ctx.config.minActiveMonths,
    minPositiveMonthRatio: ctx.config.minPositiveMonthRatio,
    maxBiggestWinShare: ctx.config.maxBiggestWinShare,
  };

  const ranked = people.map((person) => {
    const result = scoreTrader({
      now: nowSeconds,
      joinDate: person.joinDate ? Math.floor(person.joinDate.getTime() / 1000) : null,
      lastActivityAt: person.lastActivityAt ? Math.floor(person.lastActivityAt.getTime() / 1000) : null,
      realizedPnl: person.allTimeRealizedPnl,
      biggestWin: person.biggestWin,
      distinctMarkets: person.distinctMarkets,
      volumeUsdc: person.volumeUsdc,
      points: byWallet.get(person.wallet) ?? [],
      thresholds,
    });
    const prevAudit = existingAudits.get(person.wallet);
    if (prevAudit) result.metrics.audit = prevAudit;
    return { wallet: person.wallet, result };
  });

  // Penalize known bad archetypes (HFT_MM, BOND_90+, SELL_ONLY) out of watchlist selection
  const selected = new Set(
    selectWatchlist({
      ranked: ranked.map((row) => {
        const arch = row.result.metrics.audit?.archetype;
        const badArch = arch === "HFT_MM" || arch === "BOND_90+" || arch === "SELL_ONLY";
        return {
          wallet: row.wallet,
          eligible: row.result.eligible && !badArch,
          score: row.result.score,
        };
      }),
      previouslyWatched,
      size: ctx.config.watchlistSize,
      buffer: ctx.config.watchlistBuffer,
    }),
  );
  // Always keep active copy-basket wallets watched so live polling never stops
  for (const w of assignedSet) selected.add(w);

  const previousSet = new Set(previouslyWatched);
  const promoted = [...selected].filter((wallet) => !previousSet.has(wallet));
  const computedAt = new Date();

  await ctx.db.transaction(async (tx) => {
    for (const part of chunk(ranked, 100)) {
      await tx
        .insert(traderScores)
        .values(
          part.map((row) => ({
            wallet: row.wallet,
            eligible: row.result.eligible,
            score: row.result.score,
            copyCandidate: selected.has(row.wallet),
            watched: selected.has(row.wallet),
            curve: row.result.curve,
            metrics: row.result.metrics,
            reasons: row.result.reasons,
            computedAt,
          })),
        )
        .onConflictDoUpdate({
          target: traderScores.wallet,
          set: {
            eligible: sql`excluded.eligible`,
            score: sql`excluded.score`,
            copyCandidate: sql`excluded.copy_candidate`,
            watched: sql`excluded.watched`,
            curve: sql`excluded.curve`,
            metrics: sql`excluded.metrics`,
            reasons: sql`excluded.reasons`,
            computedAt,
          },
        });
    }
  });

  if (promoted.length > 0) {
    const started = new Date();
    await ctx.db
      .insert(ingestCursors)
      .values(
        promoted.map((wallet) => ({
          wallet,
          stream: "activity",
          watermark: started,
          updatedAt: started,
        })),
      )
      .onConflictDoNothing();
    for (const wallet of promoted) {
      await ctx.heavy.add(
        "backfill",
        { wallet, days: ctx.config.backfillDays },
        { removeOnComplete: 100, removeOnFail: 50 },
      );
    }
  }

  watchlistSize.set(selected.size);
  await ensureCopySource(ctx);
  await ctx.heavy.add("audit", {}, { removeOnComplete: 20, removeOnFail: 10 });
  ctx.logger.info({ scored: ranked.length, watched: selected.size, promoted: promoted.length }, "скоринг завершён");
  return ranked.length;
}

export async function watchedWallets(ctx: WorkerContext) {
  const [watched, assigned] = await Promise.all([
    ctx.db
      .select({ wallet: traders.wallet, userName: traders.userName })
      .from(traderScores)
      .innerJoin(traders, eq(traders.wallet, traderScores.wallet))
      .where(eq(traderScores.watched, true)),
    ctx.db
      .select({ wallet: copyAssignments.wallet, userName: copyAssignments.userName })
      .from(copyAssignments)
      .where(like(copyAssignments.id, "paper-%")),
  ]);
  const merged = new Map<string, { wallet: string; userName: string }>();
  for (const row of [...assigned, ...watched]) {
    if (!merged.has(row.wallet)) merged.set(row.wallet, row);
  }
  return [...merged.values()];
}
