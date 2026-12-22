/**
 * Ciclo del banco: cuánto deja comprar dólares en el banco a la tasa oficial
 * y venderlos como USDT en Binance, y a qué hora del día ese margen suele ser
 * mayor. Es un margen bruto: no descuenta comisiones del banco ni lo que
 * cueste llevar los dólares a Binance.
 */
import { getVetParts } from "./timing";

export interface CycleHour {
  hour: number;
  /** Margen promedio a esta hora, en %. */
  marginPct: number;
  /** % de este margen frente al margen promedio de su día (positivo = mejor que el día). */
  vsDayPct: number;
  days: number;
}

export interface CycleAnalysis {
  /** Días hábiles con datos. */
  days: number;
  /** Margen promedio de todos los días, en %. */
  avgMarginPct: number | null;
  hours: CycleHour[];
  /** Horas con mayor margen, de mayor a menor. */
  bestHours: number[];
}

/** Un día cuenta si tiene datos en al menos estas horas. */
const MIN_HOURS_PER_DAY = 8;
const MIN_DAYS_PER_HOUR = 2;

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function round(n: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/** Margen (%) de vender a `sell` lo comprado a la tasa oficial. */
export function cycleMarginPct(sell: number, official: number): number | null {
  if (!(sell > 0) || !(official > 0)) return null;
  return round((sell / official - 1) * 100, 3);
}

/**
 * `sells`: lo que se recibe al vender 1 USDT en cada momento.
 * `official`: tasa oficial en el tiempo. Ambos ordenados por `ts` ascendente.
 */
export function analyzeCycle(
  sells: { ts: number; sell: number }[],
  official: { ts: number; price: number }[]
): CycleAnalysis {
  const empty: CycleAnalysis = { days: 0, avgMarginPct: null, hours: [], bestHours: [] };
  if (sells.length === 0 || official.length === 0) return empty;

  // Margen por día y hora, con la tasa oficial vigente en cada momento.
  const byDay = new Map<string, number[][]>();
  let oi = 0;
  for (const p of sells) {
    if (!(p.sell > 0)) continue;
    while (oi + 1 < official.length && official[oi + 1].ts <= p.ts) oi++;
    const rate = official[oi];
    if (rate.ts > p.ts || !(rate.price > 0)) continue;
    const { dayKey, hour, dayType } = getVetParts(p.ts);
    if (dayType !== "business") continue;
    let day = byDay.get(dayKey);
    if (!day) {
      day = Array.from({ length: 24 }, () => []);
      byDay.set(dayKey, day);
    }
    day[hour].push((p.sell / rate.price - 1) * 100);
  }

  const days: { hours: (number | undefined)[]; avg: number }[] = [];
  for (const day of byDay.values()) {
    const hours = day.map((xs) => (xs.length ? mean(xs) : undefined));
    const present = hours.filter((x): x is number => x !== undefined);
    if (present.length < MIN_HOURS_PER_DAY) continue;
    days.push({ hours, avg: mean(present) });
  }
  if (days.length === 0) return empty;

  const hours: CycleHour[] = [];
  for (let h = 0; h < 24; h++) {
    const margins: number[] = [];
    const vsDay: number[] = [];
    for (const d of days) {
      const m = d.hours[h];
      if (m === undefined) continue;
      margins.push(m);
      vsDay.push(m - d.avg);
    }
    if (margins.length < Math.min(MIN_DAYS_PER_HOUR, days.length)) continue;
    hours.push({
      hour: h,
      marginPct: round(mean(margins)),
      vsDayPct: round(mean(vsDay)),
      days: margins.length,
    });
  }

  return {
    days: days.length,
    avgMarginPct: round(mean(days.map((d) => d.avg))),
    hours,
    // Se ordena por la ventaja frente al propio día: una semana con la brecha
    // alta no debe decidir cuál es la mejor hora.
    bestHours: [...hours]
      .sort((a, b) => b.vsDayPct - a.vsDayPct)
      .slice(0, 3)
      .map((h) => h.hour),
  };
}
