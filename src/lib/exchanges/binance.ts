import { getP2PBanks } from "./types";
import type { BankPrice, ExchangeDepth } from "./types";
import {
  summarizeAds,
  midMarketPrice,
  executablePrice,
  getReferenceAmountUsdt,
} from "./stats";
import type { AdEntry } from "./stats";

export interface BinanceAd {
  adv: {
    price: string;
    surplusAmount: string;
    minSingleTransAmount?: string;
    maxSingleTransAmount?: string;
    dynamicMaxSingleTransAmount?: string;
    isTradable?: boolean;
  };
  advertiser?: {
    monthOrderCount?: number;
    monthFinishRate?: number;
  };
}

export interface BinanceResponse {
  success: boolean;
  data: BinanceAd[];
}

const BINANCE_URL = "https://p2p.binance.com/bapi/c2c/v2/friendly/c2c/adv/search";

function getHeaders(): Record<string, string> {
  return {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
    "Content-Type": "application/json",
  };
}

/**
 * Consulta anuncios P2P de Binance USDT/VES.
 *
 * OJO: tradeType es la accion del USUARIO, no la del anunciante.
 * tradeType "BUY": el usuario compra -> devuelve anunciantes que VENDEN USDT.
 * tradeType "SELL": el usuario vende -> devuelve anunciantes que COMPRAN USDT.
 */
async function getAdsRaw(
  tradeType: "BUY" | "SELL",
  maxPages = 10,
  payTypes?: string[]
): Promise<AdEntry[]> {
  const entries: AdEntry[] = [];

  for (let page = 1; page <= maxPages; page++) {
    const res = await fetch(BINANCE_URL, {
      method: "POST",
      headers: getHeaders(),
      body: JSON.stringify({
        asset: "USDT",
        fiat: "VES",
        tradeType,
        page,
        rows: 20,
        publisherType: "merchant",
        ...(payTypes ? { payTypes } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) break;

    const json = (await res.json()) as BinanceResponse;
    const ads = json.data ?? [];

    if (ads.length === 0) break;

    for (const ad of ads) {
      if (ad.adv.isTradable === false) continue;
      const minFiat = parseFloat(ad.adv.minSingleTransAmount ?? "");
      const maxFiat = parseFloat(
        ad.adv.dynamicMaxSingleTransAmount ?? ad.adv.maxSingleTransAmount ?? ""
      );
      entries.push({
        price: parseFloat(ad.adv.price),
        amount: parseFloat(ad.adv.surplusAmount),
        minFiat: isFinite(minFiat) ? minFiat : undefined,
        maxFiat: isFinite(maxFiat) ? maxFiat : undefined,
        monthOrders:
          typeof ad.advertiser?.monthOrderCount === "number"
            ? ad.advertiser.monthOrderCount
            : undefined,
        finishRate:
          typeof ad.advertiser?.monthFinishRate === "number"
            ? ad.advertiser.monthFinishRate
            : undefined,
      });
    }

    if (page < maxPages) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  return entries;
}

/** Páginas por banco: el mejor anuncio que admite el monto suele estar al inicio. */
const BANK_PAGES = 3;

/**
 * Precio ejecutable por banco. El precio cambia mucho según el banco con el
 * que se paga o se cobra, así que el del mercado completo no es el que le
 * toca a alguien que solo tiene cuenta en ciertos bancos.
 */
async function fetchBankPrices(banks: string[], amount: number): Promise<BankPrice[]> {
  const results = await Promise.all(
    banks.map(async (bank): Promise<BankPrice | null> => {
      try {
        const [sellerAds, buyerAds] = await Promise.all([
          getAdsRaw("BUY", BANK_PAGES, [bank]),
          getAdsRaw("SELL", BANK_PAGES, [bank]),
        ]);
        const buyPrice = executablePrice(sellerAds, "sellers", amount);
        const sellPrice = executablePrice(buyerAds, "buyers", amount);
        return buyPrice > 0 && sellPrice > 0 ? { bank, buyPrice, sellPrice } : null;
      } catch {
        return null;
      }
    })
  );
  return results.filter((r): r is BankPrice => r !== null);
}

/** `amountUsdt`: monto de la orden típica; por defecto, el de entorno. */
export async function fetchBinanceDepth(amountUsdt?: number): Promise<ExchangeDepth> {
  const amount =
    amountUsdt !== undefined && amountUsdt > 0 ? amountUsdt : getReferenceAmountUsdt();
  const [sellerAds, buyerAds, banks] = await Promise.all([
    getAdsRaw("BUY"),
    getAdsRaw("SELL"),
    fetchBankPrices(getP2PBanks(), amount),
  ]);

  // Lado vendedor (el usuario compra) -> best = mínimo.
  const sellers = summarizeAds(sellerAds, "sellers");
  // Lado comprador (el usuario vende) -> best = máximo.
  const buyers = summarizeAds(buyerAds, "buyers");

  // Precio ejecutable para un monto típico, no el mejor anuncio suelto: el
  // primero del libro suele ser una oferta mínima que no admite el monto.
  let buyPrice = executablePrice(sellerAds, "sellers", amount) || sellers.bestPrice;
  let sellPrice = executablePrice(buyerAds, "buyers", amount) || buyers.bestPrice;

  // Con bancos configurados manda el mejor precio entre ellos: se compra por
  // el banco más barato y se vende por el que más paga.
  if (banks.length > 0) {
    buyPrice = Math.min(...banks.map((b) => b.buyPrice));
    sellPrice = Math.max(...banks.map((b) => b.sellPrice));
  }

  return {
    exchange: "binance",
    buyPrice,
    sellPrice,
    // Los volúmenes de Binance se guardan desde siempre como
    // buyVolume = demanda (compradores) y sellVolume = oferta (vendedores),
    // que es como los rotulan Telegram y las mejores horas. Se mantiene así
    // para no invertir el histórico.
    buyVolume: buyers.totalVolume,
    sellVolume: sellers.totalVolume,
    avgPrice: midMarketPrice(buyPrice, sellPrice),
    ...(banks.length > 0 ? { banks } : {}),
  };
}
