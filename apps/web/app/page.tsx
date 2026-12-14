import Link from "next/link";
import { periodRoi, type PnlPointInput } from "@leaderboard/scoring";
import { Sparkline } from "@/components/Sparkline";
import { ago, days, drawdown, money, percent, signedMoney, signedPercent, tone } from "@/lib/format";
import { boardRanks, listCopyAssignments, listLeaders, overviewCounts, pnlSeries, recentPoints } from "@/lib/queries";

function fmtHold(hours: number | null | undefined) {
  if (hours == null || !Number.isFinite(hours)) return "—";
  if (hours >= 48) return `${(hours / 24).toFixed(1)}д`;
  return `${hours.toFixed(0)}ч`;
}

function fmtSignedNumPct(value: number | null | undefined) {
  if (value == null || !Number.isFinite(value)) return "—";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)}%`;
}

export default async function HomePage() {
  const [leaders, counts, sources] = await Promise.all([listLeaders(), overviewCounts(), listCopyAssignments()]);
  const watched = leaders.filter((row) => row.watched).sort((a, b) => b.score - a.score);
  const eligible = leaders.filter((row) => row.eligible && !row.watched).sort((a, b) => b.score - a.score);
  const rejected = leaders
    .filter((row) => !row.eligible)
    .sort((a, b) => (b.metrics?.rawScore ?? 0) - (a.metrics?.rawScore ?? 0))
    .slice(0, 12);
  const shown = [...watched, ...eligible.slice(0, 10)];
  const shownWallets = shown.map((row) => row.wallet);
  const [points, series, ranks] = await Promise.all([
    recentPoints(shownWallets),
    pnlSeries(shownWallets),
    boardRanks(shownWallets),
  ]);
  const now = Math.floor(Date.now() / 1000);
  const curves = new Map<string, PnlPointInput[]>();
  for (const point of series) {
    const list = curves.get(point.wallet) ?? [];
    list.push({
      timestamp: Math.floor(point.ts.getTime() / 1000),
      realizedPnl: point.realizedPnl,
      positionPnl: point.positionPnl,
      volumeUsdc: point.volumeUsdc,
      tradeCount: point.tradeCount,
    });
    curves.set(point.wallet, list);
  }
  const roiOf = (wallet: string) => periodRoi(curves.get(wallet) ?? [], now);
  const spark = new Map<string, number[]>();
  for (const point of points) {
    const leader = shown.find((row) => row.wallet === point.wallet);
    const value = leader?.curve === "position_pnl" ? point.positionPnl : point.realizedPnl;
    if (value == null) continue;
    const list = spark.get(point.wallet) ?? [];
    list.push(value);
    spark.set(point.wallet, list);
  }
  const allTimeRank = new Map(
    ranks.filter((row) => row.category === "overall" && row.timePeriod === "all").map((row) => [row.wallet, row.rank]),
  );
  const nichesByWallet = new Map<string, string[]>();
  for (const row of ranks) {
    if (row.category === "overall" || row.timePeriod !== "all") continue;
    const list = nichesByWallet.get(row.wallet) ?? [];
    list.push(`${row.category}#${row.rank}`);
    nichesByWallet.set(row.wallet, list);
  }
  const copiedWallets = new Set(sources.map((s) => s.wallet));
  const scores = watched.map((row) => row.score);
  const median = scores.length ? scores.slice().sort((a, b) => a - b)[Math.floor(scores.length / 2)] : null;

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Кто стабильно богатеет</h1>
          <p className="lede">
            11 категорий Polymarket (all / month / week) → скоринг гладкости (R², DD 180д, анти-HFT, Rising Stars 60–179д) →
            OOS-аудит 2/3–1/3 с проверкой слиппеджа.
          </p>
          {sources.length > 0 ? (
            <p className="lede">
              Корзина бумажного копирования ({sources.length}):{" "}
              {sources.map((s, idx) => (
                <span key={s.id}>
                  {idx > 0 ? " · " : ""}
                  <Link href={`/traders/${s.wallet}`}>{s.userName || s.wallet.slice(0, 10)}</Link>
                  {s.lastSentAt ? ` (${ago(s.lastSentAt)})` : ""}
                  {s.lastError ? ` [! ${s.lastError.slice(0, 40)}]` : ""}
                </span>
              ))}
            </p>
          ) : (
            <p className="lede">Корзина копирования ждёт OOS-подтверждённых лидеров.</p>
          )}
        </div>
      </header>
      <section className="stats">
        <article className="stat">
          <span>В наблюдении</span>
          <strong>{counts.watched}</strong>
        </article>
        <article className="stat">
          <span>Медиана балла</span>
          <strong>{median == null ? "—" : median.toFixed(0)}</strong>
        </article>
        <article className="stat">
          <span>Профилей в базе</span>
          <strong>
            {counts.enriched}/{counts.traders}
          </strong>
        </article>
        <article className="stat">
          <span>Сделок в ленте</span>
          <strong>{counts.trades}</strong>
        </article>
      </section>

      <section className="panel">
        <header className="panel-head">
          <h2>Лидеры наблюдения</h2>
          <span className="pill">OOS 2/3 → 1/3 + анти-HFT</span>
        </header>
        {watched.length === 0 ? (
          <p className="empty">
            Список ещё пуст. Воркер снимает 11 категорий, обогащает профили и проводит OOS-аудит. Статус прогонов — на странице «Система».
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Трейдер</th>
                  <th>Балл</th>
                  <th>Стаж</th>
                  <th>All-time</th>
                  <th>90 дней</th>
                  <th>ROI</th>
                  <th>R² / DD180</th>
                  <th>Test 1/3 · Slip-2.5¢</th>
                  <th>Холд · Тип</th>
                  <th>120 дней</th>
                </tr>
              </thead>
              <tbody>
                {watched.map((row) => {
                  const audit = row.metrics.audit;
                  const niches = (nichesByWallet.get(row.wallet) ?? []).slice(0, 2).join(", ");
                  const dd180 = row.metrics.recentDd180 != null ? -row.metrics.recentDd180 : row.metrics.maxDrawdown;
                  return (
                    <tr key={row.wallet}>
                      <td>
                        <Link href={`/traders/${row.wallet}`} className="who">
                          {row.profileImage ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={row.profileImage} alt="" />
                          ) : (
                            <span className="avatar">{(row.userName || "?").slice(0, 1)}</span>
                          )}
                          <span>
                            <span className="who-name">
                              {row.userName || "без имени"}
                              {copiedWallets.has(row.wallet) ? " [COPY]" : ""}
                            </span>
                            <small>
                              {niches || (allTimeRank.get(row.wallet) ? `#${allTimeRank.get(row.wallet)} overall` : "niche")}
                              {row.metrics.track === "rising" ? " · rising" : ""}
                            </small>
                          </span>
                        </Link>
                      </td>
                      <td className="score">{row.score.toFixed(0)}</td>
                      <td className="num">{days(row.metrics.ageDays)}</td>
                      <td className={`num ${tone(row.allTimeRealizedPnl)}`}>{money(row.allTimeRealizedPnl)}</td>
                      <td className={`num ${tone(row.metrics.pnl90d)}`}>{signedMoney(row.metrics.pnl90d)}</td>
                      <td className={`num ${tone(roiOf(row.wallet).roi ?? row.metrics.roi90d)}`}>
                        {signedPercent(roiOf(row.wallet).roi ?? row.metrics.roi90d)}
                      </td>
                      <td className="num">
                        {row.metrics.r2_180 != null ? row.metrics.r2_180.toFixed(2) : "—"}
                        <small className="since">{drawdown(dd180)}</small>
                      </td>
                      <td className={`num ${tone(audit?.slip25Roi)}`}>
                        {audit ? fmtSignedNumPct(audit.test13Roi) : "—"}
                        {audit ? <small className="since">slip {fmtSignedNumPct(audit.slip25Roi)}</small> : null}
                      </td>
                      <td className="num">
                        {fmtHold(audit?.medHoldHrs)}
                        <small className="since">{audit?.archetype ?? "ожидает"}</small>
                      </td>
                      <td>
                        <Sparkline values={(spark.get(row.wallet) ?? []).slice(-90)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {eligible.length > 0 ? (
        <section className="panel">
          <header className="panel-head">
            <h2>Прошли порог, но вне текущего топа</h2>
          </header>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Трейдер</th>
                  <th>Балл</th>
                  <th>90 дней</th>
                  <th>ROI</th>
                  <th>Тип</th>
                </tr>
              </thead>
              <tbody>
                {eligible.slice(0, 12).map((row) => (
                  <tr key={row.wallet}>
                    <td>
                      <Link href={`/traders/${row.wallet}`}>{row.userName || row.wallet}</Link>
                    </td>
                    <td className="num">{row.score.toFixed(0)}</td>
                    <td className={`num ${tone(row.metrics.pnl90d)}`}>{signedMoney(row.metrics.pnl90d)}</td>
                    <td className={`num ${tone(roiOf(row.wallet).roi ?? row.metrics.roi90d)}`}>
                      {signedPercent(roiOf(row.wallet).roi ?? row.metrics.roi90d)}
                    </td>
                    <td className="num">{row.metrics.audit?.archetype ?? row.metrics.track ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {rejected.length > 0 ? (
        <details className="panel">
          <summary>Ближайшие, кто порог не прошёл</summary>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Трейдер</th>
                  <th>Сырой балл</th>
                  <th>Почему нет</th>
                </tr>
              </thead>
              <tbody>
                {rejected.map((row) => (
                  <tr key={row.wallet}>
                    <td>
                      <Link href={`/traders/${row.wallet}`}>{row.userName || row.wallet}</Link>
                    </td>
                    <td className="num">{row.metrics.rawScore.toFixed(0)}</td>
                    <td>{row.reasons[0]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </>
  );
}
