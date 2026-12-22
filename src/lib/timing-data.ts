import { prisma } from "./prisma";
import { analyzeTiming, getVetParts } from "./timing";
import type { DayType, TimingAnalysis, TimingPoint } from "./timing";
import { loadReferenceAmountUsdt } from "./app-config";
import { COMBINED_BANKS, bankLabel, getP2PBanks } from "./exchanges/types";
import { analyzeStrategy } from "./strategy";
import type { OtherExchangeRow, Strategy, StrategyRow } from "./strategy";
import { analyzeCycle, cycleMarginPct } from "./cycle";
import type { CycleAnalysis } from "./cycle";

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

export interface BankNow {
  bank: string;
  label: string;
  buyPrice: number;
  sellPrice: number;
  /** % que se pierde al comprar y vender al instante por este banco. */
  spreadPct: number;
}

export interface BankOption {
  bank: string;
  label: string;
}


export interface CycleData {
  /** "reference": usa el precio de referencia como precio de venta. */
  basis: "real" | "reference";
  /** Tasa oficial (BCV) más reciente. */
  officialPrice: number | null;
  /** Margen de vender ahora lo comprado a la tasa oficial, en %. */
  nowMarginPct: number | null;
  banks: { bank: string; label: string; marginPct: number }[];
  analysis: CycleAnalysis;
}

/** Datos de "Mejor momento" junto con las series con las que se calcularon. */
export interface TimingSeries {
  data: TimingData;
  realPoints: TimingPoint[];
  referencePoints: TimingPoint[];
}

export interface TimingData {
  /** Comprar dólares en el banco a tasa oficial y venderlos en Binance. */
  cycle: CycleData;
  /**
   * Banco con el que se calcula todo (compra y venta por el mismo banco).
   * null: se toma el banco más barato para comprar y el que más paga para
   * vender, lo que obliga a mover los bolívares de un banco a otro.
   */
  bank: string | null;
  bankOptions: BankOption[];
  /** Patrón con precios reales de compra y venta de Binance. */
  real: TimingAnalysis;
  /** Patrón con el precio de referencia (más historia, sin diferencial). */
  reference: TimingAnalysis;
  realSince: string;
  amountUsdt: number;
  now: TimingNow | null;
  /** Precio actual por cada banco configurado (vacío si no hay dato reciente). */
  banks: BankNow[];
  /** Lectura del momento y reglas probadas contra el histórico. */
  strategy: Strategy;
}

function pct(value: number, base: number): number {
  return Math.round((value / base - 1) * 100000) / 1000;
}

/** Une cada registro de Binance con el del banco tomado en la misma pasada. */
const BANK_MATCH_MS = 3 * 60 * 1000;

export async function loadTimingData(
  now: Date = new Date(),
  bankParam?: string | null
): Promise<TimingData> {
  return (await loadTimingSeries(now, bankParam)).data;
}

