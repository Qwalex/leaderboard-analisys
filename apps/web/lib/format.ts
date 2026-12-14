const usd = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

const usdExact = new Intl.NumberFormat("ru-RU", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

const number = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

const when = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Europe/Moscow",
});

export function money(value: number | null | undefined, exact = false) {
  if (value == null || Number.isNaN(value)) return "—";
  return (exact ? usdExact : usd).format(value);
}

export function shares(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  return number.format(value);
}

export function signedMoney(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  const formatted = money(value);
  return value > 0 ? `+${formatted}` : formatted;
}

export function percent(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  return `${Math.round(value * 100)}%`;
}

export function signedPercent(value: number | null | undefined, digits = 1) {
  if (value == null || !Number.isFinite(value)) return "—";
  const pct = value * 100;
  const text = pct.toLocaleString("ru-RU", {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
  return pct > 0 ? `+${text}%` : `${text}%`;
}

export function drawdown(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  if (value < -5) return "< −500%";
  return percent(value);
}

export function price(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  return value.toLocaleString("ru-RU", { maximumFractionDigits: 3 });
}

export function days(value: number | null | undefined) {
  if (value == null || Number.isNaN(value)) return "—";
  return `${Math.max(0, Math.floor(value))} дн.`;
}

export function stamp(value: Date | string | null | undefined) {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return when.format(date);
}

export function ago(value: Date | string | null | undefined) {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  const delta = Date.now() - date.getTime();
  if (!Number.isFinite(delta)) return "—";
  const minutes = Math.round(delta / 60000);
  if (Math.abs(minutes) < 1) return "только что";
  if (Math.abs(minutes) < 60) return `${minutes} мин назад`;
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 48) return `${hours} ч назад`;
  const wholeDays = Math.round(hours / 24);
  return `${wholeDays} дн. назад`;
}

export function shortWallet(wallet: string) {
  if (wallet.length < 12) return wallet;
  return `${wallet.slice(0, 6)}…${wallet.slice(-4)}`;
}

export function monthLabel(month: string) {
  const [year, raw] = month.split("-");
  const names = ["янв", "фев", "мар", "апр", "май", "июн", "июл", "авг", "сен", "окт", "ноя", "дек"];
  const index = Number(raw) - 1;
  return `${names[index] ?? raw} ${year}`;
}

export function tone(value: number | null | undefined) {
  if (value == null || value === 0) return "";
  return value > 0 ? "up" : "down";
}
