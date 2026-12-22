import { prisma } from "./prisma";
import { analyzeTiming, getVetParts } from "./timing";
import type { DayType, TimingAnalysis, TimingPoint } from "./timing";
import { getReferenceAmountUsdt } from "./exchanges/stats";

/**
 * Primer día completo (hora de Venezuela) con precios de Binance ejecutables
 * para el monto típico. El patrón "real" solo usa registros posteriores: antes
 * se guardaba el mejor anuncio suelto y, más atrás, los lados invertidos.
 */
export const REAL_PRICES_FROM = new Date("2026-12-23T04:00:00Z");

/** Desde aquí compra y venta ya no están invertidas; sirve para el "ahora". */
const SIDES_FIXED_FROM = new Date("2026-12-22T12:00:00Z");

const TIMING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface TimingNow {
  hour: number;
  dayType: DayType;
  buyPrice: number;
  sellPrice: number;
  /** % que se pierde al comprar y vender en el mismo instante. */
  spreadPct: number;
  /** % del precio de compra actual frente al promedio de compra de hoy. */
  buyVsTodayPct: number | null;
  /** % del precio de venta actual frente al promedio de venta de hoy. */
  sellVsTodayPct: number | null;
  fetchedAt: string;
}

export interface TimingData {
  /** Patrón con precios reales de compra y venta de Binance. */
  real: TimingAnalysis;
  /** Patrón con el precio de referencia (más historia, sin diferencial). */
  reference: TimingAnalysis;
  realSince: string;
  amountUsdt: number;
  now: TimingNow | null;
}

function pct(value: number, base: number): number {
  return Math.round((value / base - 1) * 100000) / 1000;
}

export async function loadTimingData(now: Date = new Date()): Promise<TimingData> {
  const rows = await prisma.rate.findMany({
    where: {
      source: "paralelo",
      exchange: "binance",
      price: { gt: 0 },
      fetchedAt: { gte: new Date(now.getTime() - TIMING_WINDOW_MS) },
    },
    select: { price: true, buyPrice: true, sellPrice: true, fetchedAt: true },
    orderBy: { fetchedAt: "asc" },
  });

  const realFrom = REAL_PRICES_FROM.getTime();
  const sidesFrom = SIDES_FIXED_FROM.getTime();
  const realPoints: TimingPoint[] = [];
  const recentPoints: TimingPoint[] = [];
  const referencePoints: TimingPoint[] = [];

  for (const r of rows) {
    const ts = r.fetchedAt.getTime();
    referencePoints.push({ ts, buy: r.price, sell: r.price });
    if (ts >= sidesFrom && r.buyPrice && r.sellPrice) {
      const point = { ts, buy: r.buyPrice, sell: r.sellPrice };
      recentPoints.push(point);
      if (ts >= realFrom) realPoints.push(point);
    }
  }

  let current: TimingNow | null = null;
  const last = recentPoints[recentPoints.length - 1];
  if (last && now.getTime() - last.ts < 30 * 60 * 1000) {
    const today = getVetParts(last.ts);
    const todayPoints = recentPoints.filter(
      (p) => getVetParts(p.ts).dayKey === today.dayKey
    );
    const enough = todayPoints.length >= 12;
    const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    current = {
      hour: today.hour,
      dayType: today.dayType,
      buyPrice: last.buy,
      sellPrice: last.sell,
      spreadPct: pct(last.buy, last.sell),
      buyVsTodayPct: enough ? pct(last.buy, avg(todayPoints.map((p) => p.buy))) : null,
      sellVsTodayPct: enough ? pct(last.sell, avg(todayPoints.map((p) => p.sell))) : null,
      fetchedAt: new Date(last.ts).toISOString(),
    };
  }

  return {
    real: analyzeTiming(realPoints),
    reference: analyzeTiming(referencePoints),
    realSince: REAL_PRICES_FROM.toISOString(),
    amountUsdt: getReferenceAmountUsdt(),
    now: current,
  };
}
