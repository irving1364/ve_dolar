import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  DEPTH_FETCHERS,
  getEnabledExchanges,
  validateDepth,
} from "@/lib/exchanges";
import type { ExchangeDepth } from "@/lib/exchanges";
import {
  sendTelegram,
  buildTargetReachedMessage,
  buildSellSignalMessage,
  buildBuySignalMessage,
  buildStableStatusMessage,
  buildPriceAlertMessage,
  buildBestHoursSection,
  buildExchangeComparisonSection,
  buildDailySummaryMessage,
  buildTimingWindowMessage,
  buildDayPlanMessage,
  buildCollectionAlertMessage,
} from "@/lib/telegram";
import { currentWindow, getVetParts } from "@/lib/timing";
import { loadTimingData } from "@/lib/timing-data";
import type { TimingData } from "@/lib/timing-data";
import { exitPrice, targetReached } from "@/lib/trades";
import type { ExitMarket } from "@/lib/trades";
import { bankLabel, getP2PBanks } from "@/lib/exchanges/types";
import { fetchBinanceDepth } from "@/lib/exchanges";
import {
  getConfigValue,
  loadReferenceAmountUsdt,
  setConfigValue,
} from "@/lib/app-config";
import { healthEvent } from "@/lib/health";
import { ADMIN_EMAIL } from "@/lib/admin";
import { computeBestHours } from "@/lib/analysis";
import type { BestHours } from "@/lib/analysis";
import type { MarketStats } from "@/lib/telegram";
import { loadMarketStats } from "@/lib/market-data";
import { fetchTodayAperturas } from "@/lib/aperturas";
import { fetchTodayVemiAperturas } from "@/lib/vemi";
import { fetchIntervencionRate } from "@/lib/hdavzla";
import {
  evaluateSignal,
  dailySignalLabel,
  resolveThresholds,
  shouldNotifySignal,
} from "@/lib/signals";

const DOLARFLOW_URLS = {
  bcv: "https://dolarflow.com/api/oficial/",
  paralelo: "https://dolarflow.com/api/paralelo/",
};

interface DolarflowResponse {
  exito: boolean;
  precio: number;
}