export async function loadTimingSeries(
  now: Date = new Date(),
  bankParam?: string | null
): Promise<TimingSeries> {
  const since = new Date(now.getTime() - TIMING_WINDOW_MS);
  const configured = getP2PBanks();
  let selected: string | null =
    bankParam === COMBINED_BANKS
      ? null
      : bankParam && configured.includes(bankParam)
        ? bankParam
        : configured[0] ?? null;

  const [rows, otherRows, bankRows, bankHistory, officialRows] = await Promise.all([
    prisma.rate.findMany({
      where: {
        source: "paralelo",
        exchange: "binance",
        price: { gt: 0 },
        fetchedAt: { gte: since },
      },
      select: {
        price: true,
        buyPrice: true,
        sellPrice: true,
        buyVolume: true,
        sellVolume: true,
        fetchedAt: true,
      },
      orderBy: { fetchedAt: "asc" },
    }),
    prisma.rate.findMany({
      where: {
        source: "paralelo",
        exchange: { in: ["bybit", "okx"] },
        price: { gt: 0 },
        fetchedAt: { gte: since },
      },
      select: { exchange: true, price: true, fetchedAt: true },
    }),
    prisma.rate.findMany({
      where: {
        source: "banco",
        fetchedAt: { gte: new Date(now.getTime() - 30 * 60 * 1000) },
      },
      select: { exchange: true, buyPrice: true, sellPrice: true, fetchedAt: true },
      orderBy: { fetchedAt: "desc" },
    }),
    selected
      ? prisma.rate.findMany({
          where: {
            source: "banco",
            exchange: selected,
            buyPrice: { gt: 0 },
            sellPrice: { gt: 0 },
            fetchedAt: { gte: since > SIDES_FIXED_FROM ? since : SIDES_FIXED_FROM },
          },
          select: { buyPrice: true, sellPrice: true, fetchedAt: true },
          orderBy: { fetchedAt: "asc" },
        })
      : Promise.resolve([]),
    prisma.rate.findMany({
      where: { source: "bcv", price: { gt: 0 }, fetchedAt: { gte: since } },
      select: { price: true, fetchedAt: true },
      orderBy: { fetchedAt: "asc" },
    }),
  ]);

  // Sin historia de ese banco no hay nada que analizar: se usa el combinado.
  if (bankHistory.length === 0) selected = null;

  // Último precio de cada banco, en el orden configurado.
  const banks: BankNow[] = [];
  for (const bank of getP2PBanks()) {
    const r = bankRows.find((x) => x.exchange === bank && x.buyPrice && x.sellPrice);
    if (!r || !r.buyPrice || !r.sellPrice) continue;
    banks.push({
      bank,
      label: bankLabel(bank),
      buyPrice: r.buyPrice,
      sellPrice: r.sellPrice,
      spreadPct: pct(r.buyPrice, r.sellPrice),
    });
  }

  const realFrom = REAL_PRICES_FROM.getTime();
  const sidesFrom = SIDES_FIXED_FROM.getTime();
  const realPoints: TimingPoint[] = [];
  const recentPoints: TimingPoint[] = [];
  const referencePoints: TimingPoint[] = [];
  const strategyRows: StrategyRow[] = [];

  const addPoint = (ts: number, buy: number, sell: number) => {
    const point = { ts, buy, sell };
    recentPoints.push(point);
    if (ts >= realFrom) realPoints.push(point);
  };
  for (const b of bankHistory) {
    if (b.buyPrice && b.sellPrice) addPoint(b.fetchedAt.getTime(), b.buyPrice, b.sellPrice);
  }

  let bi = 0;
  for (const r of rows) {
    const ts = r.fetchedAt.getTime();
    referencePoints.push({ ts, buy: r.price, sell: r.price });

    let buy = r.buyPrice;
    let sell = r.sellPrice;
    if (selected) {
      // El registro del banco se guarda segundos después del de Binance.
      while (
        bi + 1 < bankHistory.length &&
        Math.abs(bankHistory[bi + 1].fetchedAt.getTime() - ts) <=
          Math.abs(bankHistory[bi].fetchedAt.getTime() - ts)
      ) {
        bi++;
      }
      const b = bankHistory[bi];
      const near = b && Math.abs(b.fetchedAt.getTime() - ts) <= BANK_MATCH_MS;
      buy = near ? b.buyPrice : null;
      sell = near ? b.sellPrice : null;
    }

    strategyRows.push({
      ts,
      price: r.price,
      buy,
      sell,
      // En Binance buyVolume es la demanda (compradores) y sellVolume la oferta.
      demand: r.buyVolume,
      supply: r.sellVolume,
    });
    if (!selected && ts >= sidesFrom && r.buyPrice && r.sellPrice) {
      addPoint(ts, r.buyPrice, r.sellPrice);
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

  const others: Record<string, OtherExchangeRow[]> = { bybit: [], okx: [] };
  for (const r of otherRows) {
    if (r.exchange && others[r.exchange]) {
      others[r.exchange].push({ ts: r.fetchedAt.getTime(), price: r.price });
    }
  }

  const real = analyzeTiming(realPoints);
  const reference = analyzeTiming(referencePoints);

  // Ciclo del banco: precio de venta frente a la tasa oficial de cada momento.
  const official = officialRows.map((r) => ({ ts: r.fetchedAt.getTime(), price: r.price }));
  const officialPrice = official.length ? official[official.length - 1].price : null;
  const cycleBasis = real.business.reliable ? "real" : "reference";
  const cycle: CycleData = {
    basis: cycleBasis,
    officialPrice,
    nowMarginPct:
      current && officialPrice ? cycleMarginPct(current.sellPrice, officialPrice) : null,
    banks: officialPrice
      ? banks.flatMap((b) => {
          const marginPct = cycleMarginPct(b.sellPrice, officialPrice);
          return marginPct === null ? [] : [{ bank: b.bank, label: b.label, marginPct }];
        })
      : [],
    analysis: analyzeCycle(
      cycleBasis === "real" ? realPoints : referencePoints,
      official
    ),
  };

  const data: TimingData = {
    cycle,
    real,
    reference,
    strategy: analyzeStrategy({
      rows: strategyRows,
      others: Object.values(others),
      realFrom,
      timing: { real, reference },
      now: now.getTime(),
    }),
    realSince: REAL_PRICES_FROM.toISOString(),
    amountUsdt: await loadReferenceAmountUsdt(),
    now: current,
    banks,
    bank: selected,
    bankOptions: configured.map((bank) => ({ bank, label: bankLabel(bank) })),
  };
  return { data, realPoints, referencePoints };
}
