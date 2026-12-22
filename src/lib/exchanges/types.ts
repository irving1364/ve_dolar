export const P2P_EXCHANGES = ["binance", "bybit", "okx"] as const;

export type P2PExchange = (typeof P2P_EXCHANGES)[number];

export const EXCHANGE_LABELS: Record<P2PExchange, string> = {
  binance: "Binance",
  bybit: "Bybit",
  okx: "OKX",
};

/**
 * Profundidad normalizada de un exchange P2P (USDT/VES).
 *
 * Convención de precios (conservadora, igual para todos los exchanges):
 * - buyPrice: mejor (MENOR) precio de un vendedor de USDT => lo que pagas al COMPRAR USDT.
 * - sellPrice: mejor (MAYOR) precio de un comprador de USDT => lo que recibes al VENDER USDT.
 * En Binance ambos son el precio ejecutable para un monto típico
 * (P2P_REFERENCE_AMOUNT_USDT, 3.000 USDT por defecto), no el mejor anuncio suelto,
 * y el mejor entre los bancos configurados (P2P_BANKS) cuando hay anuncios de ellos.
 * - buyVolume / sellVolume: volumen USDT del lado de vendedores / compradores.
 * - avgPrice: precio promedio ponderado por volumen (ambos lados).
 */
/** Precio ejecutable en Binance pagando o cobrando por un banco concreto. */
export interface BankPrice {
  /** Identificador del método de pago en Binance, p. ej. "BancoDeVenezuela". */
  bank: string;
  buyPrice: number;
  sellPrice: number;
}

/** Bancos por defecto con los que se calculan los precios de Binance. */
export const DEFAULT_P2P_BANKS = ["BancoDeVenezuela", "BNCBancoNacional"];

export const BANK_LABELS: Record<string, string> = {
  BancoDeVenezuela: "Banco de Venezuela",
  BNCBancoNacional: "BNC",
  Banesco: "Banesco",
  Mercantil: "Mercantil",
  Provincial: "Provincial",
  Bancamiga: "Bancamiga",
  BancoDelTesoro: "Banco del Tesoro",
  PagoMovil: "Pago Móvil",
};

/** Valor de `bank` que pide el mejor banco en cada lado en vez de uno solo. */
export const COMBINED_BANKS = "all";

export function bankLabel(bank: string): string {
  return BANK_LABELS[bank] ?? bank;
}

/**
 * Bancos configurados (P2P_BANKS, separados por coma). Vacío a propósito
 * ("") desactiva el filtro y se usa el mercado completo.
 */
export function getP2PBanks(): string[] {
  const raw = process.env.P2P_BANKS;
  if (raw === undefined) return [...DEFAULT_P2P_BANKS];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export interface ExchangeDepth {
  exchange: P2PExchange;
  buyPrice: number;
  sellPrice: number;
  buyVolume: number;
  sellVolume: number;
  avgPrice: number;
  /** Solo Binance: precio por cada banco configurado. */
  banks?: BankPrice[];
}

export function getEnabledExchanges(): P2PExchange[] {
  const raw = process.env.P2P_EXCHANGES;
  if (!raw) return [...P2P_EXCHANGES];
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is P2PExchange =>
      (P2P_EXCHANGES as readonly string[]).includes(s)
    );
}

export function isExchangeEnabled(exchange: P2PExchange): boolean {
  return getEnabledExchanges().includes(exchange);
}
