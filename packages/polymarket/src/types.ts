export type Page<T> = {
  data: T[];
  hasMore: boolean;
  nextCursor: string | null;
};

export type LeaderRow = {
  rank: number;
  wallet: string;
  userName: string;
  pnl: number;
  volume: number;
  profileImage: string;
  xUsername: string;
  verified: boolean;
};

export type PnlPoint = {
  timestamp: number;
  realizedPnl: number | null;
  positionPnl: number | null;
  volumeUsdc: number | null;
  tradeCount: number | null;
};

export type UserStats = {
  wallet: string;
  distinctMarkets: number;
  biggestWin: number;
  views: number;
  joinDate: number | null;
  allTime: PnlPoint | null;
};

export type ActivityTrade = {
  wallet: string;
  timestamp: number;
  transactionHash: string | null;
  conditionId: string | null;
  tokenId: string | null;
  side: string | null;
  size: number | null;
  sizeRaw: string;
  price: number | null;
  priceRaw: string;
  usdcSize: number | null;
  title: string;
  slug: string;
  eventSlug: string;
  outcome: string;
  outcomeIndex: number | null;
  isCombo: boolean;
};

export type PositionRow = {
  wallet: string;
  tokenId: string;
  conditionId: string;
  title: string;
  slug: string;
  eventSlug: string;
  outcome: string;
  outcomeIndex: number | null;
  currentSize: number | null;
  avgPrice: number | null;
  currentPrice: number | null;
  currentValue: number | null;
  unrealizedPnl: number | null;
  realizedPnl: number | null;
  totalPnl: number | null;
  totalSize: number | null;
  entryCostUsdc: number | null;
  entryFeesUsdc: number | null;
  percentPnl: number | null;
  status: string;
  redeemable: boolean;
  firstEntryAt: number | null;
  lastEventAt: number | null;
};

export type LeaderboardQuery = {
  timePeriod: "day" | "week" | "month" | "all";
  category?: string;
  sortBy?: "PNL" | "VOLUME";
  limit?: number;
  cursor?: string | null;
};

export type ActivityQuery = {
  user: string;
  type?: string;
  start?: number;
  end?: number;
  limit?: number;
  cursor?: string | null;
};

export type PositionsQuery = {
  user: string;
  status?: string;
  sortBy?: string;
  limit?: number;
  cursor?: string | null;
};
