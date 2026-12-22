/**
 * Análisis de "mejor momento": a qué hora del día suele ser más barato comprar
 * USDT y a qué hora se recibe más al venderlo, separando días hábiles (cuando
 * los bancos venden divisas) de fines de semana y feriados.
 *
 * Cada día se compara contra su propio promedio, así una semana en la que el
 * dólar sube no distorsiona el patrón por hora.
 */

export interface TimingPoint {
  /** Momento del registro (ms epoch). */
  ts: number;
  /** Lo que pagas al comprar 1 USDT. */
  buy: number;
  /** Lo que recibes al vender 1 USDT. */
  sell: number;
}

export type DayType = "business" | "weekend";

export interface HourStat {
  hour: number;
  /** % promedio del precio de compra frente al precio de compra promedio del día (negativo = barato). */
  buyDevPct: number;
  /** % promedio del precio de venta frente al precio de venta promedio del día (positivo = se recibe más). */
  sellDevPct: number;
  /** Días con datos en esta hora. */
  days: number;
  /** % de los días en que comprar a esta hora salió por debajo del promedio del día. */
  buyBelowAvgShare: number;
  /** % de los días en que vender a esta hora salió por encima del promedio del día. */
  sellAboveAvgShare: number;
}

export interface RoundTrip {
  buyHour: number;
  sellHour: number;
  /** true: se vende el mismo día; false: se vende al día siguiente. */
  sameDay: boolean;
  /** Resultado típico (mediana) de comprar y vender, en %. */
  medianPct: number;
  worstPct: number;
  bestPct: number;
  /** Días en que el resultado fue positivo. */
  positive: number;
  total: number;
}

export interface DayTypeTiming {
  dayType: DayType;
  /** Días completos analizados. */
  days: number;
  /** Con menos de MIN_RELIABLE_DAYS el patrón es solo orientativo. */
  reliable: boolean;
  hours: HourStat[];
  bestBuyHours: number[];
  bestSellHours: number[];
  roundTrip: RoundTrip | null;
}

export interface TimingAnalysis {
  business: DayTypeTiming;
  weekend: DayTypeTiming;
}

export const MIN_RELIABLE_DAYS = 5;
/** Un día cuenta si tiene datos en al menos estas horas. */
const MIN_HOURS_PER_DAY = 16;
/** Una hora entra al patrón si aparece en al menos estos días. */
const MIN_DAYS_PER_HOUR = 2;
/** Venezuela es UTC-4 todo el año. */
const VET_OFFSET_MS = -4 * 60 * 60 * 1000;

/** Feriados bancarios nacionales de fecha fija (mes-día). */
const FIXED_HOLIDAYS = new Set([
  "01-01",
  "04-19",
  "05-01",
  "06-24",
  "07-05",
  "07-24",
  "10-12",
  "12-24",
  "12-25",
  "12-31",
]);

export interface VetParts {
  /** AAAA-MM-DD en hora de Venezuela. */
  dayKey: string;
  hour: number;
  dayType: DayType;
}

export function getVetParts(ts: number): VetParts {
  const d = new Date(ts + VET_OFFSET_MS);
  const dayKey = d.toISOString().slice(0, 10);
  const weekday = d.getUTCDay();
  const isHoliday = FIXED_HOLIDAYS.has(dayKey.slice(5));
  return {
    dayKey,
    hour: d.getUTCHours(),
    dayType: weekday === 0 || weekday === 6 || isHoliday ? "weekend" : "business",
  };
}

