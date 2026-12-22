export interface CloseProfit {
  profit: number;
  profitPct: number;
}

/**
 * Calcula ganancia al cerrar un trade usando el precio de mercado actual.
 * Venta: vendiste caro y recompras barato => profit = (precioVenta - precioActual) * cantidad.
 * Compra: compraste barato y vendes caro => profit = (precioActual - precioCompra) * cantidad.
 */
export function computeCloseProfit(
  type: "sell" | "buy",
  entryPrice: number,
  currentPrice: number,
  amount: number
): CloseProfit | null {
  if (currentPrice <= 0 || entryPrice <= 0) return null;

  if (type === "sell") {
    return {
      profit: (entryPrice - currentPrice) * amount,
      profitPct: ((entryPrice - currentPrice) / entryPrice) * 100,
    };
  }

  return {
    profit: (currentPrice - entryPrice) * amount,
    profitPct: ((currentPrice - entryPrice) / entryPrice) * 100,
  };
}

export interface ExitMarket {
  /** Precio de Binance al comprar / al vender (el mejor de los bancos configurados). */
  buyPrice: number;
  sellPrice: number;
  banks?: { bank: string; buyPrice: number; sellPrice: number }[];
}

/**
 * Precio al que hoy se cerraría la operación: lo que pagan por vender lo que
 * compraste, o lo que cuesta recomprar lo que vendiste. Si la operación tiene
 * banco, se usa el precio de ese banco; null si no hay dato de ese banco.
 */
export function exitPrice(
  trade: { type: string; bank?: string | null },
  market: ExitMarket
): number | null {
  const side = trade.bank
    ? market.banks?.find((b) => b.bank === trade.bank)
    : market;
  if (!side) return null;
  const price = trade.type === "buy" ? side.sellPrice : side.buyPrice;
  return price > 0 ? price : null;
}

/** Una compra cumple cuando ya se puede vender al objetivo; una venta, cuando se puede recomprar. */
export function targetReached(type: string, exit: number, target: number): boolean {
  return type === "buy" ? exit >= target : exit <= target;
}

/** Precio objetivo que deja la ganancia pedida (en %) sobre el precio de entrada. */
export function targetFromGain(type: string, entryPrice: number, gainPct: number): number {
  const factor = type === "buy" ? 1 + gainPct / 100 : 1 - gainPct / 100;
  return Math.round(entryPrice * factor * 100) / 100;
}
