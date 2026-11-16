import type { MarketStats } from "./telegram";

export interface RateHistoryPoint {
  price: number;
}

/** Ventana del promedio contra el que se compara el precio actual. */
export const SIGNAL_WINDOW_HOURS = 24;
export const SIGNAL_WINDOW_MS = SIGNAL_WINDOW_HOURS * 60 * 60 * 1000;

/** Una misma señal no se repite antes de este tiempo. */
export const SIGNAL_REPEAT_MS = 3 * 60 * 60 * 1000;

/**
 * Umbrales de señal, en % de distancia del precio actual al promedio de 24h.
 * Todos son positivos: los de compra se aplican por debajo del promedio y los
 * de venta por encima.
 */
export interface SignalThresholds {
  buyPct: number;
  strongBuyPct: number;
  sellPct: number;
  strongSellPct: number;
}

/**
 * Valores recomendados, calibrados con el histórico real (oct-nov 2026):
 * con un mercado que sube ~0,5% diario el precio pasa casi siempre por encima
 * del promedio, por eso la venta exige más distancia que la compra.
 */
export const DEFAULT_THRESHOLDS: SignalThresholds = {
  buyPct: 0.5,
  strongBuyPct: 1.0,
  sellPct: 1.0,
  strongSellPct: 1.5,
};

export const THRESHOLD_MIN = 0.1;
export const THRESHOLD_MAX = 20;

export const THRESHOLD_KEYS = [
  "buyPct",
  "strongBuyPct",
  "sellPct",
  "strongSellPct",
] as const satisfies readonly (keyof SignalThresholds)[];

function cleanPct(value: unknown, fallback: number): number {
  const n = typeof value === "string" ? Number(value.replace(",", ".")) : value;
  if (typeof n !== "number" || !isFinite(n)) return fallback;
  const clamped = Math.min(THRESHOLD_MAX, Math.max(THRESHOLD_MIN, n));
  return Math.round(clamped * 100) / 100;
}

/**
 * Convierte los ajustes guardados de un usuario (o cualquier objeto parcial)
 * en umbrales válidos: usa el valor recomendado si falta alguno, limita el
 * rango y garantiza que la señal fuerte nunca sea más laxa que la normal.
 */
export function resolveThresholds(
  raw?: Partial<Record<keyof SignalThresholds, unknown>> | null
): SignalThresholds {
  const buyPct = cleanPct(raw?.buyPct, DEFAULT_THRESHOLDS.buyPct);
  const sellPct = cleanPct(raw?.sellPct, DEFAULT_THRESHOLDS.sellPct);
  return {
    buyPct,
    strongBuyPct: Math.max(
      buyPct,
      cleanPct(raw?.strongBuyPct, DEFAULT_THRESHOLDS.strongBuyPct)
    ),
    sellPct,
    strongSellPct: Math.max(
      sellPct,
      cleanPct(raw?.strongSellPct, DEFAULT_THRESHOLDS.strongSellPct)
    ),
  };
}

/**
 * Valida un cambio de umbrales pedido por el usuario. Solo se tocan los
 * campos presentes en `body`; el resto conserva el valor de `current`.
 * Devuelve los campos a guardar o un mensaje de error para mostrar.
 */
export function parseThresholdUpdate(
  body: Record<string, unknown>,
  current: SignalThresholds
): { data: Partial<SignalThresholds> } | { error: string } {
  const data: Partial<SignalThresholds> = {};

  for (const key of THRESHOLD_KEYS) {
    const raw = body[key];
    if (raw === undefined) continue;
    const n = typeof raw === "string" ? Number(raw.replace(",", ".")) : raw;
    if (
      typeof n !== "number" ||
      !isFinite(n) ||
      n < THRESHOLD_MIN ||
      n > THRESHOLD_MAX
    ) {
      return {
        error: `Los porcentajes deben estar entre ${THRESHOLD_MIN} y ${THRESHOLD_MAX}`,
      };
    }
    data[key] = Math.round(n * 100) / 100;
  }

  const next = { ...current, ...data };
  if (next.strongBuyPct < next.buyPct) {
    return { error: "La compra fuerte debe ser igual o mayor que la compra" };
  }
  if (next.strongSellPct < next.sellPct) {
    return { error: "La venta fuerte debe ser igual o mayor que la venta" };
  }
  return { data };
}

