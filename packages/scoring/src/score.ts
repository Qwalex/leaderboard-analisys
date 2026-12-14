import {
  defaultThresholds,
  type CurveKind,
  type EligibilityTrack,
  type MonthBar,
  type PeriodRoi,
  type PnlPointInput,
  type ScoreInput,
  type ScoreMetrics,
  type ScoreResult,
  type ScoreThresholds,
} from "./types";

const DAY = 86_400;
const EPS = 1e-6;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function round1(value: number) {
  return Math.round(value * 10) / 10;
}

function round3(value: number) {
  return Math.round(value * 1000) / 1000;
}

function monthKey(timestamp: number) {
  const date = new Date(timestamp * 1000);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}`;
}

function curveValue(point: PnlPointInput, curve: CurveKind) {
  return curve === "position_pnl" ? point.positionPnl : point.realizedPnl;
}

export function chooseCurve(points: PnlPointInput[]): CurveKind {
  const withRealized = points.filter((point) => point.realizedPnl != null);
  if (withRealized.length === 0) return "realized_pnl";
  const covered = withRealized.filter((point) => point.positionPnl != null).length;
  return covered / withRealized.length >= 0.8 ? "position_pnl" : "realized_pnl";
}

function valueAtOrBefore(points: PnlPointInput[], curve: CurveKind, timestamp: number) {
  let found: number | null = null;
  for (const point of points) {
    if (point.timestamp > timestamp) break;
    const value = curveValue(point, curve);
    if (value != null) found = value;
  }
  return found;
}

function windowDelta(points: PnlPointInput[], curve: CurveKind, end: number, start: number) {
  const endValue = valueAtOrBefore(points, curve, end);
  const startValue = valueAtOrBefore(points, curve, start);
  if (endValue == null || startValue == null) return null;
  return endValue - startValue;
}

function volumeAtOrBefore(points: PnlPointInput[], timestamp: number) {
  let found: number | null = null;
  for (const point of points) {
    if (point.timestamp > timestamp) break;
    if (point.volumeUsdc != null) found = point.volumeUsdc;
  }
  return found;
}

function tradesAtOrBefore(points: PnlPointInput[], timestamp: number) {
  let found: number | null = null;
  for (const point of points) {
    if (point.timestamp > timestamp) break;
    if (point.tradeCount != null) found = point.tradeCount;
  }
  return found;
}

/** Прирост кривой за окно, делённый на оборот USDC за то же окно. Год, если ряд его покрывает, иначе весь стаж от 90 дней. */
export function periodRoi(points: PnlPointInput[], now: number): PeriodRoi {
  const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp);
  const curve = chooseCurve(sorted);
  const first = sorted.find((point) => curveValue(point, curve) != null);
  const last = [...sorted].reverse().find((point) => curveValue(point, curve) != null);
  if (!first || !last) return { roi: null, days: null };
  const end = Math.min(now, last.timestamp);
  const yearStart = end - 365 * DAY;
  const coversYear = first.timestamp <= yearStart;
  const start = coversYear ? yearStart : first.timestamp;
  const days = Math.round((end - start) / DAY);
  if (!coversYear && days < 90) return { roi: null, days };
  const profit = windowDelta(sorted, curve, end, start);
  const volumeEnd = volumeAtOrBefore(sorted, end);
  const volumeStart = volumeAtOrBefore(sorted, start);
  if (profit == null || volumeEnd == null || volumeStart == null) return { roi: null, days };
  const volume = volumeEnd - volumeStart;
  if (!(volume > 1)) return { roi: null, days };
  return { roi: profit / volume, days: coversYear ? 365 : days };
}

function maxDrawdown(values: number[]) {
  const positives = values.filter((value) => value > 0);
  if (values.length === 0 || positives.length === 0) return null;
  const floor = Math.max(...positives) * 0.01;
  let peak = -Infinity;
  let drawdown = 0;
  let measured = false;
  for (const value of values) {
    if (value > peak) peak = value;
    if (peak >= floor) {
      measured = true;
      const next = (value - peak) / peak;
      if (next < drawdown) drawdown = next;
    }
  }
  return measured ? drawdown : null;
}

function linearR2(values: number[]): number | null {
  const n = values.length;
  if (n < 10) return null;
  const mx = (n - 1) / 2;
  const my = values.reduce((s, y) => s + y, 0) / n;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < n; i += 1) {
    num += (i - mx) * (values[i] - my);
    denX += (i - mx) ** 2;
    denY += (values[i] - my) ** 2;
  }
  if (denX <= 0 || denY <= 0) return 0;
  if (num <= 0) return 0;
  const r = num / Math.sqrt(denX * denY);
  return round3(r * r);
}

function analyze(points: PnlPointInput[], now: number) {
  const sorted = [...points].sort((a, b) => a.timestamp - b.timestamp);
  const curve = chooseCurve(sorted);
  const validPts = sorted.filter((point) => curveValue(point, curve) != null);
  const values = validPts.map((point) => curveValue(point, curve) as number);

  const buckets = new Map<
    string,
    { curve: number | null; tradeCount: number | null; volumeUsdc: number | null }
  >();
  for (const point of sorted) {
    const key = monthKey(point.timestamp);
    const bucket = buckets.get(key) ?? { curve: null, tradeCount: null, volumeUsdc: null };
    const value = curveValue(point, curve);
    if (value != null) bucket.curve = value;
    if (point.tradeCount != null) bucket.tradeCount = point.tradeCount;
    if (point.volumeUsdc != null) bucket.volumeUsdc = point.volumeUsdc;
    buckets.set(key, bucket);
  }

  const months: MonthBar[] = [];
  const measurable: number[] = [];
  let activeMonths = 0;
  let prevCurve: number | null = null;
  let prevTrades: number | null = null;
  let prevVolume: number | null = null;
  let index = 0;
  for (const [month, bucket] of buckets) {
    let moved = false;
    if (bucket.tradeCount != null && prevTrades != null && bucket.tradeCount - prevTrades > EPS) {
      moved = true;
    }
    if (bucket.volumeUsdc != null && prevVolume != null && bucket.volumeUsdc - prevVolume > EPS) {
      moved = true;
    }
    let delta: number | null = null;
    if (bucket.curve != null && prevCurve != null) {
      delta = bucket.curve - prevCurve;
      measurable.push(delta);
      if (Math.abs(delta) > EPS) moved = true;
    } else if (
      index === 0 &&
      bucket.curve != null &&
      (Math.abs(bucket.curve) > EPS || (bucket.tradeCount ?? 0) > 0 || (bucket.volumeUsdc ?? 0) > 0)
    ) {
      moved = true;
    }
    if (moved) activeMonths += 1;
    months.push({ month, delta, active: moved });
    if (bucket.curve != null) prevCurve = bucket.curve;
    if (bucket.tradeCount != null) prevTrades = bucket.tradeCount;
    prevVolume = bucket.volumeUsdc ?? prevVolume;
    index += 1;
  }

  const positive = measurable.filter((delta) => delta > EPS).length;
  const last = sorted.at(-1);
  const endTs = last ? Math.min(now, last.timestamp) : now;

  // Recent 180d stability metrics (R2, weekly win rate, profit factor, recent DD, top-1-day share)
  const cutoff180 = endTs - 180 * DAY;
  const recentPts = validPts.filter((p) => p.timestamp >= cutoff180);
  const recentVals = recentPts.map((p) => curveValue(p, curve) as number);
  const r2_180 = linearR2(recentVals);

  const dailyDeltas: number[] = [];
  for (let i = 1; i < recentPts.length; i += 1) {
    const dt = (recentPts[i].timestamp - recentPts[i - 1].timestamp) / DAY;
    if (dt <= 0 || dt > 5) continue;
    const d = (curveValue(recentPts[i], curve) as number) - (curveValue(recentPts[i - 1], curve) as number);
    const dv =
      recentPts[i].volumeUsdc != null && recentPts[i - 1].volumeUsdc != null
        ? recentPts[i].volumeUsdc! - recentPts[i - 1].volumeUsdc!
        : 0;
    if (Math.abs(d) > 1e-3 || dv > 1) dailyDeltas.push(d);
  }

  let profitFactor: number | null = null;
  let top1DayShare: number | null = null;
  const pnl180 =
    recentVals.length >= 2 ? recentVals[recentVals.length - 1] - recentVals[0] : null;
  if (dailyDeltas.length >= 5) {
    const sumPos = dailyDeltas.filter((x) => x > 0).reduce((s, x) => s + x, 0);
    const sumNeg = Math.abs(dailyDeltas.filter((x) => x < 0).reduce((s, x) => s + x, 0));
    profitFactor = sumNeg > 1 ? Math.min(50, sumPos / sumNeg) : sumPos > 0 ? 15 : 0;
    if (pnl180 != null && pnl180 > 50) {
      const bestDay = Math.max(...dailyDeltas);
      top1DayShare = clamp(bestDay / pnl180, 0, 2);
    }
  }

  // Recent 180d drawdown relative to peak in window (floor = max(5% of end value, 500))
  let recentDd180: number | null = null;
  if (recentVals.length >= 5) {
    const endVal = recentVals[recentVals.length - 1];
    const peakFloor = Math.max(Math.abs(endVal) * 0.05, 500);
    let peak = -Infinity;
    let worstDd = 0;
    let measured = false;
    for (const v of recentVals) {
      if (v > peak) peak = v;
      if (peak >= peakFloor) {
        measured = true;
        const dd = (peak - v) / peak;
        if (dd > worstDd) worstDd = dd;
      }
    }
    recentDd180 = measured ? round3(worstDd) : 0;
  }

  // Weekly winrate (last 26 weeks)
  const wkBuckets = new Map<number, number>();
  for (const p of validPts) {
    if (p.timestamp < endTs - 182 * DAY) continue;
    wkBuckets.set(Math.floor(p.timestamp / (7 * DAY)), curveValue(p, curve) as number);
  }
  const wkVals = [...wkBuckets.entries()]
    .sort((a, b) => a[0] - b[0])
    .map((entry) => entry[1]);
  const wkDeltas: number[] = [];
  for (let i = 1; i < wkVals.length; i += 1) {
    const d = wkVals[i] - wkVals[i - 1];
    if (Math.abs(d) > 1) wkDeltas.push(d);
  }
  const posWeekRatio =
    wkDeltas.length >= 4 ? wkDeltas.filter((d) => d > 0).length / wkDeltas.length : null;

  // 90d ROI & trades/day
  const start90 = Math.max(validPts[0]?.timestamp ?? endTs, endTs - 90 * DAY);
  const pnl90d = windowDelta(sorted, curve, now, now - 90 * DAY);
  const pnl90Actual = windowDelta(sorted, curve, endTs, start90);
  const volEnd = volumeAtOrBefore(sorted, endTs);
  const volStart90 = volumeAtOrBefore(sorted, start90);
  const vol90 = volEnd != null && volStart90 != null ? volEnd - volStart90 : null;
  const roi90d = pnl90Actual != null && vol90 != null && vol90 > 50 ? pnl90Actual / vol90 : null;

  const tcEnd = tradesAtOrBefore(sorted, endTs);
  const tcStart90 = tradesAtOrBefore(sorted, start90);
  const span90Days = Math.max(1, (endTs - start90) / DAY);
  const tradesPerDay90 =
    tcEnd != null && tcStart90 != null && tcEnd >= tcStart90
      ? (tcEnd - tcStart90) / span90Days
      : null;

  return {
    curve,
    sorted,
    months,
    activeMonths,
    measurableMonths: measurable.length,
    positiveMonthRatio: measurable.length > 0 ? positive / measurable.length : null,
    maxDrawdown: maxDrawdown(values),
    recentDd180,
    r2_180,
    posWeekRatio,
    profitFactor,
    top1DayShare,
    tradesPerDay90,
    pnl30d: windowDelta(sorted, curve, now, now - 30 * DAY),
    pnl90d,
    roi90d,
    quarters: [
      windowDelta(sorted, curve, now - 180 * DAY, now - 270 * DAY),
      windowDelta(sorted, curve, now - 90 * DAY, now - 180 * DAY),
      windowDelta(sorted, curve, now, now - 90 * DAY),
    ] as Array<number | null>,
    lastTradeCount: last?.tradeCount ?? null,
    firstTimestamp: sorted[0]?.timestamp ?? null,
  };
}

function fmtDays(days: number) {
  return `${Math.floor(days)} дн.`;
}

function fmtUsd(value: number) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}

function fmtPct(value: number) {
  return `${Math.round(value * 100)}%`;
}

export function scoreTrader(input: ScoreInput): ScoreResult {
  const thresholds: ScoreThresholds = { ...defaultThresholds, ...input.thresholds };
  const series = analyze(input.points, input.now);
  const start = input.joinDate ?? series.firstTimestamp;
  const ageDays = start == null ? null : (input.now - start) / DAY;
  const inactiveDays =
    input.lastActivityAt == null ? null : (input.now - input.lastActivityAt) / DAY;
  const realized = input.realizedPnl;
  const biggestWinShare =
    realized != null && realized > 0 && input.biggestWin != null ? input.biggestWin / realized : null;

  const windowRoi = periodRoi(input.points, input.now);
  const allRoi =
    realized != null && realized > 0 && input.volumeUsdc != null && input.volumeUsdc > 0
      ? realized / input.volumeUsdc
      : null;
  const effRoi = series.roi90d ?? windowRoi.roi ?? allRoi ?? 0;

  // Upgraded v2 score (0..100): rewards smoothness (R2, weekly+monthly winrate, PF),
  // fresh 180d drawdown control, real directional ROI (>=3%), and penalizes HFT/thin-edge bots.
  const tenureScore =
    ageDays == null
      ? 0
      : clamp((ageDays - 60) / 360, 0, 1) * 10 +
        (series.top1DayShare != null
          ? clamp(1 - Math.max(0, series.top1DayShare - 0.15) / 0.4, 0, 1) * 5
          : 2.5);

  const consistencyScore =
    clamp(((series.posWeekRatio ?? series.positiveMonthRatio ?? 0) - 0.4) / 0.55, 0, 1) * 14 +
    (series.positiveMonthRatio ?? 0) * 11;

  const growthScore =
    clamp(series.r2_180 ?? 0, 0, 1) * 14 +
    clamp((Math.min(series.profitFactor ?? 1, 6) - 1) / 4, 0, 1) * 6 +
    ((series.pnl30d ?? 0) > 0 ? 5 : 0);

  const ddRef =
    series.recentDd180 != null
      ? series.recentDd180
      : series.maxDrawdown != null
        ? Math.abs(Math.min(0, series.maxDrawdown))
        : 0.5;
  const drawdownScore = clamp(1 - ddRef / 0.4, 0, 1) * 15;

  // Penalize <2.5% ROI (HFT/MM/bond farmers) and reward 4%..18% directional edge
  const efficiencyScore =
    effRoi < 0.02
      ? 0
      : effRoi < 0.035
        ? ((effRoi - 0.02) / 0.015) * 6
        : clamp((effRoi - 0.02) / 0.16, 0, 1) * 15;

  // Sample score rewards market breadth (25..250) without rewarding HFT 20k+ trade machines
  const marketScore =
    input.distinctMarkets != null && input.distinctMarkets > 0
      ? clamp(Math.log(input.distinctMarkets) / Math.log(250), 0, 1) * 5
      : 0;
  const hftPenalty =
    series.tradesPerDay90 != null && series.tradesPerDay90 > 500
      ? clamp((series.tradesPerDay90 - 500) / 500, 0, 1) * 20
      : 0;
  const sampleScore = marketScore;

  const rawScore = round1(
    clamp(
      tenureScore + consistencyScore + growthScore + drawdownScore + efficiencyScore + sampleScore - hftPenalty,
      0,
      100,
    ),
  );

  const checks: Array<{ ok: boolean; text: string }> = [
    {
      ok: ageDays != null && ageDays >= thresholds.minAgeDays,
      text:
        ageDays == null
          ? "Стаж неизвестен: нет даты регистрации и первой точки PnL"
          : ageDays >= thresholds.minAgeDays
            ? `Стаж ${fmtDays(ageDays)}`
            : `Стаж ${fmtDays(ageDays)} короче порога ${thresholds.minAgeDays} дн.`,
    },
    {
      ok: inactiveDays != null && inactiveDays >= -1 && inactiveDays <= thresholds.maxInactiveDays,
      text:
        inactiveDays == null
          ? "Нет свежей сделки в ленте активности"
          : inactiveDays <= thresholds.maxInactiveDays
            ? inactiveDays < 1
              ? "Последняя сделка сегодня"
              : `Последняя сделка ${fmtDays(inactiveDays)} назад`
            : `Последняя сделка ${fmtDays(inactiveDays)} назад, порог ${thresholds.maxInactiveDays} дн.`,
    },
    {
      ok: realized != null && realized > 0,
      text:
        realized != null && realized > 0
          ? `Накопленный realized PnL ${fmtUsd(realized)}`
          : "Накопленный realized PnL не положительный",
    },
    {
      ok: input.distinctMarkets != null && input.distinctMarkets >= thresholds.minDistinctMarkets,
      text:
        input.distinctMarkets == null
          ? "Число рынков неизвестно"
          : input.distinctMarkets >= thresholds.minDistinctMarkets
            ? `${input.distinctMarkets} разных рынков`
            : `Всего ${input.distinctMarkets} рынков, нужно от ${thresholds.minDistinctMarkets}`,
    },
    {
      ok: series.activeMonths >= thresholds.minActiveMonths,
      text:
        series.activeMonths >= thresholds.minActiveMonths
          ? `${series.activeMonths} месяцев с движением результата`
          : `Месяцев с движением результата: ${series.activeMonths}, нужно от ${thresholds.minActiveMonths}`,
    },
    {
      ok: series.measurableMonths >= thresholds.minActiveMonths - 1,
      text:
        series.measurableMonths >= thresholds.minActiveMonths - 1
          ? `${series.measurableMonths} месячных приращений`
          : `Мало месячных приращений: ${series.measurableMonths}`,
    },
    {
      ok:
        series.positiveMonthRatio != null &&
        series.positiveMonthRatio >= thresholds.minPositiveMonthRatio,
      text:
        series.positiveMonthRatio == null
          ? "Долю плюсовых месяцев посчитать нельзя: в ряде нет приращений"
          : series.positiveMonthRatio >= thresholds.minPositiveMonthRatio
            ? `Плюсовые месяцы: ${fmtPct(series.positiveMonthRatio)}`
            : `Плюсовые месяцы ${fmtPct(series.positiveMonthRatio)}, порог ${fmtPct(thresholds.minPositiveMonthRatio)}`,
    },
    {
      ok: biggestWinShare != null && biggestWinShare <= thresholds.maxBiggestWinShare,
      text:
        biggestWinShare == null
          ? "Нельзя сравнить крупнейший выигрыш с итоговым PnL"
          : biggestWinShare <= thresholds.maxBiggestWinShare
            ? `Крупнейший выигрыш — ${fmtPct(biggestWinShare)} итога`
            : `Крупнейший выигрыш ${fmtPct(biggestWinShare)} итога: разовый результат, а не серия`,
    },
    {
      ok: series.pnl90d != null && series.pnl90d > EPS,
      text:
        series.pnl90d == null
          ? "Прирост за 90 дней неизвестен"
          : series.pnl90d > EPS
            ? `За 90 дней результат вырос на ${fmtUsd(series.pnl90d)}`
            : `За 90 дней результат не растёт (${fmtUsd(series.pnl90d)})`,
    },
  ];

  const veteranOk = checks.every((check) => check.ok);
  const risingOk =
    !veteranOk &&
    ageDays != null &&
    ageDays >= 60 &&
    ageDays < thresholds.minAgeDays &&
    inactiveDays != null &&
    inactiveDays >= -1 &&
    inactiveDays <= thresholds.maxInactiveDays &&
    realized != null &&
    realized >= 15_000 &&
    input.distinctMarkets != null &&
    input.distinctMarkets >= thresholds.minDistinctMarkets &&
    biggestWinShare != null &&
    biggestWinShare <= thresholds.maxBiggestWinShare &&
    (series.r2_180 ?? 0) >= 0.8 &&
    (series.posWeekRatio ?? 0) >= 0.7 &&
    (series.recentDd180 ?? 1) <= 0.35 &&
    (series.roi90d ?? allRoi ?? 0) >= 0.04 &&
    (series.pnl30d ?? 0) > 0 &&
    (series.tradesPerDay90 ?? 0) <= 500;

  const eligible = veteranOk || risingOk;
  const track: EligibilityTrack = veteranOk ? "veteran" : risingOk ? "rising" : "rejected";

  const curveNote =
    series.curve === "position_pnl"
      ? "Просадка и месяцы считаются по position PnL"
      : "Просадка и месяцы считаются по realized PnL: position PnL в ряде не заполнен";
  const reasons = veteranOk
    ? [...checks.map((check) => check.text), curveNote]
    : risingOk
      ? [
          `Rising Star (${fmtDays(ageDays!)})`,
          `R² 180д = ${(series.r2_180 ?? 0).toFixed(2)}, плюсовых недель ${fmtPct(series.posWeekRatio ?? 0)}`,
          `Просадка 180д ${fmtPct(series.recentDd180 ?? 0)}, ROI 90д ${fmtPct(series.roi90d ?? allRoi ?? 0)}`,
          curveNote,
        ]
      : checks.filter((check) => !check.ok).map((check) => check.text);

  const metrics: ScoreMetrics = {
    ageDays,
    inactiveDays,
    realizedPnl: realized,
    distinctMarkets: input.distinctMarkets,
    activeMonths: series.activeMonths,
    measurableMonths: series.measurableMonths,
    positiveMonthRatio: series.positiveMonthRatio,
    biggestWinShare,
    pnl90d: series.pnl90d,
    pnl30d: series.pnl30d,
    roi: windowRoi.roi,
    roiDays: windowRoi.days,
    roi90d: series.roi90d,
    maxDrawdown: series.maxDrawdown,
    recentDd180: series.recentDd180,
    r2_180: series.r2_180,
    posWeekRatio: series.posWeekRatio,
    profitFactor: series.profitFactor != null ? round1(series.profitFactor) : null,
    top1DayShare: series.top1DayShare != null ? round3(series.top1DayShare) : null,
    tradesPerDay90: series.tradesPerDay90 != null ? round1(series.tradesPerDay90) : null,
    track,
    quarters: series.quarters,
    tenureScore: round1(tenureScore),
    consistencyScore: round1(consistencyScore),
    growthScore: round1(growthScore),
    drawdownScore: round1(drawdownScore),
    efficiencyScore: round1(efficiencyScore),
    sampleScore: round1(sampleScore),
    rawScore,
    curve: series.curve,
  };

  return {
    eligible,
    score: eligible ? rawScore : 0,
    curve: series.curve,
    metrics,
    reasons,
    months: series.months,
  };
}

export function equitySeries(points: PnlPointInput[]) {
  return [...points]
    .sort((a, b) => a.timestamp - b.timestamp)
    .map((point) => ({
      timestamp: point.timestamp,
      realizedPnl: point.realizedPnl,
      positionPnl: point.positionPnl,
    }));
}
