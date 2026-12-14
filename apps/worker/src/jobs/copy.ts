import { copyAssignments, ingestCursors, traders, trades } from "@leaderboard/db";
import { and, desc, eq, gte, inArray, like, sql } from "drizzle-orm";
import type { WorkerContext } from "../context";

const MAX_SLOTS = 25;

/**
 * Проверенная OOS (2/3 train -> 1/3 test, test_lo > 0, slip -2.5c >= +5%, hold >= 3.7h)
 * некоррелированная корзина из 4 лидеров (AI Arena, Daily City Weather, Politics/Mentions, Tier-1 Esports).
 * Используется при инициализации корзины (при замене устаревшего одиночного слота `paper`),
 * а также свободные слоты добираются автоматически из OOS-аудита.
 */
const VERIFIED_BASKET_SEED = [
  {
    id: "paper-1",
    wallet: "0xa2770432a5e6bd24c347c976b0d815db1f2c1182",
    userName: "0xA2770432 (AI Arena)",
    score: 84.8,
  },
  {
    id: "paper-2",
    wallet: "0x65f7226a82e093e5115e47ec2f4f7e733cd28b98",
    userName: "0x65f7226a (City Weather)",
    score: 67.4,
  },
  {
    id: "paper-3",
    wallet: "0x66c1a6fe836ff555ca32848646acedbbe93bfa3f",
    userName: "QuantDeLaFugazi",
    score: 72.4,
  },
  {
    id: "paper-4",
    wallet: "0x92839e2d4f467ae41dc141913585afad1d474277",
    userName: "wangyou1288",
    score: 70.8,
  },
] as const;

export async function activeCopyAssignments(ctx: WorkerContext) {
  return ctx.db
    .select()
    .from(copyAssignments)
    .where(like(copyAssignments.id, "paper-%"))
    .orderBy(copyAssignments.id);
}

/**
 * Поддерживает мульти-лидерную корзину (до MAX_SLOTS слотов `paper-1`..`paper-10`).
 * - Старый одиночный слот `paper` (WarriorPooh) мигрируется на проверенную 4-ку без реплея старых сделок.
 * - Гарантирует, что все кошельки корзины есть в `traders` и `ingest_cursors` с watermark >= assignedAt.
 * - Свободные слоты добирает из активных OOS-подтверждённых лидеров (CLEAN_OOS / RISING_OOS, сделки за 14д, без HFT и бонд-фармеров).
 */
