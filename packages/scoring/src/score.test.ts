import { describe, expect, it } from "vitest";
import { periodRoi, scoreTrader } from "./score";
import { selectWatchlist } from "./watchlist";
import type { PnlPointInput } from "./types";

const DAY = 86_400;
const NOW = Date.UTC(2026, 11, 9, 12, 0, 0) / 1000;

function dailySeries(days: number, step: number): PnlPointInput[] {
  const points: PnlPointInput[] = [];
  for (let day = days; day >= 0; day -= 1) {
    const index = days - day;
    const realized = index * step;
    points.push({
      timestamp: NOW - day * DAY,
      realizedPnl: realized,
      positionPnl: realized + 5,
      volumeUsdc: 50_000 + index * 100,
      tradeCount: index + 1,
    });
  }
  return points;
}

describe("scoreTrader", () => {
  it("пропускает давнего трейдера с устойчивым ростом", () => {
    const result = scoreTrader({
      now: NOW,
      joinDate: NOW - 400 * DAY,
      lastActivityAt: NOW - 2 * DAY,
      realizedPnl: 4000,
      biggestWin: 200,
      distinctMarkets: 40,
      volumeUsdc: 80_000,
      points: dailySeries(400, 10),
    });

    expect(result.eligible).toBe(true);
    expect(result.score).toBeGreaterThan(50);
    expect(result.curve).toBe("position_pnl");
    expect(result.metrics.positiveMonthRatio).toBeGreaterThan(0.9);
    expect(result.metrics.pnl90d).toBeGreaterThan(0);
    expect(result.metrics.maxDrawdown).toBeGreaterThan(-0.001);
    expect(result.metrics.activeMonths).toBeGreaterThanOrEqual(6);
  });

  it("отсекает разовый выигрыш", () => {
    const result = scoreTrader({
      now: NOW,
      joinDate: NOW - 400 * DAY,
      lastActivityAt: NOW - DAY,
      realizedPnl: 4000,
      biggestWin: 3500,
      distinctMarkets: 40,
      volumeUsdc: 80_000,
      points: dailySeries(400, 10),
    });

    expect(result.eligible).toBe(false);
    expect(result.score).toBe(0);
    expect(result.reasons.join(" ")).toMatch(/разов/i);
  });

  it("отсекает того, кто давно не торгует", () => {
    const result = scoreTrader({
      now: NOW,
      joinDate: NOW - 400 * DAY,
      lastActivityAt: NOW - 40 * DAY,
      realizedPnl: 4000,
      biggestWin: 200,
      distinctMarkets: 40,
      volumeUsdc: 80_000,
      points: dailySeries(400, 10),
    });

    expect(result.eligible).toBe(false);
    expect(result.reasons.join(" ")).toMatch(/назад/);
  });

  it("не превращает пропуск в ряде в ноль и ложную просадку", () => {
    const points: PnlPointInput[] = [
      {
        timestamp: NOW - 10 * DAY,
        realizedPnl: 100,
        positionPnl: null,
        volumeUsdc: 1000,
        tradeCount: 10,
      },
      {
        timestamp: NOW - 9 * DAY,
        realizedPnl: null,
        positionPnl: null,
        volumeUsdc: null,
        tradeCount: null,
      },
      {
        timestamp: NOW - 8 * DAY,
        realizedPnl: 120,
        positionPnl: null,
        volumeUsdc: 1100,
        tradeCount: 12,
      },
    ];
    const result = scoreTrader({
      now: NOW,
      joinDate: NOW - 400 * DAY,
      lastActivityAt: NOW - DAY,
      realizedPnl: 120,
      biggestWin: 10,
      distinctMarkets: 30,
      volumeUsdc: 1100,
      points,
    });

    expect(result.curve).toBe("realized_pnl");
    expect(result.metrics.maxDrawdown).toBeGreaterThan(-0.05);
  });

  it("не считает просадку от копеечного пика в начале кривой", () => {
    const points: PnlPointInput[] = [
      {
        timestamp: NOW - 20 * DAY,
        realizedPnl: 0.001,
        positionPnl: null,
        volumeUsdc: 10,
        tradeCount: 1,
      },
      {
        timestamp: NOW - 10 * DAY,
        realizedPnl: -1000,
        positionPnl: null,
        volumeUsdc: 5000,
        tradeCount: 20,
      },
      {
        timestamp: NOW - DAY,
        realizedPnl: 10_000,
        positionPnl: null,
        volumeUsdc: 20_000,
        tradeCount: 40,
      },
    ];
    const result = scoreTrader({
      now: NOW,
      joinDate: NOW - 400 * DAY,
      lastActivityAt: NOW - DAY,
      realizedPnl: 10_000,
      biggestWin: 500,
      distinctMarkets: 30,
      volumeUsdc: 20_000,
      points,
    });
    expect(result.metrics.maxDrawdown).toBeGreaterThan(-0.01);
  });

  it("считает месячное приращение разностью, а не суммой накопленного", () => {
    const points: PnlPointInput[] = [
      {
        timestamp: Date.UTC(2026, 0, 31) / 1000,
        realizedPnl: 100,
        positionPnl: 100,
        volumeUsdc: 1000,
        tradeCount: 10,
      },
      {
        timestamp: Date.UTC(2026, 1, 27) / 1000,
        realizedPnl: 130,
        positionPnl: 130,
        volumeUsdc: 1500,
        tradeCount: 20,
      },
    ];
    const result = scoreTrader({
      now: Date.UTC(2026, 1, 28) / 1000,
      joinDate: Date.UTC(2025, 0, 1) / 1000,
      lastActivityAt: Date.UTC(2026, 1, 27) / 1000,
      realizedPnl: 130,
      biggestWin: 10,
      distinctMarkets: 30,
      volumeUsdc: 1500,
      points,
    });
    const february = result.months.find((month) => month.month === "2026-02");
    expect(february?.delta).toBe(30);
  });

  it("допускает Rising Star (60–179 дн.) с высокой линейностью и стабильными неделями", () => {
    const result = scoreTrader({
      now: NOW,
      joinDate: NOW - 95 * DAY,
      lastActivityAt: NOW - DAY,
      realizedPnl: 45_000,
      biggestWin: 4_000,
      distinctMarkets: 60,
      volumeUsdc: 300_000,
      points: dailySeries(95, 450),
    });
    expect(result.eligible).toBe(true);
    expect(result.metrics.track).toBe("rising");
    expect(result.metrics.r2_180).toBeGreaterThan(0.95);
    expect(result.metrics.posWeekRatio).toBeGreaterThan(0.9);
  });

  it("штрафует HFT-бота с >500 сделками в день и ультранизким ROI", () => {
    const hftPoints = dailySeries(220, 10).map((p, idx) => ({
      ...p,
      volumeUsdc: 100_000 + idx * 50_000,
      tradeCount: (idx + 1) * 1200,
    }));
    const hft = scoreTrader({
      now: NOW,
      joinDate: NOW - 220 * DAY,
      lastActivityAt: NOW - DAY,
      realizedPnl: 2200,
      biggestWin: 100,
      distinctMarkets: 500,
      volumeUsdc: 11_000_000,
      points: hftPoints,
    });
    const clean = scoreTrader({
      now: NOW,
      joinDate: NOW - 220 * DAY,
      lastActivityAt: NOW - DAY,
      realizedPnl: 22_000,
      biggestWin: 1_500,
      distinctMarkets: 80,
      volumeUsdc: 180_000,
      points: dailySeries(220, 100),
    });
    expect(clean.score).toBeGreaterThan(hft.score + 20);
  });
});