/**
 * Calcula las estadísticas de mercado usadas por las señales.
 * `latest` es el registro de referencia (Binance) y `history` los registros
 * de las últimas 24h. Los precios en 0 (fallos de la fuente) se descartan.
 */
export function computeMarketStats(
  latest: { price: number; buyPrice?: number | null; sellPrice?: number | null; buyVolume?: number | null; sellVolume?: number | null } | null,
  history: RateHistoryPoint[]
): MarketStats | null {
  if (!latest || !(latest.price > 0)) return null;

  const prices = history.map((r) => r.price).filter((p) => p > 0);
  if (prices.length < 10) return null;

  const currentPrice = latest.price;
  const avgPrice = prices.reduce((s, p) => s + p, 0) / prices.length;
  const maxPrice = Math.max(...prices);
  const minPrice = Math.min(...prices);
  const pctAboveAvg = ((currentPrice - avgPrice) / avgPrice) * 100;

  const buyVolume = latest.buyVolume ?? 0;
  const sellVolume = latest.sellVolume ?? 0;
  const totalVolume = buyVolume + sellVolume;
  const sellPrice = latest.sellPrice ?? 0;
  const buyPrice = latest.buyPrice ?? 0;
  const marketSpread = sellPrice - buyPrice;
  const marketSpreadPct = sellPrice > 0 ? (marketSpread / sellPrice) * 100 : 100;
  // Solo informativo: el spread del libro P2P es demasiado ruidoso (1%-23%)
  // para usarlo como filtro de la señal.
  const isLiquid = marketSpreadPct < 3;

  return {
    currentPrice,
    avgPrice,
    maxPrice,
    minPrice,
    pctAboveAvg,
    buyVolume,
    sellVolume,
    totalVolume,
    sellPrice,
    buyPrice,
    isLiquid,
  };
}

export type SignalLevel = "strong_sell" | "sell" | "strong_buy" | "buy" | null;

/**
 * Evalúa la señal de mercado según la distancia al promedio de 24h y los
 * umbrales del usuario (o los recomendados si no se pasan).
 */
export function evaluateSignal(
  stats: MarketStats,
  thresholds: SignalThresholds = DEFAULT_THRESHOLDS
): SignalLevel {
  const pct = stats.pctAboveAvg;
  if (pct >= thresholds.strongSellPct) return "strong_sell";
  if (pct >= thresholds.sellPct) return "sell";
  if (pct <= -thresholds.strongBuyPct) return "strong_buy";
  if (pct <= -thresholds.buyPct) return "buy";
  return null;
}

/**
 * Decide si hay que avisar de una señal. Se avisa cuando cambia de dirección
 * (compra/venta), cuando pasa de normal a fuerte, o si ya pasó el tiempo de
 * repetición desde el último aviso. Así una señal que sigue activa no se
 * reenvía en cada corrida del cron.
 */
export function shouldNotifySignal(
  level: Exclude<SignalLevel, null>,
  lastLevel: string | null | undefined,
  lastAt: Date | null | undefined,
  now: Date
): boolean {
  if (!lastLevel || !lastAt) return true;
  if (now.getTime() - lastAt.getTime() >= SIGNAL_REPEAT_MS) return true;

  const side = (l: string) => (l.endsWith("sell") ? "sell" : "buy");
  if (side(level) !== side(lastLevel)) return true;

  const isStrong = (l: string) => l.startsWith("strong_");
  return isStrong(level) && !isStrong(lastLevel);
}

/** Señal simple usada en el resumen diario. */
export function dailySignalLabel(
  stats: MarketStats,
  thresholds: SignalThresholds = DEFAULT_THRESHOLDS
): string {
  const level = evaluateSignal(stats, thresholds);
  switch (level) {
    case "strong_sell":
      return "🟢 Vender USDT";
    case "sell":
      return "✅ Vender";
    case "strong_buy":
      return "🟣 Comprar USDT";
    case "buy":
      return "✅ Comprar";
    default:
      return "⏸️ Esperar";
  }
}