export async function ensureCopySource(ctx: WorkerContext) {
  let slots = await activeCopyAssignments(ctx);
  const now = new Date();

  if (slots.length === 0) {
    // Заменяем устаревший одиночный слот `paper` на некоррелированную OOS-корзину из 4 лидеров
    await ctx.db.delete(copyAssignments).where(eq(copyAssignments.id, "paper"));
    for (const seed of VERIFIED_BASKET_SEED) {
      await ctx.db
        .insert(traders)
        .values({ wallet: seed.wallet, userName: seed.userName, updatedAt: now })
        .onConflictDoNothing();
      await ctx.db
        .insert(copyAssignments)
        .values({
          id: seed.id,
          wallet: seed.wallet,
          userName: seed.userName,
          score: seed.score,
          assignedAt: now,
        })
        .onConflictDoNothing();
      await ctx.db
        .insert(ingestCursors)
        .values({ wallet: seed.wallet, stream: "activity", watermark: now, updatedAt: now })
        .onConflictDoUpdate({
          target: [ingestCursors.wallet, ingestCursors.stream],
          set: {
            watermark: sql`greatest(${ingestCursors.watermark}, ${now.toISOString()}::timestamptz)`,
            updatedAt: now,
          },
        });
    }
    slots = await activeCopyAssignments(ctx);
    ctx.logger.info(
      { slots: slots.map((s) => `${s.id}:${s.userName}`) },
      "корзина бумажного копирования инициализирована (4 OOS-лидера)",
    );
  }

  // Если слотов меньше MAX_SLOTS — добираем из OOS-аудита
  if (slots.length < MAX_SLOTS) {
    const takenWallets = new Set(slots.map((s) => s.wallet.toLowerCase()));
    const candidates = await ctx.sql<Array<{ wallet: string; user_name: string; score: number }>>`
      select t.wallet, t.user_name, s.score
      from trader_scores s
      join traders t on t.wallet = s.wallet
      where s.eligible
        and (s.metrics->'audit'->>'archetype') in ('CLEAN_OOS', 'RISING_OOS')
        and coalesce((s.metrics->'audit'->>'test13RoiLo')::float, -99) > 0
        and coalesce((s.metrics->'audit'->>'slip25Roi')::float, -99) >= 3.0
        and (
          coalesce((s.metrics->'audit'->>'medHoldHrs')::float, 0) >= 2.0
          or (
            coalesce((s.metrics->'audit'->>'medHoldHrs')::float, -1) = 0
            and coalesce((s.metrics->'audit'->>'twoSidedPct')::float, 100) <= 10
          )
        )
        and coalesce((s.metrics->'audit'->>'pctBuys90Plus')::float, 100) <= 40
        and coalesce((s.metrics->'audit'->>'twoSidedPct')::float, 100) <= 30
        and coalesce((s.metrics->'audit'->>'sellPct')::float, 100) <= 80
        and coalesce((s.metrics->'audit'->>'hftPct')::float, 100) = 0
        and (
          (
            (s.metrics->'audit'->>'lastTradeAt') is not null
            and (s.metrics->'audit'->>'lastTradeAt')::timestamptz > now() - interval '14 days'
          )
          or t.last_activity_at > now() - interval '14 days'
          or exists (
            select 1 from trades tr
            where tr.wallet = t.wallet and tr.traded_at > now() - interval '14 days'
          )
        )
      order by coalesce((s.metrics->'audit'->>'slip25Roi')::float, 0) desc, s.score desc
      limit 50
    `;
    const usedIds = new Set(slots.map((s) => s.id));
    const added: string[] = [];
    for (const c of candidates) {
      if (slots.length >= MAX_SLOTS) break;
      if (takenWallets.has(c.wallet.toLowerCase())) continue;
      let nextId = "";
      for (let i = 1; i <= MAX_SLOTS; i += 1) {
        if (!usedIds.has(`paper-${i}`)) {
          nextId = `paper-${i}`;
          break;
        }
      }
      if (!nextId) break;
      await ctx.db
        .insert(copyAssignments)
        .values({
          id: nextId,
          wallet: c.wallet,
          userName: c.user_name || c.wallet.slice(0, 10),
          score: c.score,
          assignedAt: now,
        })
        .onConflictDoNothing();
      await ctx.db
        .insert(ingestCursors)
        .values({ wallet: c.wallet, stream: "activity", watermark: now, updatedAt: now })
        .onConflictDoUpdate({
          target: [ingestCursors.wallet, ingestCursors.stream],
          set: {
            watermark: sql`greatest(${ingestCursors.watermark}, ${now.toISOString()}::timestamptz)`,
            updatedAt: now,
          },
        });
      usedIds.add(nextId);
      takenWallets.add(c.wallet.toLowerCase());
      added.push(`${nextId}:${c.user_name || c.wallet.slice(0, 10)}`);
      slots = await activeCopyAssignments(ctx);
    }
    if (added.length > 0) {
      ctx.logger.info({ added, totalSlots: slots.length }, "добавлены новые активные OOS-лидеры в корзину копирования");
    }
  }

  return slots.map((s) => s.wallet);
}

type StoredTrade = typeof trades.$inferSelect;

async function effectivePortfolioUsdc(ctx: WorkerContext, wallet: string, reported: number | null | undefined) {
  const since30d = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const rows = await ctx.sql<Array<{ med_mkt: number | null }>>`
    select percentile_cont(0.5) within group (order by mkt_usd) as med_mkt
    from (
      select condition_id, sum(usdc_size) as mkt_usd
      from trades
      where wallet = ${wallet} and side = 'BUY' and traded_at > ${since30d} and usdc_size > 0
      group by condition_id
    ) sub
  `;
  const med = Number(rows[0]?.med_mkt ?? 0);
  // Зажимаем условный портфель лидера в коридор [20 × медиана, 40 × медиана]:
  // - пол 20× делает обычную 1×-ставку лидера ~5% нашего счёта (а не 10–12%), оставляя запас для 4×–5× conviction-ставок
  //   без обрезки в MAX_POS_SHARE (35%);
  // - потолок 40× не даёт китам с портфелями $100k–$300k утопить наш счёт в accum < $1.
  if (med > 0) {
    const floorBase = med * 20;
    const capBase = med * 40;
    if (reported != null && Number.isFinite(reported) && reported >= 500) {
      return Math.max(floorBase, Math.min(reported, capBase));
    }
    return Math.max(floorBase, 100);
  }
  if (reported != null && Number.isFinite(reported) && reported >= 1_000) {
    return reported;
  }
  return Math.max(reported ?? 0, 2_500);
}

