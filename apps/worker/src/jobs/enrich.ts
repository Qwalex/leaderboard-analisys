import { pnlPoints, traders } from "@leaderboard/db";
import { PolymarketError } from "@leaderboard/polymarket";
import { eq, sql } from "drizzle-orm";
import { chunk } from "../chunk";
import type { WorkerContext } from "../context";

const MAX_ENRICH_PER_RUN = 350;

/**
 * Приоритетное обогащение:
 * 1. Кошельки в copy_assignments / watched (обновляются всегда)
 * 2. Кандидаты с ROI >= 2.5% и (есть в all + month/week ИЛИ топ-40 ниши ИЛИ общий месяц топ-150)
 * 3. Ранее обогащённые профили, у которых истёк срок свежести (enrichStaleHours)
 */
export async function enrich(ctx: WorkerContext) {
  const cutoffIso = new Date(Date.now() - ctx.config.enrichStaleHours * 60 * 60 * 1000).toISOString();
  const stale = await ctx.sql<Array<{ wallet: string; priority: number }>>`
    with board_agg as (
      select
        wallet,
        bool_or(time_period = 'all') as has_all,
        bool_or(time_period in ('month', 'week')) as has_recent,
        bool_or(category <> 'overall' and rank <= 40) as is_niche_top,
        bool_or(category = 'overall' and time_period = 'month' and rank <= 150) as is_month_top,
        max(case when volume > 0 then pnl / volume else 0 end) as best_roi,
        max(pnl) as best_pnl
      from leaderboard_rows
      group by wallet
    )
    select
      t.wallet,
      (
        case when ca.wallet is not null then 100 else 0 end +
        case when s.watched then 60 else 0 end +
        case when t.enriched_at is null and b.has_all and b.has_recent and b.best_roi >= 0.025 then 50 else 0 end +
        case when t.enriched_at is null and b.is_niche_top and b.best_roi >= 0.03 then 40 else 0 end +
        case when t.enriched_at is null and b.is_month_top and b.best_roi >= 0.04 then 30 else 0 end +
        case when s.eligible then 20 else 0 end
      )::int as priority
    from traders t
    left join board_agg b on b.wallet = t.wallet
    left join trader_scores s on s.wallet = t.wallet
    left join (select distinct wallet from copy_assignments) ca on ca.wallet = t.wallet
    where (t.enriched_at is null or t.enriched_at < ${cutoffIso}::timestamptz)
      and (
        ca.wallet is not null
        or coalesce(s.watched, false)
        or coalesce(s.eligible, false)
        or (b.has_all and b.has_recent and coalesce(b.best_roi, 0) >= 0.025 and coalesce(b.best_pnl, 0) >= 10000)
        or (b.is_niche_top and coalesce(b.best_roi, 0) >= 0.03 and coalesce(b.best_pnl, 0) >= 8000)
        or (b.is_month_top and coalesce(b.best_roi, 0) >= 0.04 and coalesce(b.best_pnl, 0) >= 10000)
      )
    order by priority desc, t.enriched_at asc nulls first
    limit ${MAX_ENRICH_PER_RUN}
  `;

  let done = 0;
  let failed = 0;
  for (const row of stale) {
    try {
      await enrichWallet(ctx, row.wallet);
      done += 1;
      if (done % 25 === 0) ctx.logger.info({ done, total: stale.length }, "обогащение профилей");
    } catch (error) {
      failed += 1;
      ctx.logger.error(
        {
          wallet: row.wallet,
          traceId: error instanceof PolymarketError ? error.traceId : undefined,
          err: error,
        },
        "не удалось обогатить профиль",
      );
    }
  }
  ctx.logger.info({ done, failed, stale: stale.length }, "обогащение завершено");
  if (stale.length > 0 && done === 0) {
    throw new Error("Ни один профиль не обогащён");
  }
  await ctx.heavy.add("score", {}, { removeOnComplete: 50, removeOnFail: 20 });
  return done;
}

export async function enrichWallet(ctx: WorkerContext, wallet: string) {
  const stats = await ctx.client.getUserStats(wallet);
  let points;
  try {
    points = await ctx.client.getUserPnl(wallet, "all", "1d");
  } catch (error) {
    if (error instanceof PolymarketError && error.status === 400) {
      points = await ctx.client.getUserPnl(wallet, "max", "1d");
    } else {
      throw error;
    }
  }
  const activity = await ctx.client.getActivity({ user: wallet, type: "TRADE", limit: 1 });
  const lastTrade = activity.data[0]?.timestamp ?? null;
  const allTime = stats?.allTime ?? null;
  const now = new Date();

  for (const part of chunk(points, 200)) {
    await ctx.db
      .insert(pnlPoints)
      .values(
        part.map((point) => ({
          wallet,
          ts: new Date(point.timestamp * 1000),
          realizedPnl: point.realizedPnl,
          positionPnl: point.positionPnl,
          volumeUsdc: point.volumeUsdc,
          tradeCount: point.tradeCount,
        })),
      )
      .onConflictDoUpdate({
        target: [pnlPoints.wallet, pnlPoints.ts],
        set: {
          realizedPnl: sql`excluded.realized_pnl`,
          positionPnl: sql`excluded.position_pnl`,
          volumeUsdc: sql`excluded.volume_usdc`,
          tradeCount: sql`excluded.trade_count`,
        },
      });
  }

  await ctx.db
    .update(traders)
    .set({
      joinDate: stats?.joinDate ? new Date(stats.joinDate * 1000) : null,
      distinctMarkets: stats?.distinctMarkets ?? null,
      biggestWin: stats?.biggestWin ?? null,
      allTimeRealizedPnl: allTime?.realizedPnl ?? null,
      allTimePositionPnl: allTime?.positionPnl ?? null,
      volumeUsdc: allTime?.volumeUsdc ?? null,
      tradeCount: allTime?.tradeCount ?? null,
      lastActivityAt: lastTrade ? new Date(lastTrade * 1000) : null,
      enrichedAt: now,
      updatedAt: now,
    })
    .where(eq(traders.wallet, wallet));
}
