import { traderScores, traders } from "@leaderboard/db";
import type { PositionRow } from "@leaderboard/polymarket";
import type { AuditMetrics, ScoreMetrics, StrategyArchetype } from "@leaderboard/scoring";
import { eq, sql } from "drizzle-orm";
import type { WorkerContext } from "../context";
import { ensureCopySource } from "./copy";

const AUDIT_LIMIT = 250;
const AUDIT_STALE_MS = 12 * 60 * 60 * 1000;

function pctile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

function mean(arr: number[]): number {
  return arr.length ? arr.reduce((s, x) => s + x, 0) / arr.length : 0;
}

function bootstrapMeanLo(returns: number[], seed = 42, iters = 1000): number | null {
  if (returns.length < 10) return null;
  let s = seed >>> 0;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const n = returns.length;
  const means = new Array<number>(iters);
  for (let i = 0; i < iters; i += 1) {
    let sum = 0;
    for (let j = 0; j < n; j += 1) sum += returns[Math.floor(rnd() * n)];
    means[i] = sum / n;
  }
  means.sort((a, b) => a - b);
  return means[Math.floor(iters * 0.05)];
}

async function fetchPositionsPages(
  ctx: WorkerContext,
  wallet: string,
  status: "CLOSED" | "OPEN",
  maxPages = 2,
): Promise<PositionRow[]> {
  const rows: PositionRow[] = [];
  let cursor: string | null = null;
  for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
    const page = await ctx.client.getPositions({
      user: wallet,
      status,
      sortBy: "TIMESTAMP",
      limit: 100,
      cursor,
    });
    rows.push(...page.data);
    if (!page.hasMore || !page.nextCursor || page.data.length < 100) break;
    cursor = page.nextCursor;
  }
  return rows;
}

async function fetchRecentTradesSample(ctx: WorkerContext, wallet: string) {
  const rows = [];
  let cursor: string | null = null;
  for (let p = 0; p < 2; p += 1) {
    const page = await ctx.client.getActivity({ user: wallet, type: "TRADE", limit: 100, cursor });
    rows.push(...page.data);
    if (!page.hasMore || !page.nextCursor || page.data.length < 100) break;
    cursor = page.nextCursor;
  }
  return rows;
}

