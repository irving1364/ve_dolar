/**
 * Lectura de "ahora": combina varias condiciones del mercado que en el
 * histórico se adelantaron al precio, y prueba reglas de compra y venta
 * contra los días guardados.
 *
 * Nada aquí está fijado a mano: los cortes de cada condición y su porcentaje
 * de acierto se recalculan con el histórico disponible, así la lectura se
 * confirma o se debilita sola a medida que entran más días.
 */
import { getVetParts } from "./timing";
import type { TimingAnalysis } from "./timing";

const HOUR_MS = 60 * 60 * 1000;

export interface StrategyRow {
  ts: number;
  /** Precio de referencia. */
  price: number;
  /** Precio real de compra / venta en Binance, si ya es confiable. */
  buy?: number | null;
  sell?: number | null;
  /** Volumen publicado por compradores / vendedores. */
  demand?: number | null;
  supply?: number | null;
}

export interface OtherExchangeRow {
  ts: number;
  price: number;
}

export type Verdict = "buy" | "sell" | "wait";
export type ConditionId = "hour" | "balance" | "supply" | "others";

export interface TercileStats {
  /** Veces que se dio esta situación en el histórico. */
  n: number;
  /** Cambio promedio del precio en las horas siguientes, en %. */
  avgPct: number;
  /** % de las veces en que el precio subió. */
  upSharePct: number;
}

export interface ConditionReading {
  id: ConditionId;
  /** +1: apunta a que el precio sube (conviene comprar). -1: a que baja. */
  vote: 1 | 0 | -1;
  /** Valor actual del indicador, en %. null si no se puede calcular. */
  value: number | null;
  /** Horas hacia adelante en las que se midió el efecto. */
  horizonH: number;
  /** Qué pasó en el histórico cuando el indicador estuvo como ahora. */
  stats: TercileStats | null;
  /** false: en el histórico este indicador no separa subidas de bajadas; no vota. */
  active: boolean;
}

export interface RuleResult {
  id: string;
  buyHour: number;
  sellHour: number;
  days: number;
  wins: number;
  medianPct: number;
  worstPct: number;
}

export interface Strategy {
  /** "real": precios reales de Binance. "reference": precio de referencia. */
  basis: "real" | "reference";
  /** Días con datos usados. */
  days: number;
  score: number;
  /** null si no hay datos recientes para leer el momento. */
  verdict: Verdict | null;
  conditions: ConditionReading[];
  /** Qué pasó 6 h después cada vez que la lectura dio comprar / esperar / vender. */
  verdictHistory: Record<Verdict, TercileStats | null>;
  rules: RuleResult[];
}

/** Votos necesarios (a favor menos en contra) para decir comprar o vender. */
export const VERDICT_THRESHOLD = 2;
const MIN_REAL_HOURS = 5 * 20;
const MIN_SAMPLES = 60;
const VERDICT_HORIZON_H = 6;