async function fetchDolarflowPrice(url: string): Promise<number> {
  const res = await fetch(url, {
    next: { revalidate: 0 },
    signal: AbortSignal.timeout(15000),
  });

  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${url}`);
  }

  const data: DolarflowResponse = await res.json();

  if (!data.exito || typeof data.precio !== "number") {
    throw new Error(`Unexpected response from ${url}: ${JSON.stringify(data)}`);
  }

  return data.precio;
}

/**
 * Avisa una sola vez cuando una operacion abierta ya se puede cerrar al
 * objetivo: una compra se mide contra el precio de venta y una venta contra
 * el de recompra, del banco de la operacion si lo tiene.
 */
async function evaluateTradesForUser(
  userId: string,
  market: ExitMarket,
  chatId: string
): Promise<void> {
  const openTrades = await prisma.trade.findMany({
    where: {
      status: "open",
      userId,
      targetPrice: { not: null },
      targetNotifiedAt: null,
    },
  });

  for (const t of openTrades) {
    if (!t.targetPrice) continue;
    const exit = exitPrice(t, market);
    if (exit === null || !targetReached(t.type, exit, t.targetPrice)) continue;

    await sendTelegram(chatId, buildTargetReachedMessage(t, exit));
    await prisma.trade.update({
      where: { id: t.id },
      data: { targetNotifiedAt: new Date() },
    });
  }
}

async function evaluatePriceAlertsForUser(
  userId: string,
  currentPrice: number,
  chatId: string
): Promise<void> {
  const activeAlerts = await prisma.priceAlert.findMany({
    where: { userId, active: true },
  });

  for (const alert of activeAlerts) {
    const direction = alert.direction as "above" | "below";
    const reached =
      direction === "above"
        ? currentPrice >= alert.targetPrice
        : currentPrice <= alert.targetPrice;

    if (!reached) continue;

    await sendTelegram(
      chatId,
      buildPriceAlertMessage(direction, alert.targetPrice, currentPrice)
    );
    await prisma.priceAlert.update({
      where: { id: alert.id },
      data: { active: false, triggeredAt: new Date() },
    });
  }
}

/** Tiempo maximo que se reutiliza la ultima referencia valida si la fuente falla. */
const REFERENCE_MAX_AGE_MS = 3 * 60 * 60 * 1000;

interface MarketContext {
  stats: MarketStats;
  bestHours: BestHours | null;
}

/** Estadisticas y mejores horas: iguales para todos los usuarios, se cargan una vez. */
async function loadMarketContext(): Promise<MarketContext | null> {
  const [stats, bestHours] = await Promise.all([
    loadMarketStats(),
    prisma.rate
      .findMany({
        where: {
          source: "paralelo",
          exchange: "binance",
          price: { gt: 0 },
          fetchedAt: { gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
        },
        select: { price: true, buyVolume: true, sellVolume: true, fetchedAt: true },
        orderBy: { fetchedAt: "asc" },
      })
      .then(computeBestHours),
  ]);

  if (!stats) return null;
  return { stats, bestHours };
}

type TimingWindow = { key: string; message: string };

/**
 * Si ahora empieza la mejor hora del dia para comprar o vender, devuelve el
 * aviso. Usa el patron con precios reales cuando ya es confiable; si no, el
 * preliminar con el precio de referencia.
 */
function buildTimingWindow(
  data: TimingData,
  depth: ExchangeDepth | undefined,
  now: Date
): TimingWindow | null {
  // Precios del banco con el que se calculo el patron; si no hay, los generales.
  const buyPrice = data.now?.buyPrice ?? depth?.buyPrice ?? 0;
  const sellPrice = data.now?.sellPrice ?? depth?.sellPrice ?? 0;
  if (!(buyPrice > 0) || !(sellPrice > 0)) return null;
  const isReal = data.real[getVetParts(now.getTime()).dayType].reliable;
  const w = currentWindow(isReal ? data.real : data.reference, now.getTime());
  if (!w) return null;

  // La hora sola no basta: si el volumen y los otros exchanges apuntan en
  // contra, no se avisa. La clave no se guarda, asi que el aviso puede salir
  // mas tarde dentro de la misma hora si las condiciones cambian.
  const { score, verdict } = data.strategy;
  if (verdict && (w.kind === "buy" ? score < 0 : score > 0)) return null;

  const buy = w.kind === "buy";
  return {
    key: `${w.dayKey}:${w.kind}`,
    message: buildTimingWindowMessage({
      kind: w.kind,
      hour: w.hour,
      devPct: buy ? w.stat.buyDevPct : w.stat.sellDevPct,
      sharePct: buy ? w.stat.buyBelowAvgShare : w.stat.sellAboveAvgShare,
      days: w.stat.days,
      businessDay: w.timing.dayType === "business",
      isReal,
      buyPrice,
      sellPrice,
      verdict,
      bankLabel: data.bank ? bankLabel(data.bank) : null,
    }),
  };
}

type DayPlan = { day: string; message: string };

/** Horas (Venezuela) en las que se envia el plan del dia si aun no salio. */
const PLAN_FROM_HOUR = 7;
const PLAN_UNTIL_HOUR = 10;

/** Plan del dia: horas que suelen convenir hoy y precios del momento. */
function buildDayPlan(data: TimingData, now: Date): DayPlan | null {
  const { dayKey, hour, dayType } = getVetParts(now.getTime());
  if (hour < PLAN_FROM_HOUR || hour >= PLAN_UNTIL_HOUR) return null;

  const isReal = data.real[dayType].reliable;
  const timing = (isReal ? data.real : data.reference)[dayType];
  const stat = (h: number) => timing.hours.find((x) => x.hour === h);
  const dateLabel = new Intl.DateTimeFormat("es-VE", {
    timeZone: "America/Caracas",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(now);

  return {
    day: dayKey,
    message: buildDayPlanMessage({
      dateLabel,
      businessDay: dayType === "business",
      bankLabel: data.bank ? bankLabel(data.bank) : null,
      isReal,
      days: timing.days,
      bestBuy: timing.bestBuyHours.map((h) => ({ hour: h, devPct: stat(h)?.buyDevPct ?? 0 })),
      bestSell: timing.bestSellHours.map((h) => ({ hour: h, devPct: stat(h)?.sellDevPct ?? 0 })),
      roundTrip: timing.roundTrip,
      currentHour: hour,
      currentDevPct: stat(hour)?.buyDevPct ?? null,
      banks: data.banks,
      verdict: data.strategy.verdict,
    }),
  };
}

const STALE_ALERT_KEY = "lastStaleAlertAt";

/**
 * Avisa al administrador si la recoleccion de Binance lleva rato caida, y otra
 * vez cuando vuelve. Si no corre ningun disparador del cron no hay quien
 * avise: en ese caso el aviso llega al volver, con el tamaño del hueco.
 */
async function reportCollectionHealth(
  lastRecordAt: Date | null,
  savedNow: boolean
): Promise<void> {
  const now = Date.now();
  const lastAlertRaw = Number(await getConfigValue(STALE_ALERT_KEY));
  const event = healthEvent({
    now,
    lastRecordAt: lastRecordAt ? lastRecordAt.getTime() : null,
    savedNow,
    lastAlertAt: lastAlertRaw > 0 ? lastAlertRaw : null,
  });
  if (!event) return;

  const admin = await prisma.user.findUnique({
    where: { email: ADMIN_EMAIL },
    select: { settings: { select: { telegramChatId: true } } },
  });
  const chatId = admin?.settings?.telegramChatId;
  if (chatId) {
    await sendTelegram(chatId, buildCollectionAlertMessage(event.kind, event.gapMinutes));
  }
  await setConfigValue(STALE_ALERT_KEY, event.kind === "down" ? String(now) : "0");
}

type UserSignalSettings = {
  userId: string;
  buyPct: number;
  strongBuyPct: number;
  sellPct: number;
  strongSellPct: number;
  lastSignalLevel: string | null;
  lastSignalAt: Date | null;
  lastStableNotifiedAt: Date | null;
  lastDailySummaryDay: string | null;
};

async function evaluateSignalForUser(
  settings: UserSignalSettings,
  chatId: string,
  market: MarketContext
): Promise<void> {
  const { stats, bestHours } = market;
  const level = evaluateSignal(stats, resolveThresholds(settings));
  const now = new Date();
  const bestHoursSection = buildBestHoursSection(bestHours);

  if (!level) {
    const lastNotified = settings.lastStableNotifiedAt;
    const hourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    if (lastNotified && lastNotified > hourAgo) return;

    await sendTelegram(chatId, buildStableStatusMessage(stats, now, bestHoursSection));
    await prisma.userSettings.update({
      where: { userId: settings.userId },
      data: { lastStableNotifiedAt: now },
    });
    return;
  }

  // La misma señal no se reenvia en cada corrida: solo al aparecer, al cambiar
  // de direccion, al pasar a fuerte o pasado el tiempo de repeticion.
  if (!shouldNotifySignal(level, settings.lastSignalLevel, settings.lastSignalAt, now)) {
    return;
  }

  let msg: string;
  if (level === "strong_sell" || level === "sell") {
    msg = buildSellSignalMessage(
      stats,
      level === "strong_sell" ? "strong" : "soft",
      now,
      bestHoursSection
    );
  } else {
    msg = buildBuySignalMessage(
      stats,
      level === "strong_buy" ? "strong" : "soft",
      now,
      bestHoursSection
    );
  }

  await sendTelegram(chatId, msg);
  await prisma.userSettings.update({
    where: { userId: settings.userId },
    data: { lastSignalLevel: level, lastSignalAt: now },
  });
}

async function sendDailySummaryToUser(
  settings: UserSignalSettings,
  chatId: string,
  exchangeDepths: ExchangeDepth[],
  market: MarketContext
): Promise<void> {
  const now = new Date();
  const vetHour = parseInt(
    new Intl.DateTimeFormat("en", {
      timeZone: "America/Caracas",
      hour: "numeric",
      hour12: false,
    }).format(now)
  );
  const vetMinute = parseInt(
    new Intl.DateTimeFormat("en", {
      timeZone: "America/Caracas",
      minute: "numeric",
    }).format(now)
  );

  // Una vez al dia, a las ~06:00 VET. El cron corre cada 5 minutos, asi que
  // sin la marca del dia saldria repetido en cada pasada de esa media hora.
  if (vetHour !== 6 || vetMinute >= 30) return;
  const today = getVetParts(now.getTime()).dayKey;
  if (settings.lastDailySummaryDay === today) return;

  const fmtDate = new Intl.DateTimeFormat("es-VE", {
    timeZone: "America/Caracas",
    day: "2-digit",
    month: "long",
    year: "numeric",
  });

  const latestBcv = await prisma.rate.findFirst({
    where: { source: "bcv" },
    orderBy: { fetchedAt: "desc" },
  });

  const { stats, bestHours } = market;
  const bcvPrice = latestBcv?.price ?? null;
  const exchangeSection = buildExchangeComparisonSection(exchangeDepths);

  const msg = buildDailySummaryMessage({
    currentPrice: stats.currentPrice,
    avg24h: stats.avgPrice,
    max24h: stats.maxPrice,
    min24h: stats.minPrice,
    pctVsAvg: stats.pctAboveAvg,
    buyVolume: stats.buyVolume,
    sellVolume: stats.sellVolume,
    totalVolume: stats.totalVolume,
    buyPrice: stats.buyPrice || null,
    sellPrice: stats.sellPrice || null,
    bcvPrice,
    dailySignal: dailySignalLabel(stats, resolveThresholds(settings)),
    bestHoursSection: buildBestHoursSection(bestHours),
    exchangeSection,
    dateLabel: fmtDate.format(now).toUpperCase() + " VET",
  });

  await sendTelegram(chatId, msg);
  await prisma.userSettings.update({
    where: { userId: settings.userId },
    data: { lastDailySummaryDay: today },
  });
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  const cronSecret = process.env.CRON_SECRET;
  const authHeader = request.headers.get("authorization");
  const authorized = !cronSecret ? false : authHeader === `Bearer ${cronSecret}`;

  if (!authorized) {
    console.warn("cron: llamada sin autorizacion valida", { hasHeader: !!authHeader });
    return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  }

  const results: { source: string; status: string; detail?: string }[] = [];
  const exchangeDepths: ExchangeDepth[] = [];
  let paraleloPrice = 0;

  // Step 1: Tasas oficiales (BCV)
  try {
    const bcvPrice = await fetchDolarflowPrice(DOLARFLOW_URLS.bcv);
    await prisma.rate.create({
      data: { source: "bcv", price: bcvPrice },
    });
    results.push({ source: "bcv", status: "ok" });
  } catch (err) {
    console.error("Failed to fetch bcv:", err);
    results.push({ source: "bcv", status: "error" });
  }

  // Step 2: Referencia paralela (dolarflow) + profundidad de cada exchange P2P
  let referencePrice = 0;
  try {
    referencePrice = await fetchDolarflowPrice(DOLARFLOW_URLS.paralelo);
    results.push({ source: "paralelo", status: "ok" });
  } catch (err) {
    console.error("Failed to fetch paralelo reference:", err);
    results.push({ source: "paralelo", status: "error" });
  }

  // Si la referencia fallo, se reutiliza la ultima valida reciente. Nunca se
  // guarda un precio en 0: distorsiona el promedio y dispara señales falsas.
  let binancePrice = referencePrice;
  if (!(binancePrice > 0)) {
    const lastValid = await prisma.rate
      .findFirst({
        where: {
          source: "paralelo",
          exchange: "binance",
          price: { gt: 0 },
          fetchedAt: { gte: new Date(Date.now() - REFERENCE_MAX_AGE_MS) },
        },
        orderBy: { fetchedAt: "desc" },
        select: { price: true },
      })
      .catch(() => null);
    binancePrice = lastValid?.price ?? 0;
  }

  // Ultimo registro de Binance antes de esta pasada, para detectar huecos.
  const previousBinance = await prisma.rate
    .findFirst({
      where: { source: "paralelo", exchange: "binance" },
      orderBy: { fetchedAt: "desc" },
      select: { fetchedAt: true },
    })
    .catch(() => null);

  const referenceAmount = await loadReferenceAmountUsdt();
  const enabledExchanges = getEnabledExchanges();
  for (const exchange of enabledExchanges) {
    try {
      const depth =
        exchange === "binance"
          ? await fetchBinanceDepth(referenceAmount)
          : await DEPTH_FETCHERS[exchange]();
      const ref = referencePrice > 0 ? referencePrice : depth.avgPrice;
      if (!validateDepth(depth, ref)) {
        throw new Error(`Depth inválida para ${exchange}`);
      }
      if (exchange === "binance" && !(binancePrice > 0)) {
        throw new Error("Sin precio de referencia valido para binance");
      }

      await prisma.rate.create({
        data: {
          source: "paralelo",
          exchange,
          // Binance conserva el precio de referencia (dolarflow) como siempre.
          price: exchange === "binance" ? binancePrice : depth.avgPrice,
          buyPrice: depth.buyPrice,
          sellPrice: depth.sellPrice,
          buyVolume: depth.buyVolume,
          sellVolume: depth.sellVolume,
        },
      });

      // Precio por banco: fila aparte para poder compararlos en el tiempo.
      for (const b of depth.banks ?? []) {
        await prisma.rate.create({
          data: {
            source: "banco",
            exchange: b.bank,
            price: (b.buyPrice + b.sellPrice) / 2,
            buyPrice: b.buyPrice,
            sellPrice: b.sellPrice,
          },
        });
      }

      exchangeDepths.push(depth);
      if (exchange === "binance") {
        paraleloPrice = depth.sellPrice || depth.buyPrice || 0;
      }
      results.push({ source: `paralelo-${exchange}`, status: "ok" });
    } catch (err) {
      console.error(`Failed to fetch ${exchange}:`, err);
      results.push({ source: `paralelo-${exchange}`, status: "error" });
    }
  }

  if (enabledExchanges.includes("binance")) {
    await reportCollectionHealth(
      previousBinance?.fetchedAt ?? null,
      exchangeDepths.some((d) => d.exchange === "binance")
    ).catch((err) => console.warn("Collection health check failed:", err));
  }

  // Step 2.5: Aperturas de bancos — best-effort, no bloquea el cron.
  // hdavzla.com bloquea las IPs de datacenter de Vercel (403), asi que se
  // intenta primero (por si algun dia deja de bloquear) y si falla se cae
  // al canal de Telegram @vemioficial (texto libre, heuristico, menos
  // preciso pero accesible desde Vercel).
  try {
    let todayAperturas: Awaited<ReturnType<typeof fetchTodayAperturas>> = [];
    let sourceUsed = "hdavzla";
    try {
      todayAperturas = await fetchTodayAperturas();
    } catch (hdavzlaErr) {
      console.warn("hdavzla aperturas fetch failed, falling back to vemi:", hdavzlaErr);
      sourceUsed = "vemi";
      todayAperturas = await fetchTodayVemiAperturas();
    }

    for (const entry of todayAperturas) {
      await prisma.bankOpening.upsert({
        where: {
          date_bank_mechanism_time: {
            date: entry.date,
            bank: entry.bank,
            mechanism: entry.mechanism,
            time: entry.time,
          },
        },
        create: {
          date: entry.date,
          bank: entry.bank,
          mechanism: entry.mechanism,
          time: entry.time,
          duration: entry.duration,
        },
        update: { duration: entry.duration },
      });
    }
    results.push({
      source: "aperturas",
      status: "ok",
      detail: `${todayAperturas.length} entradas (${sourceUsed})`,
    });
  } catch (err) {
    console.warn("Failed to fetch/save aperturas:", err);
    results.push({
      source: "aperturas",
      status: "error",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // Step 2.6: Tasa de intervencion real (hdavzla.com) — best-effort.
  try {
    const intervencionRate = await fetchIntervencionRate();
    if (intervencionRate) {
      await prisma.rate.create({
        data: { source: "intervencion", price: intervencionRate },
      });
      results.push({ source: "intervencion", status: "ok", detail: String(intervencionRate) });
    } else {
      results.push({ source: "intervencion", status: "error", detail: "sin dato INTERVENCION en la respuesta" });
    }
  } catch (err) {
    console.warn("Failed to fetch intervencion rate:", err);
    results.push({
      source: "intervencion",
      status: "error",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  // Step 3: Send per-user notifications
  if (paraleloPrice > 0) {
    try {
      const usersWithTelegram = await prisma.userSettings.findMany({
        where: {
          telegramChatId: { not: null },
          notifications: true,
        },
      });

      const market = await loadMarketContext().catch((err) => {
        console.warn("Market stats failed:", err);
        return null;
      });

      const binanceDepth = exchangeDepths.find((d) => d.exchange === "binance");

      // El patron por hora se calcula una vez por banco, y solo para los
      // bancos de quienes pidieron esos avisos.
      const timingNow = new Date();
      const configuredBanks = getP2PBanks();
      const timingByBank = new Map<
        string,
        Promise<{ window: TimingWindow | null; plan: DayPlan | null } | null>
      >();
      const timingFor = (bank: string | null) => {
        const key = bank && configuredBanks.includes(bank) ? bank : "";
        let entry = timingByBank.get(key);
        if (!entry) {
          entry = loadTimingData(timingNow, key || null)
            .then((data) => ({
              window: buildTimingWindow(data, binanceDepth, timingNow),
              plan: buildDayPlan(data, timingNow),
            }))
            .catch((err) => {
              console.warn("Timing data failed:", err);
              return null;
            });
          timingByBank.set(key, entry);
        }
        return entry;
      };

      for (const userSettings of usersWithTelegram) {
        const chatId = userSettings.telegramChatId!;
        const timing = userSettings.timingAlerts
          ? await timingFor(userSettings.bank)
          : null;
        const timingWindow = timing?.window ?? null;
        const dayPlan = timing?.plan ?? null;

        try {
          if (
            timingWindow &&
            userSettings.timingAlerts &&
            userSettings.lastTimingAlertKey !== timingWindow.key
          ) {
            await sendTelegram(chatId, timingWindow.message);
            await prisma.userSettings.update({
              where: { userId: userSettings.userId },
              data: { lastTimingAlertKey: timingWindow.key },
            });
          }
        } catch {
          console.warn(
            `Timing alert failed for user ${userSettings.userId}`
          );
        }

        try {
          if (
            dayPlan &&
            userSettings.timingAlerts &&
            userSettings.lastPlanDay !== dayPlan.day
          ) {
            await sendTelegram(chatId, dayPlan.message);
            await prisma.userSettings.update({
              where: { userId: userSettings.userId },
              data: { lastPlanDay: dayPlan.day },
            });
          }
        } catch {
          console.warn(`Day plan failed for user ${userSettings.userId}`);
        }

        try {
          if (binanceDepth) {
            await evaluateTradesForUser(
              userSettings.userId,
              binanceDepth,
              chatId
            );
          }
        } catch {
          console.warn(
            `Trade evaluation failed for user ${userSettings.userId}`
          );
        }

        try {
          await evaluatePriceAlertsForUser(
            userSettings.userId,
            paraleloPrice,
            chatId
          );
        } catch {
          console.warn(
            `Price alert evaluation failed for user ${userSettings.userId}`
          );
        }

        try {
          if (market) await evaluateSignalForUser(userSettings, chatId, market);
        } catch {
          console.warn(
            `Signal evaluation failed for user ${userSettings.userId}`
          );
        }

        try {
          if (market) {
            await sendDailySummaryToUser(
              userSettings,
              chatId,
              exchangeDepths,
              market
            );
          }
        } catch {
          console.warn(
            `Daily summary failed for user ${userSettings.userId}`
          );
        }
      }
    } catch {
      console.warn("Per-user notification processing failed");
    }
  }

  return NextResponse.json({
    ok: results.every((r) => r.status === "ok"),
    results,
    exchanges: exchangeDepths.map((d) => ({
      exchange: d.exchange,
      buyPrice: d.buyPrice,
      sellPrice: d.sellPrice,
      buyVolume: d.buyVolume,
      sellVolume: d.sellVolume,
    })),
    timestamp: new Date().toISOString(),
  });
}
