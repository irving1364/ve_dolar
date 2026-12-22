import type { ExchangeDepth } from "./types";
import { summarizeAds, midMarketPrice } from "./stats";
import type { AdEntry } from "./stats";

export interface BinanceAd {
  adv: {
    price: string;
    surplusAmount: string;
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
  maxPages = 10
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
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) break;

    const json = (await res.json()) as BinanceResponse;
    const ads = json.data ?? [];

    if (ads.length === 0) break;

    for (const ad of ads) {
      entries.push({
        price: parseFloat(ad.adv.price),
        amount: parseFloat(ad.adv.surplusAmount),
      });
    }

    if (page < maxPages) {
      await new Promise((r) => setTimeout(r, 150));
    }
  }

  return entries;
}

export async function fetchBinanceDepth(): Promise<ExchangeDepth> {
  const [sellerAds, buyerAds] = await Promise.all([
    getAdsRaw("BUY"),
    getAdsRaw("SELL"),
  ]);

  // Lado vendedor (el usuario compra) -> best = mínimo.
  const sellers = summarizeAds(sellerAds, "sellers");
  // Lado comprador (el usuario vende) -> best = máximo.
  const buyers = summarizeAds(buyerAds, "buyers");

  return {
    exchange: "binance",
    buyPrice: sellers.bestPrice,
    sellPrice: buyers.bestPrice,
    // Los volúmenes de Binance se guardan desde siempre como
    // buyVolume = demanda (compradores) y sellVolume = oferta (vendedores),
    // que es como los rotulan Telegram y las mejores horas. Se mantiene así
    // para no invertir el histórico.
    buyVolume: buyers.totalVolume,
    sellVolume: sellers.totalVolume,
    avgPrice: midMarketPrice(sellers.bestPrice, buyers.bestPrice),
  };
}