export async function auditWallet(
  ctx: WorkerContext,
  wallet: string,
  track: string,
): Promise<AuditMetrics> {
  const [closedRaw, openRaw, tradeSample] = await Promise.all([
    fetchPositionsPages(ctx, wallet, "CLOSED", 2),
    fetchPositionsPages(ctx, wallet, "OPEN", 2),
    fetchRecentTradesSample(ctx, wallet),
  ]);

  // Trade style forensics (bond grinder, two-sided MM, HFT 5m/15m, sell-only)
  const lastTradeTs = tradeSample.reduce((m, t) => Math.max(m, t.timestamp || 0), 0);
  const lastTradeAt = lastTradeTs > 0 ? new Date(lastTradeTs * 1000).toISOString() : null;
  const buys = tradeSample.filter((t) => t.side === "BUY");
  const sells = tradeSample.filter((t) => t.side === "SELL");
  const buyPrices = buys.map((t) => t.price).filter((p): p is number => p != null && p > 0);
  const pctBuys90Plus = buyPrices.length
    ? Math.round((buyPrices.filter((p) => p >= 0.9).length / buyPrices.length) * 100)
    : 0;
  const sellPct = tradeSample.length ? Math.round((sells.length / tradeSample.length) * 100) : 0;
  const hftCnt = tradeSample.filter((t) => /-updown-(5m|15m)-/.test(t.slug)).length;
  const hftPct = tradeSample.length ? Math.round((hftCnt / tradeSample.length) * 100) : 0;

  const outsByCond = new Map<string, Set<string>>();
  for (const t of buys) {
    if (!t.conditionId) continue;
    const set = outsByCond.get(t.conditionId) ?? new Set<string>();
    set.add(t.outcome);
    outsByCond.set(t.conditionId, set);
  }
  const twoSidedCnt = [...outsByCond.values()].filter((s) => s.size > 1).length;
  const twoSidedPct = outsByCond.size ? Math.round((twoSidedCnt / outsByCond.size) * 100) : 0;

  // Merge CLOSED + resolved unredeemed OPEN positions (preventing survivorship bias!)
  type ResolvedPos = {
    avgPx: number;
    cost: number;
    pnl: number;
    fees: number;
    firstTs: number;
    lastTs: number;
    unredeemed: boolean;
  };
  const byToken = new Map<string, ResolvedPos>();
  for (const r of closedRaw) {
    const avgPx = r.avgPrice ?? 0;
    const cost = avgPx * (r.totalSize ?? 0);
    const pnl = r.realizedPnl ?? r.totalPnl ?? 0;
    if (cost < 1 || avgPx <= 0.001 || avgPx >= 0.999) continue;
    byToken.set(r.tokenId, {
      avgPx,
      cost,
      pnl,
      fees: r.entryFeesUsdc ?? 0,
      firstTs: r.firstEntryAt ?? 0,
      lastTs: r.lastEventAt ?? 0,
      unredeemed: false,
    });
  }
  for (const r of openRaw) {
    const curPx = r.currentPrice ?? 0;
    const isResolved = r.redeemable || curPx <= 0.002 || curPx >= 0.998;
    if (!isResolved || byToken.has(r.tokenId)) continue;
    const avgPx = r.avgPrice ?? 0;
    const cost = r.entryCostUsdc && r.entryCostUsdc > 0 ? r.entryCostUsdc : avgPx * (r.totalSize ?? 0);
    const pnl = r.totalPnl ?? r.unrealizedPnl ?? 0;
    if (cost < 1 || avgPx <= 0.001 || avgPx >= 0.999) continue;
    byToken.set(r.tokenId, {
      avgPx,
      cost,
      pnl,
      fees: r.entryFeesUsdc ?? 0,
      firstTs: r.firstEntryAt ?? 0,
      lastTs: r.lastEventAt ?? 0,
      unredeemed: true,
    });
  }

  const recentPos = [...byToken.values()]
    .filter((p) => p.lastTs > 0)
    .sort((a, b) => a.lastTs - b.lastTs)
    .slice(-200);

  const n = recentPos.length;
  const unredeemedCnt = recentPos.filter((p) => p.unredeemed).length;
  const wins = recentPos.filter((p) => p.pnl > 0);
  const losses = recentPos.filter((p) => p.pnl < 0);
  const winRatePct = n ? Math.round((wins.length / n) * 1000) / 10 : 0;

  const totCost = recentPos.reduce((s, p) => s + p.cost, 0);
  const totPnl = recentPos.reduce((s, p) => s + p.pnl, 0);
  const totFees = recentPos.reduce((s, p) => s + p.fees, 0);
  const dollarRoiPct = totCost > 0 ? Math.round((totPnl / totCost) * 1000) / 10 : 0;
  const feeBps = totCost > 0 ? Math.round((totFees / totCost) * 100000) / 10 : 0;
  const sumW = wins.reduce((s, p) => s + p.pnl, 0);
  const sumL = Math.abs(losses.reduce((s, p) => s + p.pnl, 0));
  const mktPF = sumL > 1 ? Math.round((sumW / sumL) * 100) / 100 : sumW > 0 ? 99 : 0;

  // Консервативная ставка taker fee копировщика (CLOB V2: fee = notional * feeRate * (1 - p)).
  // Если у лидера уже видны комиссии > 100 bps (спорт/политика/финансы/other), берём 0.05; иначе 0.01 минимум, 0.05 консервативно для неизвестных категорий.
  const copierFeeRate = feeBps >= 80 ? 0.05 : 0.025;
  const unitRets = recentPos.map((p) => Math.max(-1, Math.min(10, p.pnl / p.cost)));
  const slipRets = (slip: number) =>
    recentPos.map((p) => {
      const rawExit = p.avgPx * (1 + Math.max(-1, Math.min(10, p.pnl / p.cost)));
      const adjEntry = Math.min(0.995, p.avgPx + slip);
      const feeMult = 1 + copierFeeRate * (1 - adjEntry);
      return rawExit / (adjEntry * feeMult) - 1;
    });

  const split = Math.floor((n * 2) / 3);
  const train23Roi = Math.round(mean(unitRets.slice(0, split)) * 1000) / 10;
  const testUnit = unitRets.slice(split);
  const test13Roi = Math.round(mean(testUnit) * 1000) / 10;
  const testLoRaw = bootstrapMeanLo(testUnit);
  const test13RoiLo = testLoRaw != null ? Math.round(testLoRaw * 1000) / 10 : null;
  const slip15Roi = Math.round(mean(slipRets(0.015)) * 1000) / 10;
  const slip25Roi = Math.round(mean(slipRets(0.025)) * 1000) / 10;

  const holds = recentPos
    .map((p) => (p.lastTs - p.firstTs) / 3600)
    .filter((h) => h >= 0 && h < 24 * 400)
    .sort((a, b) => a - b);
  const medHoldRaw = pctile(holds, 0.5);
  const medHoldHrs = medHoldRaw != null ? Math.round(medHoldRaw * 10) / 10 : null;
  const avgEntryPx = n ? Math.round(mean(recentPos.map((p) => p.avgPx)) * 1000) / 1000 : 0;

  let archetype: StrategyArchetype = "NOISY";
  if (sellPct >= 85) archetype = "SELL_ONLY";
  else if (hftPct >= 15 || twoSidedPct >= 30) archetype = "HFT_MM";
  else if (pctBuys90Plus >= 45 || avgEntryPx >= 0.89) archetype = "BOND_90+";
  else if (
    n >= 60 &&
    train23Roi > 0 &&
    test13Roi > 0 &&
    test13RoiLo != null &&
    test13RoiLo > 0 &&
    slip25Roi >= 3
  ) {
    archetype = track === "rising" ? "RISING_OOS" : "CLEAN_OOS";
  } else if (n >= 30 && train23Roi > 0 && test13Roi > 0 && slip15Roi > 0) {
    archetype = "PROMISING";
  }

  return {
    auditedAt: new Date().toISOString(),
    lastTradeAt,
    nResolved: n,
    unredeemedCnt,
    winRatePct,
    avgEntryPx,
    medHoldHrs,
    feeBps,
    pctBuys90Plus,
    sellPct,
    twoSidedPct,
    hftPct,
    mktPF,
    dollarRoiPct,
    train23Roi,
    test13Roi,
    test13RoiLo,
    slip15Roi,
    slip25Roi,
    archetype,
  };
}

