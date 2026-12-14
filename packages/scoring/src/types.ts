export type CurveKind = "position_pnl" | "realized_pnl";
export type EligibilityTrack = "veteran" | "rising" | "rejected";
export type StrategyArchetype =
  | "CLEAN_OOS"
  | "RISING_OOS"
  | "PROMISING"
  | "BOND_90+"
  | "HFT_MM"
  | "SELL_ONLY"
  | "NOISY"
  | "UNAUDITED";

export type PnlPointInput = {
  timestamp: number;
  realizedPnl: number | null;
  positionPnl: number | null;
  volumeUsdc: number | null;
  tradeCount: number | null;
};

export type ScoreThresholds = {
  minAgeDays: number;
  maxInactiveDays: number;
  minDistinctMarkets: number;
  minActiveMonths: number;
  minPositiveMonthRatio: number;
  maxBiggestWinShare: number;
};

export const defaultThresholds: ScoreThresholds = {
  minAgeDays: 180,
  maxInactiveDays: 14,
  minDistinctMarkets: 25,
  minActiveMonths: 6,
  minPositiveMonthRatio: 0.55,
  maxBiggestWinShare: 0.55,
};

export type ScoreInput = {
  now: number;
  joinDate: number | null;
  lastActivityAt: number | null;
  realizedPnl: number | null;
  biggestWin: number | null;
  distinctMarkets: number | null;
  volumeUsdc: number | null;
  points: PnlPointInput[];
  thresholds?: Partial<ScoreThresholds>;
};

export type MonthBar = {
  month: string;
  delta: number | null;
  active: boolean;
};

export type AuditMetrics = {
  auditedAt: string;
  lastTradeAt?: string | null;
  nResolved: number;
  unredeemedCnt: number;
  winRatePct: number;
  avgEntryPx: number;
  medHoldHrs: number | null;
  feeBps: number;
  pctBuys90Plus: number;
  sellPct: number;
  twoSidedPct: number;
  hftPct: number;
  mktPF: number;
  dollarRoiPct: number;
  train23Roi: number;
  test13Roi: number;
  test13RoiLo: number | null;
  slip15Roi: number;
  slip25Roi: number;
  archetype: StrategyArchetype;
};

export type ScoreMetrics = {
  ageDays: number | null;
  inactiveDays: number | null;
  realizedPnl: number | null;
  distinctMarkets: number | null;
  activeMonths: number;
  measurableMonths: number;
  positiveMonthRatio: number | null;
  biggestWinShare: number | null;
  pnl90d: number | null;
  pnl30d: number | null;
  roi: number | null;
  roiDays: number | null;
  roi90d: number | null;
  maxDrawdown: number | null;
  recentDd180: number | null;
  r2_180: number | null;
  posWeekRatio: number | null;
  profitFactor: number | null;
  top1DayShare: number | null;
  tradesPerDay90: number | null;
  track: EligibilityTrack;
  quarters: Array<number | null>;
  tenureScore: number;
  consistencyScore: number;
  growthScore: number;
  drawdownScore: number;
  efficiencyScore: number;
  sampleScore: number;
  rawScore: number;
  curve: CurveKind;
  audit?: AuditMetrics;
};

export type PeriodRoi = {
  roi: number | null;
  days: number | null;
};

export type ScoreResult = {
  eligible: boolean;
  score: number;
  curve: CurveKind;
  metrics: ScoreMetrics;
  reasons: string[];
  months: MonthBar[];
};