export async function forwardCopy(ctx: WorkerContext, inserted: StoredTrade[]) {
  if (!ctx.config.copyUrl || !ctx.config.copySecret) return;
  const slots = await activeCopyAssignments(ctx);
  if (slots.length === 0) return;

  const wallets = slots.map((s) => s.wallet);
  const traderRows = await ctx.db
    .select({ wallet: traders.wallet, portfolio: traders.portfolioValue })
    .from(traders)
    .where(inArray(traders.wallet, wallets));
  const portfolioByWallet = new Map(traderRows.map((r) => [r.wallet, r.portfolio]));

  for (const assignment of slots) {
    const retrying = assignment.lastStatus === "error";
    const walletInserted = inserted.filter((row) => row.wallet === assignment.wallet);
    if (walletInserted.length === 0 && !retrying) continue;

    const since = assignment.assignedAt.getTime();
    const missed = retrying
      ? await ctx.db
          .select()
          .from(trades)
          .where(and(eq(trades.wallet, assignment.wallet), gte(trades.tradedAt, assignment.assignedAt)))
          .orderBy(desc(trades.tradedAt))
          .limit(200)
      : [];

    const seen = new Set<string>();
    const fresh = [...missed, ...walletInserted].filter((row) => {
      if (row.wallet !== assignment.wallet || row.tradedAt.getTime() < since || seen.has(row.dedupeKey)) {
        return false;
      }
      seen.add(row.dedupeKey);
      return true;
    });
    const skipped = walletInserted.filter((row) => row.tradedAt.getTime() < since).length;
    if (skipped > 0) {
      ctx.logger.info({ slot: assignment.id, wallet: assignment.wallet, skipped }, "старые сделки копирования пропущены");
    }
    if (fresh.length === 0) continue;

    const portfolioUsdc = await effectivePortfolioUsdc(ctx, assignment.wallet, portfolioByWallet.get(assignment.wallet));
    const commands = fresh.map((row) => ({
      dedupeKey: row.dedupeKey,
      wallet: row.wallet,
      leaderSlot: assignment.id,
      leaderName: assignment.userName,
      leaderScore: assignment.score,
      tokenId: row.tokenId ?? "",
      conditionId: row.conditionId ?? "",
      side: row.side ?? "",
      price: row.price,
      size: row.size,
      usdcSize: row.usdcSize,
      portfolioUsdc,
      title: row.title,
      outcome: row.outcome,
      eventSlug: row.eventSlug || row.slug,
      tradedAt: row.tradedAt.toISOString(),
      isCombo: row.isCombo,
    }));

    try {
      const response = await fetch(ctx.config.copyUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-copy-secret": ctx.config.copySecret,
        },
        body: JSON.stringify({ commands }),
      });
      if (!response.ok) {
        const body = await response.text();
        throw new Error(`${response.status} ${body.slice(0, 180)}`);
      }
      await ctx.db
        .update(copyAssignments)
        .set({ lastSentAt: new Date(), lastStatus: "ok", lastError: null })
        .where(eq(copyAssignments.id, assignment.id));
      ctx.logger.info(
        { slot: assignment.id, wallet: assignment.wallet, userName: assignment.userName, commands: commands.length },
        "команды копирования отправлены",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await ctx.db
        .update(copyAssignments)
        .set({ lastStatus: "error", lastError: message.slice(0, 300) })
        .where(eq(copyAssignments.id, assignment.id));
      ctx.logger.warn({ err: message, slot: assignment.id, wallet: assignment.wallet }, "команда копирования не ушла");
    }
  }
}