export async function auditTopTraders(ctx: WorkerContext) {
  const candidates = await ctx.sql<
    Array<{ wallet: string; score: number; metrics: ScoreMetrics; priority: number }>
  >`
    select
      s.wallet,
      s.score,
      s.metrics,
      (
        case when not (s.metrics ? 'audit') then 200 else 0 end
        + case when ca.wallet is not null then 100 else 0 end
        + case when s.watched then 50 else 0 end
      )::int as priority
    from trader_scores s
    left join (select distinct wallet from copy_assignments) ca on ca.wallet = s.wallet
    where s.eligible or ca.wallet is not null
    order by priority desc, s.score desc
    limit ${AUDIT_LIMIT}
  `;

  const staleCutoff = Date.now() - AUDIT_STALE_MS;
  let audited = 0;
  let failed = 0;
  for (const row of candidates) {
    const existingAudit = row.metrics?.audit;
    if (existingAudit?.auditedAt) {
      const ts = Date.parse(existingAudit.auditedAt);
      if (Number.isFinite(ts) && ts > staleCutoff) continue;
    }
    try {
      const audit = await auditWallet(ctx, row.wallet, row.metrics?.track ?? "veteran");
      const merged: ScoreMetrics = { ...row.metrics, audit };
      await ctx.db
        .update(traderScores)
        .set({ metrics: merged })
        .where(eq(traderScores.wallet, row.wallet));
      if (audit.lastTradeAt) {
        await ctx.db
          .update(traders)
          .set({
            lastActivityAt: sql`greatest(coalesce(${traders.lastActivityAt}, '1970-01-01'::timestamptz), ${audit.lastTradeAt}::timestamptz)`,
            updatedAt: new Date(),
          })
          .where(eq(traders.wallet, row.wallet));
      }
      audited += 1;
    } catch (error) {
      failed += 1;
      ctx.logger.warn({ wallet: row.wallet, err: error }, "не удалось провести OOS-аудит трейдера");
    }
  }
  ctx.logger.info({ audited, failed, total: candidates.length }, "OOS-аудит лидеров завершён");
  await ensureCopySource(ctx);
  return audited;
}