interface Bucket {
  idx: number;
  /** Precio con el que se miden los cambios. */
  px: number;
  buyPx: number;
  sellPx: number;
  demand: number | null;
  supply: number | null;
  other: number | null;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function round(n: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

function positiveMean(xs: (number | null | undefined)[]): number | null {
  const valid = xs.filter((x): x is number => typeof x === "number" && x > 0);
  return valid.length ? mean(valid) : null;
}

function buildBuckets(
  rows: StrategyRow[],
  others: OtherExchangeRow[][],
  realFrom: number
): { buckets: Map<number, Bucket>; basis: "real" | "reference" } {
  const grouped = new Map<number, StrategyRow[]>();
  for (const r of rows) {
    if (!(r.price > 0)) continue;
    const idx = Math.floor(r.ts / HOUR_MS);
    const list = grouped.get(idx);
    if (list) list.push(r);
    else grouped.set(idx, [r]);
  }

  // Promedio por hora de los otros exchanges (cada uno pesa igual).
  const otherByHour = new Map<number, number[]>();
  for (const series of others) {
    const perHour = new Map<number, number[]>();
    for (const o of series) {
      if (!(o.price > 0)) continue;
      const idx = Math.floor(o.ts / HOUR_MS);
      const list = perHour.get(idx);
      if (list) list.push(o.price);
      else perHour.set(idx, [o.price]);
    }
    for (const [idx, prices] of perHour) {
      const list = otherByHour.get(idx);
      if (list) list.push(mean(prices));
      else otherByHour.set(idx, [mean(prices)]);
    }
  }

  const realHours = [...grouped.entries()].filter(
    ([idx, list]) =>
      idx * HOUR_MS >= realFrom && list.some((r) => r.buy && r.sell)
  ).length;
  const basis = realHours >= MIN_REAL_HOURS ? "real" : "reference";

  const buckets = new Map<number, Bucket>();
  for (const [idx, list] of grouped) {
    let px: number;
    let buyPx: number;
    let sellPx: number;
    if (basis === "real") {
      if (idx * HOUR_MS < realFrom) continue;
      const buy = positiveMean(list.map((r) => r.buy));
      const sell = positiveMean(list.map((r) => r.sell));
      if (buy === null || sell === null) continue;
      buyPx = buy;
      sellPx = sell;
      px = (buy + sell) / 2;
    } else {
      px = buyPx = sellPx = mean(list.map((r) => r.price));
    }
    const other = otherByHour.get(idx);
    buckets.set(idx, {
      idx,
      px,
      buyPx,
      sellPx,
      demand: positiveMean(list.map((r) => r.demand)),
      supply: positiveMean(list.map((r) => r.supply)),
      other: other ? mean(other) : null,
    });
  }
  return { buckets, basis };
}

interface IndicatorDef {
  id: Exclude<ConditionId, "hour">;
  horizonH: number;
  value: (b: Bucket, buckets: Map<number, Bucket>) => number | null;
}

const INDICATORS: IndicatorDef[] = [
  {
    // Peso de los compradores en el volumen publicado, frente a su media de 24 h.
    id: "balance",
    horizonH: 3,
    value: (b, buckets) => {
      const share = (x: Bucket) =>
        x.demand !== null && x.supply !== null ? x.demand / (x.demand + x.supply) : null;
      const now = share(b);
      if (now === null) return null;
      const prev: number[] = [];
      for (let i = 1; i <= 24; i++) {
        const p = buckets.get(b.idx - i);
        const s = p ? share(p) : null;
        if (s !== null) prev.push(s);
      }
      return prev.length >= 12 ? (now - mean(prev)) * 100 : null;
    },
  },
  {
    // Cambio de la oferta (vendedores) en las últimas 3 h.
    id: "supply",
    horizonH: 6,
    value: (b, buckets) => {
      const p = buckets.get(b.idx - 3);
      return b.supply !== null && p && p.supply !== null
        ? (b.supply / p.supply - 1) * 100
        : null;
    },
  },
  {
    // Precio de los otros exchanges frente al de Binance.
    id: "others",
    horizonH: 6,
    value: (b) => (b.other !== null ? (b.other / b.px - 1) * 100 : null),
  },
];

interface Calibrated {
  def: IndicatorDef;
  lo: number;
  hi: number;
  low: TercileStats;
  high: TercileStats;
  /**
   * Hacia dónde apunta un valor alto según el histórico: +1 sube, -1 baja,
   * 0 si la diferencia entre valores altos y bajos es demasiado chica para
   * fiarse (el indicador no vota).
   */
  direction: 1 | 0 | -1;
}

/** Diferencia mínima (puntos de %) entre el tercio alto y el bajo para votar. */
const MIN_EDGE_PCT = 0.1;

function stats(returns: number[]): TercileStats {
  return {
    n: returns.length,
    avgPct: round(mean(returns)),
    upSharePct: round((returns.filter((r) => r > 0).length / returns.length) * 100, 0),
  };
}

function forward(b: Bucket, buckets: Map<number, Bucket>, h: number): number | null {
  const f = buckets.get(b.idx + h);
  return f ? (f.px / b.px - 1) * 100 : null;
}

function calibrate(def: IndicatorDef, buckets: Map<number, Bucket>): Calibrated | null {
  const pairs: { v: number; f: number }[] = [];
  for (const b of buckets.values()) {
    const v = def.value(b, buckets);
    const f = forward(b, buckets, def.horizonH);
    if (v !== null && f !== null) pairs.push({ v, f });
  }
  if (pairs.length < MIN_SAMPLES) return null;
  pairs.sort((a, b) => a.v - b.v);
  const k = Math.floor(pairs.length / 3);
  const low = stats(pairs.slice(0, k).map((p) => p.f));
  const high = stats(pairs.slice(-k).map((p) => p.f));
  const edge = high.avgPct - low.avgPct;
  const lo = pairs[k - 1].v;
  const hi = pairs[pairs.length - k].v;
  return {
    def,
    lo,
    hi,
    low,
    high,
    // Si el indicador casi no varía, los tercios no significan nada.
    direction: !(hi > lo) || Math.abs(edge) < MIN_EDGE_PCT ? 0 : edge > 0 ? 1 : -1,
  };
}

function indicatorVote(c: Calibrated, v: number | null): 1 | 0 | -1 {
  if (v === null || c.direction === 0) return 0;
  if (v >= c.hi) return c.direction;
  if (v <= c.lo) return (c.direction === 1 ? -1 : 1);
  return 0;
}

function hourVote(timing: TimingAnalysis, ts: number): 1 | 0 | -1 {
  const { hour, dayType } = getVetParts(ts);
  const t = timing[dayType];
  // La hora más barata del día suma para comprar; la más cara, para vender.
  if (t.bestBuyHours.includes(hour)) return 1;
  if (t.bestSellHours.includes(hour)) return -1;
  return 0;
}

export function verdictFromScore(score: number): Verdict {
  if (score >= VERDICT_THRESHOLD) return "buy";
  if (score <= -VERDICT_THRESHOLD) return "sell";
  return "wait";
}

function scoreAt(
  b: Bucket,
  buckets: Map<number, Bucket>,
  calibrated: Calibrated[],
  timing: TimingAnalysis
): number {
  let score = hourVote(timing, b.idx * HOUR_MS);
  for (const c of calibrated) score += indicatorVote(c, c.def.value(b, buckets));
  return score;
}

interface DayBuckets {
  dayKey: string;
  byHour: (Bucket | undefined)[];
}

function businessDays(buckets: Map<number, Bucket>): DayBuckets[] {
  const days = new Map<string, DayBuckets>();
  for (const b of buckets.values()) {
    const { dayKey, hour, dayType } = getVetParts(b.idx * HOUR_MS);
    if (dayType !== "business") continue;
    let d = days.get(dayKey);
    if (!d) {
      d = { dayKey, byHour: new Array<Bucket | undefined>(24).fill(undefined) };
      days.set(dayKey, d);
    }
    d.byHour[hour] = b;
  }
  return [...days.values()].sort((a, b) => a.dayKey.localeCompare(b.dayKey));
}

function evaluateRule(
  id: string,
  buyHour: number,
  sellHour: number,
  days: DayBuckets[],
  pickBuy: (d: DayBuckets) => Bucket | undefined,
  pickSell: (d: DayBuckets, buy: Bucket) => Bucket | undefined
): RuleResult | null {
  const results: number[] = [];
  for (const d of days) {
    const buy = pickBuy(d);
    if (!buy) continue;
    const sell = pickSell(d, buy);
    if (!sell) continue;
    results.push((sell.sellPx / buy.buyPx - 1) * 100);
  }
  if (results.length === 0) return null;
  return {
    id,
    buyHour,
    sellHour,
    days: results.length,
    wins: results.filter((r) => r > 0).length,
    medianPct: round(median(results)),
    worstPct: round(Math.min(...results)),
  };
}

export interface StrategyInput {
  rows: StrategyRow[];
  /** Una serie por cada otro exchange (Bybit, OKX). */
  others: OtherExchangeRow[][];
  /** Desde cuándo los precios reales de Binance son confiables (ms). */
  realFrom: number;
  /** Patrón por hora que corresponde a la misma base de precios. */
  timing: { real: TimingAnalysis; reference: TimingAnalysis };
  now: number;
}

export function analyzeStrategy(input: StrategyInput): Strategy {
  const { buckets, basis } = buildBuckets(input.rows, input.others, input.realFrom);
  const timing = basis === "real" ? input.timing.real : input.timing.reference;
  const calibrated = INDICATORS.map((def) => calibrate(def, buckets)).filter(
    (c): c is Calibrated => c !== null
  );

  // Qué pasó después de cada lectura en el histórico.
  const byVerdict: Record<Verdict, number[]> = { buy: [], sell: [], wait: [] };
  for (const b of buckets.values()) {
    const f = forward(b, buckets, VERDICT_HORIZON_H);
    if (f === null) continue;
    byVerdict[verdictFromScore(scoreAt(b, buckets, calibrated, timing))].push(f);
  }
  const verdictHistory = {
    buy: byVerdict.buy.length ? stats(byVerdict.buy) : null,
    sell: byVerdict.sell.length ? stats(byVerdict.sell) : null,
    wait: byVerdict.wait.length ? stats(byVerdict.wait) : null,
  };

  // Lectura actual: la última hora con datos, si es reciente.
  const lastIdx = Math.max(-1, ...buckets.keys());
  const current =
    lastIdx >= 0 && input.now - lastIdx * HOUR_MS < 2 * HOUR_MS
      ? buckets.get(lastIdx)
      : undefined;

  const conditions: ConditionReading[] = [];
  let score = 0;
  let verdict: Verdict | null = null;
  if (current) {
    const hv = hourVote(timing, input.now);
    const { hour, dayType } = getVetParts(input.now);
    const hourStat = timing[dayType].hours.find((h) => h.hour === hour);
    conditions.push({
      id: "hour",
      vote: hv,
      value: hourStat ? hourStat.buyDevPct : null,
      horizonH: 0,
      stats: null,
      active: timing[dayType].hours.length > 0,
    });
    score += hv;
    for (const c of calibrated) {
      const value = c.def.value(current, buckets);
      const vote = indicatorVote(c, value);
      score += vote;
      conditions.push({
        id: c.def.id,
        vote,
        value: value === null ? null : round(value),
        horizonH: c.def.horizonH,
        stats: value === null ? null : value >= c.hi ? c.high : value <= c.lo ? c.low : null,
        active: c.direction !== 0,
      });
    }
    verdict = verdictFromScore(score);
  }

  // Reglas probadas día por día (días hábiles).
  const days = businessDays(buckets);
  const t = timing.business;
  const sameDay = t.roundTrip?.sameDay ?? false;
  const buyHour = sameDay ? t.bestBuyHours[0] : 13;
  const sellHour = sameDay ? t.bestSellHours[0] : 18;
  const at = (h: number) => (d: DayBuckets) => d.byHour[h];
  const sellAt = (h: number) => (d: DayBuckets) => d.byHour[h];

  const rules = [
    evaluateRule("fixed", buyHour, sellHour, days, at(buyHour), sellAt(sellHour)),
    evaluateRule("early", 7, sellHour, days, at(7), sellAt(sellHour)),
    evaluateRule(
      "after-drop",
      buyHour,
      sellHour,
      days,
      (d) => {
        const open = d.byHour[7];
        const b = d.byHour[buyHour];
        return open && b && b.px < open.px ? b : undefined;
      },
      sellAt(sellHour)
    ),
    evaluateRule(
      "take-profit",
      buyHour,
      19,
      days,
      at(buyHour),
      (d, buy) => {
        for (let h = buyHour + 1; h <= 19; h++) {
          const b = d.byHour[h];
          if (b && b.sellPx / buy.buyPx - 1 >= 0.004) return b;
        }
        return d.byHour[19];
      }
    ),
    evaluateRule(
      "signal",
      7,
      sellHour,
      days,
      (d) => {
        for (let h = 7; h < sellHour; h++) {
          const b = d.byHour[h];
          if (b && scoreAt(b, buckets, calibrated, timing) >= VERDICT_THRESHOLD) return b;
        }
        return undefined;
      },
      sellAt(sellHour)
    ),
  ].filter((r): r is RuleResult => r !== null);

  const dayCount = new Set(
    [...buckets.keys()].map((idx) => getVetParts(idx * HOUR_MS).dayKey)
  ).size;

  return { basis, days: dayCount, score, verdict, conditions, verdictHistory, rules };
}
