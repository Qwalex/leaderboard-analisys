import Link from "next/link";
import { notFound } from "next/navigation";
import { EquityChart, MonthlyChart } from "@/components/Charts";
import { ago, days, money, monthLabel, percent, price, shares, shortWallet, signedMoney, signedPercent, stamp, tone } from "@/lib/format";
import { boardRanks, listCopyAssignments, traderPoints, traderPositions, traderProfile, traderTrades } from "@/lib/queries";
import { scoreTrader } from "@leaderboard/scoring";

export default async function TraderPage({ params }: { params: Promise<{ wallet: string }> }) {
  const { wallet } = await params;
  const profile = await traderProfile(wallet);
  if (!profile) notFound();
  const sources = await listCopyAssignments();
  const copied = sources.some((s) => s.wallet === profile.wallet);
  const [points, positions, trades, ranks] = await Promise.all([
    traderPoints(profile.wallet),
    traderPositions(profile.wallet),
    traderTrades(profile.wallet),
    boardRanks([profile.wallet]),
  ]);
  const series = points.map((point) => ({
    timestamp: Math.floor(point.ts.getTime() / 1000),
    realizedPnl: point.realizedPnl,
    positionPnl: point.positionPnl,
    volumeUsdc: point.volumeUsdc,
    tradeCount: point.tradeCount,
  }));
  const fresh = scoreTrader({
    now: Math.floor(Date.now() / 1000),
    joinDate: profile.joinDate ? Math.floor(profile.joinDate.getTime() / 1000) : null,
    lastActivityAt: profile.lastActivityAt ? Math.floor(profile.lastActivityAt.getTime() / 1000) : null,
    realizedPnl: profile.allTimeRealizedPnl,
    biggestWin: profile.biggestWin,
    distinctMarkets: profile.distinctMarkets,
    volumeUsdc: profile.volumeUsdc,
    points: series,
  });
  const equity = series.map((point) => ({
    label: new Date(point.timestamp * 1000).toLocaleDateString("ru-RU", { month: "short", day: "numeric" }),
    realized: point.realizedPnl,
    position: point.positionPnl,
  }));
  const months = fresh.months
    .filter((month) => month.delta != null)
    .map((month) => ({ label: monthLabel(month.month), delta: month.delta }));
  const metrics = profile.metrics;
  const step = Math.max(1, Math.ceil(equity.length / 360));
  const chart = equity.filter((_, index) => index % step === 0 || index === equity.length - 1);

  return (
    <>
      <p className="muted">
        <Link href="/">← Лидеры</Link>
      </p>
      <header className="page-head">
        <div className="person">
          {profile.profileImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={profile.profileImage} alt="" />
          ) : (
            <span className="avatar">{(profile.userName || "?").slice(0, 1)}</span>
          )}
          <div>
            <h1>{profile.userName || "Без имени"}</h1>
            <p className="lede">
              <a href={`https://polymarket.com/profile/${profile.wallet}`} target="_blank" rel="noreferrer">
                {shortWallet(profile.wallet)}
              </a>
              {profile.xUsername ? ` · @${profile.xUsername}` : ""}
              {profile.verified ? " · verified" : ""}
            </p>
          </div>
        </div>
        <div>
          <div className="score">{profile.score == null ? "—" : profile.score.toFixed(0)}</div>
          <div className="muted">{copied ? "источник бумажного копирования" : profile.watched ? "в наблюдении" : "не в топе"}</div>
        </div>
      </header>

      <section className="stats">
        <article className="stat">
          <span>All-time realized</span>
          <strong className={tone(profile.allTimeRealizedPnl)}>{money(profile.allTimeRealizedPnl)}</strong>
        </article>
        <article className="stat">
          <span>90 дней</span>
          <strong className={tone(metrics?.pnl90d)}>{signedMoney(metrics?.pnl90d)}</strong>
        </article>
        <article className="stat">
          <span>{fresh.metrics.roiDays != null && fresh.metrics.roiDays < 365 ? `ROI · ${fresh.metrics.roiDays} дн.` : "ROI за год"}</span>
          <strong className={tone(fresh.metrics.roi)}>{signedPercent(fresh.metrics.roi)}</strong>
        </article>
        <article className="stat">
          <span>Портфель</span>
          <strong>{money(profile.portfolioValue)}</strong>
        </article>
        <article className="stat">
          <span>Стаж / последняя сделка</span>
          <strong>
            {days(metrics?.ageDays)} · {ago(profile.lastActivityAt)}
          </strong>
        </article>
      </section>

      <section className="grid-2">
        <article className="panel">
          <header className="panel-head">
            <h2>Кривая результата</h2>
            <span className="pill">{fresh.curve === "position_pnl" ? "position PnL" : "realized PnL"}</span>
          </header>
          <EquityChart data={chart} />
        </article>
        <article className="panel">
          <header className="panel-head">
            <h2>{profile.eligible ? "Почему в списке" : "Почему не проходит"}</h2>
          </header>
          <ul className="reasons">
            {(profile.reasons.length ? profile.reasons : ["Профиль ещё не оценён"]).map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
          <p className="muted">Пересчёт: {stamp(profile.computedAt)}</p>
          {metrics ? (
            <div className="breakdown">
              <div><span>Стаж</span><b className="num">{metrics.tenureScore}</b></div>
              <div><span>Стабильность</span><b className="num">{metrics.consistencyScore}</b></div>
              <div><span>Рост кварталов</span><b className="num">{metrics.growthScore}</b></div>
              <div><span>Просадка</span><b className="num">{metrics.drawdownScore}</b></div>
              <div><span>Эффективность</span><b className="num">{metrics.efficiencyScore}</b></div>
              <div><span>Выборка</span><b className="num">{metrics.sampleScore}</b></div>
            </div>
          ) : null}
          <p className="muted">
            Ранги:{" "}
            {ranks.length === 0
              ? "нет на снятых досках"
              : ranks.slice(0, 8).map((rank) => `${rank.category}/${rank.timePeriod} #${rank.rank}`).join(" · ")}
          </p>
          {metrics?.audit ? (
            <p className="muted">
              OOS-аудит ({metrics.audit.archetype}, n={metrics.audit.nResolved}): WR {metrics.audit.winRatePct}% · Train{" "}
              {metrics.audit.train23Roi}% · Test {metrics.audit.test13Roi}% (lo {metrics.audit.test13RoiLo ?? "—"}%) ·
              Slip -2.5¢ {metrics.audit.slip25Roi}% · Холд {metrics.audit.medHoldHrs ?? "—"}ч · &gt;=90¢{" "}
              {metrics.audit.pctBuys90Plus}%
            </p>
          ) : null}
        </article>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Месячные приращения</h2>
          <span className="pill">{percent(metrics?.positiveMonthRatio)} плюсовых</span>
        </header>
        <MonthlyChart data={months} />
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Открытые живые позиции</h2>
          <span className="pill">
            {positions.filter((p) => !p.redeemable && (p.currentPrice ?? 0) > 0.002 && (p.currentPrice ?? 1) < 0.998).length}{" "}
            живых / {positions.length} всего
          </span>
        </header>
        {positions.filter((p) => !p.redeemable && (p.currentPrice ?? 0) > 0.002 && (p.currentPrice ?? 1) < 0.998).length === 0 ? (
          <p className="muted">Нет живых открытых позиций (невыкупленные разрешённые $0/$1 скрыты).</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Рынок</th>
                  <th>Исход</th>
                  <th>Размер</th>
                  <th>Вход</th>
                  <th>Цена</th>
                  <th>Стоимость</th>
                  <th>Нереализ.</th>
                </tr>
              </thead>
              <tbody>
                {positions
                  .filter((p) => !p.redeemable && (p.currentPrice ?? 0) > 0.002 && (p.currentPrice ?? 1) < 0.998)
                  .map((position) => (
                  <tr key={position.tokenId}>
                    <td>
                      {position.eventSlug ? (
                        <a href={`https://polymarket.com/event/${position.eventSlug}`} target="_blank" rel="noreferrer">
                          {position.title || "рынок"}
                        </a>
                      ) : (
                        position.title || "—"
                      )}
                    </td>
                    <td>{position.outcome || "—"}</td>
                    <td className="num">{shares(position.currentSize)}</td>
                    <td className="num">{price(position.avgPrice)}</td>
                    <td className="num">{price(position.currentPrice)}</td>
                    <td className="num">{money(position.currentValue, true)}</td>
                    <td className={`num ${tone(position.unrealizedPnl)}`}>{signedMoney(position.unrealizedPnl)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Сделки</h2>
        </header>
        {trades.length === 0 ? (
          <p className="muted">История сделок подгружается, когда кошелёк попадает в наблюдение.</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Время</th>
                  <th>Сторона</th>
                  <th>Рынок</th>
                  <th>Цена</th>
                  <th>Шары</th>
                  <th>USDC</th>
                </tr>
              </thead>
              <tbody>
                {trades.map((trade) => (
                  <tr key={trade.dedupeKey}>
                    <td className="num">{stamp(trade.tradedAt)}</td>
                    <td className={trade.side === "BUY" ? "up" : "down"}>{trade.side}</td>
                    <td>
                      {trade.title || "—"}
                      {trade.outcome ? <small className="muted"> {trade.outcome}</small> : null}
                    </td>
                    <td className="num">{price(trade.price)}</td>
                    <td className="num">{shares(trade.size)}</td>
                    <td className="num">{money(trade.usdcSize, true)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
