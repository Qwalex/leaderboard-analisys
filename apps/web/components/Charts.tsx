"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

const grid = "rgba(232, 238, 223, 0.08)";
const tick = { fill: "#93a084", fontSize: 12 };

export function EquityChart({
  data,
}: {
  data: Array<{ label: string; realized: number | null; position: number | null }>;
}) {
  const values = data.flatMap((row) => [row.realized, row.position].filter((value): value is number => value != null));
  if (data.length === 0 || values.length === 0) return <p className="muted">Кривая ещё не загружена.</p>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const pad = (max - min) * 0.12 || Math.abs(max) * 0.04 || 1;
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height={300}>
        <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={grid} vertical={false} />
          <XAxis dataKey="label" tick={tick} minTickGap={28} />
          <YAxis
            tick={tick}
            width={72}
            domain={[min - pad, max + pad]}
            tickFormatter={(value: number) =>
              Math.abs(value) >= 1000 ? `${Math.round(value / 1000)}k` : String(Math.round(value))
            }
          />
          <Tooltip
            contentStyle={{ background: "#171c14", border: "1px solid #2a3324", borderRadius: 12 }}
            labelStyle={{ color: "#e8eedf" }}
          />
          <Line
            type="monotone"
            dataKey="realized"
            name="Realized"
            stroke="#d6ff4a"
            dot={false}
            strokeWidth={2}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="position"
            name="Position"
            stroke="#8fb8ff"
            dot={false}
            strokeWidth={1.6}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

export function MonthlyChart({ data }: { data: Array<{ label: string; delta: number | null }> }) {
  const rows = data.filter((item) => item.delta != null);
  if (rows.length === 0) return <p className="muted">Месячных приращений пока нет.</p>;
  return (
    <div className="chart">
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={grid} vertical={false} />
          <XAxis dataKey="label" tick={tick} minTickGap={16} />
          <YAxis tick={tick} width={72} />
          <Tooltip
            contentStyle={{ background: "#171c14", border: "1px solid #2a3324", borderRadius: 12 }}
            labelStyle={{ color: "#e8eedf" }}
          />
          <Bar dataKey="delta" name="Приращение" fill="#d6ff4a" radius={[4, 4, 0, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
