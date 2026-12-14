import type { ActivityTrade, LeaderRow, PnlPoint, PositionRow, UserStats } from "./types";

export function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function asEpoch(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 10_000_000_000 ? Math.floor(value / 1000) : Math.floor(value);
  }
  if (typeof value === "string") {
    if (/^\d+$/.test(value)) return asEpoch(Number(value));
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return Math.floor(parsed / 1000);
  }
  return null;
}

export function asText(value: unknown) {
  return typeof value === "string" ? value : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

export function parsePnlPoint(value: unknown): PnlPoint | null {
  const row = record(value);
  if (!row) return null;
  const timestamp = asEpoch(row.timestamp);
  if (timestamp == null) return null;
  return {
    timestamp,
    realizedPnl: asNumber(row.realized_pnl),
    positionPnl: asNumber(row.position_pnl),
    volumeUsdc: asNumber(row.volume_usdc),
    tradeCount: asNumber(row.trade_count),
  };
}

export function parseLeader(value: unknown): LeaderRow | null {
  const row = record(value);
  if (!row) return null;
  const wallet = asText(row.user_id || row.proxy_wallet).toLowerCase();
  if (!wallet) return null;
  return {
    rank: asNumber(row.rank) ?? 0,
    wallet,
    userName: asText(row.user_name),
    pnl: asNumber(row.pnl) ?? 0,
    volume: asNumber(row.volume) ?? 0,
    profileImage: asText(row.profile_image),
    xUsername: asText(row.x_username),
    verified: row.verified === true,
  };
}

export function parseUserStats(body: unknown): UserStats | null {
  const envelope = record(body);
  const row = record(envelope?.data);
  if (!row) return null;
  const wallet = asText(row.proxy_wallet).toLowerCase();
  const join = asEpoch(row.join_date);
  return {
    wallet,
    distinctMarkets: asNumber(row.trades) ?? 0,
    biggestWin: asNumber(row.biggest_win) ?? 0,
    views: asNumber(row.views) ?? 0,
    joinDate: join && join > 0 ? join : null,
    allTime: parsePnlPoint(row.all_time_pnl),
  };
}

export function parseActivityTrade(value: unknown, fallbackWallet: string): ActivityTrade | null {
  const row = record(value);
  if (!row) return null;
  if (asText(row.type) && asText(row.type) !== "TRADE") return null;
  const timestamp = asEpoch(row.timestamp);
  if (timestamp == null) return null;
  const wallet = asText(row.proxy_wallet || row.wallet || fallbackWallet).toLowerCase();
  const outcomeIndex = asNumber(row.outcome_index);
  return {
    wallet,
    timestamp,
    transactionHash: asText(row.transaction_hash) || null,
    conditionId: asText(row.condition_id) || null,
    tokenId: asText(row.token_id || row.asset_id) || null,
    side: asText(row.side).toUpperCase() || null,
    size: asNumber(row.size ?? row.shares),
    sizeRaw: row.size != null ? String(row.size) : row.shares != null ? String(row.shares) : "",
    price: asNumber(row.price),
    priceRaw: row.price != null ? String(row.price) : "",
    usdcSize: asNumber(row.usdc_size ?? row.amount),
    title: asText(row.title),
    slug: asText(row.slug),
    eventSlug: asText(row.event_slug),
    outcome: asText(row.outcome),
    outcomeIndex: outcomeIndex == null || outcomeIndex === 999 ? null : outcomeIndex,
    isCombo: row.is_combo === true,
  };
}

export function parsePosition(value: unknown): PositionRow | null {
  const row = record(value);
  if (!row) return null;
  const wallet = asText(row.proxy_wallet).toLowerCase();
  const tokenId = asText(row.token_id);
  if (!wallet || !tokenId) return null;
  const outcomeIndex = asNumber(row.outcome_index);
  return {
    wallet,
    tokenId,
    conditionId: asText(row.condition_id),
    title: asText(row.title),
    slug: asText(row.slug),
    eventSlug: asText(row.event_slug),
    outcome: asText(row.outcome),
    outcomeIndex: outcomeIndex == null || outcomeIndex === 999 ? null : outcomeIndex,
    currentSize: asNumber(row.current_size),
    avgPrice: asNumber(row.avg_price),
    currentPrice: asNumber(row.current_price),
    currentValue: asNumber(row.current_value),
    unrealizedPnl: asNumber(row.unrealized_pnl),
    realizedPnl: asNumber(row.realized_pnl),
    totalPnl: asNumber(row.total_pnl),
    totalSize: asNumber(row.total_size),
    entryCostUsdc: asNumber(row.entry_cost_usdc),
    entryFeesUsdc: asNumber(row.entry_fees_usdc),
    percentPnl: asNumber(row.percent_pnl),
    status: asText(row.status),
    redeemable: row.redeemable === true,
    firstEntryAt: asEpoch(row.first_entry_at),
    lastEventAt: asEpoch(row.last_event_at),
  };
}

export function parsePortfolioValue(body: unknown): number | null {
  const envelope = record(body);
  const data = envelope && "data" in envelope ? envelope.data : body;
  if (typeof data === "number") return data;
  const row = record(data);
  if (!row) return null;
  for (const key of ["value", "portfolio_value", "amount", "total"]) {
    const parsed = asNumber(row[key]);
    if (parsed != null) return parsed;
  }
  return null;
}

export function parsePage<T>(body: unknown, map: (row: unknown) => T | null) {
  const envelope = record(body);
  const rows = Array.isArray(envelope?.data) ? envelope.data : Array.isArray(body) ? body : [];
  const pagination = record(envelope?.pagination);
  return {
    data: rows.map(map).filter((row): row is T => row != null),
    hasMore: pagination?.has_more === true,
    nextCursor: typeof pagination?.next_cursor === "string" ? pagination.next_cursor : null,
  };
}
