export interface SideSummary {
  avgPrice: number;
  totalVolume: number;
  bestPrice: number;
}

export interface AdEntry {
  price: number;
  /** USDT disponibles en el anuncio. */
  amount: number;
  /** Límites por orden en moneda local (VES), si el exchange los informa. */
  minFiat?: number;
  maxFiat?: number;
  /** Reputación del anunciante, si el exchange la informa. */
  monthOrders?: number;
  /** Tasa de órdenes completadas en el mes, de 0 a 1. */
  finishRate?: number;
}

/** Mínimos del anunciante para tomar su precio como uno que se aceptaría. */
export const DEFAULT_MIN_MONTH_ORDERS = 100;
export const DEFAULT_MIN_FINISH_RATE = 0.95;

function envNumber(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  return isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * Descarta anunciantes con pocas órdenes en el mes o que dejan muchas sin
 * completar. Un anuncio sin datos de reputación se acepta (otros exchanges).
 */
export function isReputable(e: AdEntry): boolean {
  const minOrders = envNumber("P2P_MIN_MONTH_ORDERS", DEFAULT_MIN_MONTH_ORDERS);
  const minFinish = envNumber("P2P_MIN_FINISH_RATE", DEFAULT_MIN_FINISH_RATE);
  if (e.monthOrders !== undefined && e.monthOrders < minOrders) return false;
  if (e.finishRate !== undefined && e.finishRate < minFinish) return false;
  return true;
}

/** Monto típico (USDT) con el que se calcula el precio ejecutable. */
export const DEFAULT_REFERENCE_AMOUNT_USDT = 3000;

export function getReferenceAmountUsdt(): number {
  const raw = Number(process.env.P2P_REFERENCE_AMOUNT_USDT);
  return isFinite(raw) && raw > 0 ? raw : DEFAULT_REFERENCE_AMOUNT_USDT;
}

/**
 * Precio al que de verdad se puede operar `amountUsdt` en una sola orden.
 *
 * El mejor anuncio del libro suele ser una oferta mínima o con límites muy
 * estrechos (p. ej. "solo 150 USDT"), así que no sirve como precio real. Aquí
 * se toma el mejor precio entre los anuncios que admiten el monto completo:
 * tienen saldo suficiente y el monto cae dentro de sus límites por orden.
 *
 * Si ningún anuncio admite el monto, se usa el precio promedio de ir
 * consumiendo los mejores anuncios hasta cubrirlo.
 *
 * - side "sellers": el usuario COMPRA -> mejor = precio más bajo.
 * - side "buyers": el usuario VENDE -> mejor = precio más alto.
 */
export function executablePrice(
  entries: AdEntry[],
  side: "buyers" | "sellers",
  amountUsdt: number,
  bandPct = 0.12
): number {
  const valid = entries.filter(
    (e) =>
      isFinite(e.price) && isFinite(e.amount) && e.price > 0 && e.amount > 0
  );
  if (valid.length === 0 || !(amountUsdt > 0)) return 0;

  const prices = valid.map((e) => e.price).sort((a, b) => a - b);
  const median = prices[Math.floor(prices.length / 2)];
  const inBand = valid
    .filter(
      (e) => e.price >= median * (1 - bandPct) && e.price <= median * (1 + bandPct)
    )
    .sort((a, b) => (side === "sellers" ? a.price - b.price : b.price - a.price));

  const fits = inBand.find((e) => {
    if (!isReputable(e)) return false;
    const fiat = amountUsdt * e.price;
    if (e.amount < amountUsdt) return false;
    if (e.minFiat !== undefined && isFinite(e.minFiat) && fiat < e.minFiat) return false;
    if (e.maxFiat !== undefined && isFinite(e.maxFiat) && e.maxFiat > 0 && fiat > e.maxFiat) return false;
    return true;
  });
  if (fits) return fits.price;

  let remaining = amountUsdt;
  let cost = 0;
  let filled = 0;
  for (const e of inBand) {
    const take = Math.min(remaining, e.amount);
    cost += take * e.price;
    filled += take;
    remaining -= take;
    if (remaining <= 0) break;
  }
  return filled > 0 ? cost / filled : 0;
}

/**
 * Resume un lado del libro P2P descartando ads basura (precios extremos).
 * Calcula la mediana de precios y se queda con los anuncios dentro de ±bandPct
 * de la mediana (default 12%). Esto elimina ads fraudulentos/atípicos.
 *
 * - side "buyers": anunciantes que COMPRAN (el usuario vende) -> best = máximo.
 * - side "sellers": anunciantes que VENDEN (el usuario compra) -> best = mínimo.
 */
export function summarizeAds(
  entries: AdEntry[],
  side: "buyers" | "sellers",
  bandPct = 0.12
): SideSummary {
  const valid = entries.filter(
    (e) =>
      isFinite(e.price) &&
      isFinite(e.amount) &&
      e.price > 0 &&
      e.amount > 0
  );
  if (valid.length === 0) {
    return { avgPrice: 0, totalVolume: 0, bestPrice: 0 };
  }

  const prices = valid.map((e) => e.price).sort((a, b) => a - b);
  const median = prices[Math.floor(prices.length / 2)];
  const lo = median * (1 - bandPct);
  const hi = median * (1 + bandPct);

  let totalPriceVol = 0;
  let totalVolume = 0;
  let best = side === "buyers" ? 0 : Infinity;

  for (const e of valid) {
    if (e.price < lo || e.price > hi) continue;
    totalPriceVol += e.price * e.amount;
    totalVolume += e.amount;
    if (side === "buyers" && e.price > best) best = e.price;
    if (side === "sellers" && e.price < best) best = e.price;
  }

  return {
    avgPrice: totalVolume > 0 ? totalPriceVol / totalVolume : 0,
    totalVolume,
    bestPrice: best === Infinity ? 0 : best,
  };
}

export function weightedAvg(
  a: { avgPrice: number; totalVolume: number },
  b: { avgPrice: number; totalVolume: number }
): number {
  const total = a.totalVolume + b.totalVolume;
  if (total <= 0) return 0;
  return (a.avgPrice * a.totalVolume + b.avgPrice * b.totalVolume) / total;
}

/** Precio medio de mercado: promedio de la mejor compra y mejor venta. */
export function midMarketPrice(buyPrice: number, sellPrice: number): number {
  if (buyPrice > 0 && sellPrice > 0) return (buyPrice + sellPrice) / 2;
  return buyPrice > 0 ? buyPrice : sellPrice;
}
