"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ago, money, price, shares, shortWallet, tone } from "@/lib/format";
import type { LiveTrade } from "@/lib/types";

export function LiveTape({ initial }: { initial: LiveTrade[] }) {
  const [rows, setRows] = useState(initial);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const source = new EventSource("/api/live/stream");
    source.onopen = () => setLive(true);
    source.onerror = () => setLive(false);
    source.onmessage = (event) => {
      const trade = JSON.parse(event.data) as LiveTrade;
      setRows((current) => {
        if (current.some((row) => row.dedupeKey === trade.dedupeKey)) return current;
        return [trade, ...current].slice(0, 120);
      });
    };
    return () => source.close();
  }, []);

  return (
    <section className="panel">
      <header className="panel-head">
        <h2>Лента сделок</h2>
        <span className={live ? "pill up" : "pill"}>{live ? "поток открыт" : "подключение"}</span>
      </header>
      {rows.length === 0 ? (
        <p className="muted">Когда в наблюдении появятся новые сделки, они встанут сюда без перезагрузки.</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Время</th>
                <th>Трейдер</th>
                <th>Сторона</th>
                <th>Рынок</th>
                <th>Цена</th>
                <th>Шары</th>
                <th>USDC</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.dedupeKey}>
                  <td className="num">{ago(row.tradedAt)}</td>
                  <td>
                    <Link className="clip" href={`/traders/${row.wallet}`}>{row.userName || shortWallet(row.wallet)}</Link>
                  </td>
                  <td className={row.side === "BUY" ? "up" : row.side === "SELL" ? "down" : ""}>{row.side ?? "—"}</td>
                  <td>
                    {row.eventSlug ? (
                      <a href={`https://polymarket.com/event/${row.eventSlug}`} target="_blank" rel="noreferrer">
                        {row.title || "рынок"}
                      </a>
                    ) : (
                      row.title || "—"
                    )}
                    {row.outcome ? <small className="muted"> {row.outcome}</small> : null}
                  </td>
                  <td className="num">{price(row.price)}</td>
                  <td className="num">{shares(row.size)}</td>
                  <td className={`num ${tone(row.side === "SELL" ? 1 : -1)}`}>{money(row.usdcSize, true)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
