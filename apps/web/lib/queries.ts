import {
  copyAssignments,
  jobRuns,
  leaderboardRows,
  pnlPoints,
  positions,
  traderScores,
  traders,
  trades,
} from "@leaderboard/db";
import type { ScoreMetrics } from "@leaderboard/scoring";
import { and, asc, desc, eq, gte, inArray, like, sql } from "drizzle-orm";
import { getDb } from "./db";

export type LeaderCard = {
  wallet: string;
  userName: string;
  profileImage: string;
  verified: boolean;
  xUsername: string;
  eligible: boolean;
  score: number;
  watched: boolean;
  copyCandidate: boolean;
  curve: string;
  reasons: string[];
  metrics: ScoreMetrics;
  lastActivityAt: Date | null;
  allTimeRealizedPnl: number | null;
  portfolioValue: number | null;
  distinctMarkets: number | null;
  joinDate: Date | null;
  computedAt: Date;
};

function asMetrics(value: unknown): ScoreMetrics {
  return value as ScoreMetrics;
}

function asReasons(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export async function copyAssignment() {
  const [row] = await getDb().select().from(copyAssignments).where(eq(copyAssignments.id, "paper")).limit(1);
  return row ?? null;
}

export async function listCopyAssignments() {
  const rows = await getDb()
    .select()
    .from(copyAssignments)
    .where(like(copyAssignments.id, "paper-%"))
    .orderBy(asc(copyAssignments.id));
  if (rows.length > 0) return rows;
  const legacy = await copyAssignment();
  return legacy ? [legacy] : [];
}

export async function listLeaders() {
  const rows = await getDb()
    .select({
      wallet: traders.wallet,
      userName: traders.userName,
      profileImage: traders.profileImage,
      verified: traders.verified,
      xUsername: traders.xUsername,
      eligible: traderScores.eligible,
      score: traderScores.score,
      watched: traderScores.watched,
      copyCandidate: traderScores.copyCandidate,
      curve: traderScores.curve,
      reasons: traderScores.reasons,
      metrics: traderScores.metrics,
      lastActivityAt: traders.lastActivityAt,
      allTimeRealizedPnl: traders.allTimeRealizedPnl,
      portfolioValue: traders.portfolioValue,
      distinctMarkets: traders.distinctMarkets,
      joinDate: traders.joinDate,
      computedAt: traderScores.computedAt,
    })
    .from(traderScores)
    .innerJoin(traders, eq(traders.wallet, traderScores.wallet));

  return rows.map((row) => ({
    ...row,
    metrics: asMetrics(row.metrics),
    reasons: asReasons(row.reasons),
  })) satisfies LeaderCard[];
}

export async function pnlSeries(wallets: string[]) {
  if (wallets.length === 0) return [];
  return getDb()
    .select({
      wallet: pnlPoints.wallet,
      ts: pnlPoints.ts,
      realizedPnl: pnlPoints.realizedPnl,
      positionPnl: pnlPoints.positionPnl,
      volumeUsdc: pnlPoints.volumeUsdc,
      tradeCount: pnlPoints.tradeCount,
    })
    .from(pnlPoints)
    .where(inArray(pnlPoints.wallet, wallets))
    .orderBy(asc(pnlPoints.ts));
}

export async function recentPoints(wallets: string[]) {
  if (wallets.length === 0) return [];
  const since = new Date(Date.now() - 120 * 86_400_000);
  return getDb()
    .select()
    .from(pnlPoints)
    .where(and(inArray(pnlPoints.wallet, wallets), gte(pnlPoints.ts, since)))
    .orderBy(asc(pnlPoints.ts));
}

export async function boardRanks(wallets: string[]) {
  if (wallets.length === 0) return [];
  return getDb().select().from(leaderboardRows).where(inArray(leaderboardRows.wallet, wallets));
}

export async function traderProfile(wallet: string) {
  const [row] = await getDb()
    .select({
      wallet: traders.wallet,
      userName: traders.userName,
      profileImage: traders.profileImage,
      verified: traders.verified,
      xUsername: traders.xUsername,
      eligible: traderScores.eligible,
      score: traderScores.score,
      watched: traderScores.watched,
      copyCandidate: traderScores.copyCandidate,
      curve: traderScores.curve,
      reasons: traderScores.reasons,
      metrics: traderScores.metrics,
      lastActivityAt: traders.lastActivityAt,
      allTimeRealizedPnl: traders.allTimeRealizedPnl,
      allTimePositionPnl: traders.allTimePositionPnl,
      portfolioValue: traders.portfolioValue,
      distinctMarkets: traders.distinctMarkets,
      biggestWin: traders.biggestWin,
      volumeUsdc: traders.volumeUsdc,
      tradeCount: traders.tradeCount,
      joinDate: traders.joinDate,
      computedAt: traderScores.computedAt,
    })
    .from(traders)
    .leftJoin(traderScores, eq(traderScores.wallet, traders.wallet))
    .where(eq(traders.wallet, wallet.toLowerCase()));
  if (!row) return null;
  return {
    ...row,
    metrics: row.metrics ? asMetrics(row.metrics) : null,
    reasons: asReasons(row.reasons),
  };
}

export async function traderPoints(wallet: string) {
  return getDb().select().from(pnlPoints).where(eq(pnlPoints.wallet, wallet)).orderBy(asc(pnlPoints.ts));
}

export async function traderPositions(wallet: string) {
  return getDb()
    .select()
    .from(positions)
    .where(eq(positions.wallet, wallet))
    .orderBy(desc(positions.currentValue));
}

export async function traderTrades(wallet: string) {
  return getDb()
    .select()
    .from(trades)
    .where(eq(trades.wallet, wallet))
    .orderBy(desc(trades.tradedAt))
    .limit(80);
}

export async function liveTrades() {
  return getDb()
    .select({
      dedupeKey: trades.dedupeKey,
      wallet: trades.wallet,
      userName: traders.userName,
      side: trades.side,
      title: trades.title,
      outcome: trades.outcome,
      size: trades.size,
      price: trades.price,
      usdcSize: trades.usdcSize,
      tradedAt: trades.tradedAt,
      eventSlug: trades.eventSlug,
    })
    .from(trades)
    .innerJoin(traders, eq(traders.wallet, trades.wallet))
    .innerJoin(traderScores, eq(traderScores.wallet, trades.wallet))
    .where(eq(traderScores.watched, true))
    .orderBy(desc(trades.tradedAt))
    .limit(80);
}

export async function recentJobs() {
  return getDb().select().from(jobRuns).orderBy(desc(jobRuns.startedAt)).limit(30);
}

export async function overviewCounts() {
  const db = getDb();
  const [people, enriched, watched, tradeCount] = await Promise.all([
    db.select({ value: sql<number>`count(*)::int` }).from(traders),
    db.select({ value: sql<number>`count(*)::int` }).from(traders).where(sql`${traders.enrichedAt} is not null`),
    db.select({ value: sql<number>`count(*)::int` }).from(traderScores).where(eq(traderScores.watched, true)),
    db.select({ value: sql<number>`count(*)::int` }).from(trades),
  ]);
  return {
    traders: Number(people[0]?.value ?? 0),
    enriched: Number(enriched[0]?.value ?? 0),
    watched: Number(watched[0]?.value ?? 0),
    trades: Number(tradeCount[0]?.value ?? 0),
  };
}