function nextDayKey(dayKey: string): string {
  const d = new Date(`${dayKey}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function round(n: number, decimals = 3): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

interface DayData {
  dayKey: string;
  dayType: DayType;
  /** Precio promedio por hora; undefined si no hubo registros. */
  buy: (number | undefined)[];
  sell: (number | undefined)[];
  /** Promedio del día de cada lado, con todas las horas pesando igual. */
  buyAvg: number;
  sellAvg: number;
}

function buildDays(points: TimingPoint[]): Map<string, DayData> {
  const raw = new Map<
    string,
    { dayType: DayType; buy: number[][]; sell: number[][] }
  >();

  for (const p of points) {
    if (!(p.buy > 0) || !(p.sell > 0)) continue;
    const { dayKey, hour, dayType } = getVetParts(p.ts);
    let day = raw.get(dayKey);
    if (!day) {
      day = {
        dayType,
        buy: Array.from({ length: 24 }, () => []),
        sell: Array.from({ length: 24 }, () => []),
      };
      raw.set(dayKey, day);
    }
    day.buy[hour].push(p.buy);
    day.sell[hour].push(p.sell);
  }

  const days = new Map<string, DayData>();
  for (const [dayKey, day] of raw) {
    const buy = day.buy.map((xs) => (xs.length ? mean(xs) : undefined));
    const sell = day.sell.map((xs) => (xs.length ? mean(xs) : undefined));
    const buys = buy.filter((x): x is number => x !== undefined);
    const sells = sell.filter((x): x is number => x !== undefined);
    if (buys.length < MIN_HOURS_PER_DAY) continue;
    days.set(dayKey, {
      dayKey,
      dayType: day.dayType,
      buy,
      sell,
      buyAvg: mean(buys),
      sellAvg: mean(sells),
    });
  }
  return days;
}

function computeRoundTrip(
  days: DayData[],
  allDays: Map<string, DayData>,
  buyHour: number,
  sellHour: number
): RoundTrip | null {
  const sameDay = sellHour > buyHour;
  const results: number[] = [];

  for (const day of days) {
    const buy = day.buy[buyHour];
    const sellDay = sameDay ? day : allDays.get(nextDayKey(day.dayKey));
    const sell = sellDay?.sell[sellHour];
    if (buy === undefined || sell === undefined) continue;
    results.push((sell / buy - 1) * 100);
  }

  if (results.length === 0) return null;
  return {
    buyHour,
    sellHour,
    sameDay,
    medianPct: round(median(results)),
    worstPct: round(Math.min(...results)),
    bestPct: round(Math.max(...results)),
    positive: results.filter((r) => r > 0).length,
    total: results.length,
  };
}

function analyzeDayType(
  dayType: DayType,
  allDays: Map<string, DayData>
): DayTypeTiming {
  const days = [...allDays.values()].filter((d) => d.dayType === dayType);

  const hours: HourStat[] = [];
  for (let h = 0; h < 24; h++) {
    const buyDevs: number[] = [];
    const sellDevs: number[] = [];
    for (const day of days) {
      const b = day.buy[h];
      const s = day.sell[h];
      if (b === undefined || s === undefined) continue;
      buyDevs.push((b / day.buyAvg - 1) * 100);
      sellDevs.push((s / day.sellAvg - 1) * 100);
    }
    if (buyDevs.length < Math.min(MIN_DAYS_PER_HOUR, Math.max(days.length, 1))) {
      continue;
    }
    hours.push({
      hour: h,
      buyDevPct: round(mean(buyDevs)),
      sellDevPct: round(mean(sellDevs)),
      days: buyDevs.length,
      buyBelowAvgShare: round(
        (buyDevs.filter((d) => d < 0).length / buyDevs.length) * 100,
        0
      ),
      sellAboveAvgShare: round(
        (sellDevs.filter((d) => d > 0).length / sellDevs.length) * 100,
        0
      ),
    });
  }

  const bestBuyHours = [...hours]
    .sort((a, b) => a.buyDevPct - b.buyDevPct)
    .slice(0, 3)
    .map((h) => h.hour);
  const bestSellHours = [...hours]
    .sort((a, b) => b.sellDevPct - a.sellDevPct)
    .slice(0, 3)
    .map((h) => h.hour);

  const roundTrip =
    bestBuyHours.length > 0 && bestSellHours.length > 0
      ? computeRoundTrip(days, allDays, bestBuyHours[0], bestSellHours[0])
      : null;

  return {
    dayType,
    days: days.length,
    reliable: days.length >= MIN_RELIABLE_DAYS,
    hours,
    bestBuyHours,
    bestSellHours,
    roundTrip,
  };
}

export function analyzeTiming(points: TimingPoint[]): TimingAnalysis {
  const days = buildDays(points);
  return {
    business: analyzeDayType("business", days),
    weekend: analyzeDayType("weekend", days),
  };
}

export type WindowKind = "buy" | "sell";

/**
 * Indica si la hora actual es la mejor hora del día para comprar o vender
 * según el patrón del tipo de día de hoy. Devuelve null si no lo es o si el
 * patrón todavía no existe.
 */
export function currentWindow(
  analysis: TimingAnalysis,
  now: number
): { kind: WindowKind; dayKey: string; hour: number; stat: HourStat; timing: DayTypeTiming } | null {
  const { dayKey, hour, dayType } = getVetParts(now);
  const timing = analysis[dayType];
  const stat = timing.hours.find((h) => h.hour === hour);
  if (!stat) return null;
  // Compra y venta se excluyen: con poca diferencia entre horas, una misma
  // hora podría salir primera en ambas listas.
  if (timing.bestBuyHours[0] === hour && stat.buyDevPct < 0) {
    return { kind: "buy", dayKey, hour, stat, timing };
  }
  if (timing.bestSellHours[0] === hour && stat.sellDevPct > 0) {
    return { kind: "sell", dayKey, hour, stat, timing };
  }
  return null;
}