describe("periodRoi", () => {
  it("за полный год делит прирост на оборот этого года", () => {
    const points: PnlPointInput[] = [];
    for (let ago = 400; ago >= 0; ago -= 10) {
      const age = 400 - ago;
      points.push({
        timestamp: NOW - ago * DAY,
        realizedPnl: age * 10,
        positionPnl: age * 10,
        volumeUsdc: age * 1000,
        tradeCount: age,
      });
    }
    const result = periodRoi(points, NOW);
    expect(result.days).toBe(365);
    expect(result.roi).toBeCloseTo(0.01, 5);
  });

  it("короче года берёт весь стаж и не подменяет пропуск оборота нулём", () => {
    const points: PnlPointInput[] = [
      {
        timestamp: NOW - 200 * DAY,
        realizedPnl: 100,
        positionPnl: 100,
        volumeUsdc: 1000,
        tradeCount: 10,
      },
      {
        timestamp: NOW - 100 * DAY,
        realizedPnl: 150,
        positionPnl: null,
        volumeUsdc: null,
        tradeCount: null,
      },
      {
        timestamp: NOW,
        realizedPnl: 180,
        positionPnl: 180,
        volumeUsdc: 2000,
        tradeCount: 20,
      },
    ];
    const result = periodRoi(points, NOW);
    expect(result.days).toBe(200);
    expect(result.roi).toBeCloseTo(0.08, 5);
  });

  it("не показывает ROI, если окно короче 90 дней", () => {
    const result = periodRoi(
      [
        {
          timestamp: NOW - 40 * DAY,
          realizedPnl: 10,
          positionPnl: 10,
          volumeUsdc: 100,
          tradeCount: 1,
        },
        {
          timestamp: NOW,
          realizedPnl: 30,
          positionPnl: 30,
          volumeUsdc: 400,
          tradeCount: 2,
        },
      ],
      NOW,
    );
    expect(result.roi).toBeNull();
  });
});

describe("selectWatchlist", () => {
  it("оставляет человека из буфера ещё на один цикл", () => {
    const ranked = [
      { wallet: "a", eligible: true, score: 100 },
      { wallet: "b", eligible: true, score: 90 },
      { wallet: "c", eligible: true, score: 80 },
      { wallet: "d", eligible: true, score: 70 },
    ];
    expect(
      selectWatchlist({ ranked, previouslyWatched: ["c"], size: 2, buffer: 3 }),
    ).toEqual(["a", "b", "c"]);
    expect(
      selectWatchlist({ ranked, previouslyWatched: ["d"], size: 2, buffer: 3 }),
    ).toEqual(["a", "b"]);
  });
});
