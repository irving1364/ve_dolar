import { prisma } from "./prisma";
import { computeMarketStats, SIGNAL_WINDOW_MS } from "./signals";
import type { MarketStats } from "./telegram";

/**
 * Carga las estadísticas de mercado que usan las señales: último registro
 * válido de Binance contra el promedio de las últimas 24h. Es la única fuente
 * para el cron, Telegram y la web, así nunca quedan desincronizados.
 */
export async function loadMarketStats(
  now: Date = new Date()
): Promise<MarketStats | null> {
  const where = {
    source: "paralelo",
    exchange: "binance",
    price: { gt: 0 },
  };

  const [latest, history] = await Promise.all([
    prisma.rate.findFirst({
      where,
      orderBy: { fetchedAt: "desc" },
    }),
    prisma.rate.findMany({
      where: {
        ...where,
        fetchedAt: { gte: new Date(now.getTime() - SIGNAL_WINDOW_MS) },
      },
      select: { price: true },
    }),
  ]);

  return computeMarketStats(latest, history);
}
