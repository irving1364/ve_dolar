import { EXCHANGE_LABELS } from "./exchanges";
import type { ExchangeDepth } from "./exchanges";
import { bankLabel } from "./exchanges/types";

export function getHourLabel(h: number): string {
  return `${h.toString().padStart(2, "0")}:00`;
}

export function fmtNum(n: number, decimals = 2): string {
  return n.toLocaleString("es-VE", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export async function sendTelegram(
  chatId: string,
  message: string
): Promise<void> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return;

  try {
    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: message,
        parse_mode: "HTML",
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    console.warn(`Telegram notification failed for chat ${chatId}`);
  }
}

export function buildBestHoursSection(
  bestHours: {
    sellHours: { hour: number; price: number; buyVol: number }[];
    buyHours: { hour: number; price: number; sellVol: number }[];
  } | null
): string {
  if (
    !bestHours ||
    (bestHours.sellHours.length === 0 && bestHours.buyHours.length === 0)
  ) {
    return "";
  }

  const lines: string[] = [
    "",
    "━━━━━━━━━━━━━━━",
    "⏰ <b>Mejores horas del día</b>",
  ];

  if (bestHours.sellHours.length > 0) {
    lines.push("");
    lines.push("💰 <b>VENDER USDT:</b>");
    bestHours.sellHours.forEach((h, i) => {
      lines.push(
        `  ${i + 1}. ${getHourLabel(h.hour)} → ${fmtNum(h.price)} VES (Vol. compra: ${(h.buyVol / 1000).toFixed(0)}K)`
      );
    });
  }

  if (bestHours.buyHours.length > 0) {
    lines.push("");
    lines.push("🟢 <b>COMPRAR USDT:</b>");
    bestHours.buyHours.forEach((h, i) => {
      lines.push(
        `  ${i + 1}. ${getHourLabel(h.hour)} → ${fmtNum(h.price)} VES (Vol. venta: ${(h.sellVol / 1000).toFixed(0)}K)`
      );
    });
  }

  return lines.join("\n");
}

/**
 * Sección de comparativa entre exchanges para el resumen diario.
 * Devuelve "" si no hay al menos 2 exchanges con datos válidos.
 */
export function buildExchangeComparisonSection(
  depths: ExchangeDepth[]
): string {
  const valid = depths.filter(
    (d) => d.buyPrice > 0 && d.sellPrice > 0
  );
  if (valid.length < 2) return "";

  const cheapestBuy = [...valid].sort((a, b) => a.buyPrice - b.buyPrice)[0];
  const bestSell = [...valid].sort((a, b) => b.sellPrice - a.sellPrice)[0];

  const lines: string[] = [
    "",
    "━━━━━━━━━━━━━━━",
    "💱 <b>Comparativa de Exchanges</b>",
    "",
  ];

  valid.forEach((d) => {
    const buy = fmtNum(d.buyPrice);
    const sell = fmtNum(d.sellPrice);
    lines.push(
      `• <b>${EXCHANGE_LABELS[d.exchange]}</b>: Comprar ${buy} VES | Vender ${sell} VES`
    );
  });

  lines.push(
    "",
    `🟢 <b>Comprar más barato:</b> ${EXCHANGE_LABELS[cheapestBuy.exchange]} (${fmtNum(cheapestBuy.buyPrice)} VES)`,
    `💰 <b>Vender más caro:</b> ${EXCHANGE_LABELS[bestSell.exchange]} (${fmtNum(bestSell.sellPrice)} VES)`
  );

  return lines.join("\n");
}

/**
 * `currentPrice` es el precio al que hoy se cerraría la operación: el de venta
 * si compraste, el de compra si vendiste (del banco de la operación si lo tiene).
 */
export function buildTargetReachedMessage(
  trade: {
    id: number;
    type: string;
    amount: number;
    targetPrice: number | null;
    price?: number;
    bank?: string | null;
  },
  currentPrice: number
): string {
  const sell = trade.type === "sell";
  const lines = [
    `<b>🎯 Objetivo alcanzado</b>`,
    `Trade: ${sell ? "Venta" : "Compra"} #${trade.id}${trade.bank ? ` · ${bankLabel(trade.bank)}` : ""}`,
  ];
  if (trade.price && trade.price > 0) {
    lines.push(`${sell ? "Vendiste" : "Compraste"} a: ${trade.price.toFixed(2)} VES`);
  }
  lines.push(
    `${sell ? "Recomprar" : "Vender"} ahora: <b>${currentPrice.toFixed(2)} VES</b>`,
    `Objetivo: ${trade.targetPrice?.toFixed(2) ?? "—"} VES`,
    `Cantidad: ${trade.amount.toFixed(2)} USDT`
  );
  if (trade.price && trade.price > 0 && currentPrice > 0) {
    const pct = (sell ? trade.price / currentPrice - 1 : currentPrice / trade.price - 1) * 100;
    const ves = (sell ? trade.price - currentPrice : currentPrice - trade.price) * trade.amount;
    lines.push(
      `Resultado si cierras ahora: <b>${pct >= 0 ? "+" : "−"}${fmtNum(Math.abs(pct))}%</b> ` +
        `(${ves >= 0 ? "+" : "−"}${fmtNum(Math.abs(ves), 0)} VES)`
    );
  }
  lines.push("", "Este aviso sale una sola vez. Cierra el trade desde el dashboard.");
  return lines.join("\n");
}

export function buildPriceAlertMessage(
  direction: "above" | "below",
  targetPrice: number,
  currentPrice: number
): string {
  return (
    `<b>🔔 Alerta de precio</b>\n` +
    `El precio ${direction === "above" ? "subió por encima de" : "bajó por debajo de"} <b>${targetPrice.toFixed(2)} VES</b>\n` +
    `Precio actual: <b>${currentPrice.toFixed(2)} VES</b>\n\n` +
    `Esta alerta ya se cumplió y quedó desactivada. Crea una nueva desde el dashboard si quieres seguir monitoreando.`
  );
}

export interface MarketStats {
  currentPrice: number;
  avgPrice: number;
  maxPrice: number;
  minPrice: number;
  pctAboveAvg: number;
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
  sellPrice: number;
  buyPrice: number;
  isLiquid: boolean;
}

export function buildStableStatusMessage(
  stats: MarketStats,
  now: Date,
  bestHoursSection: string
): string {
  const fmt = new Intl.DateTimeFormat("es-VE", {
    timeZone: "America/Caracas",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  return (
    `<b>⚖️ Mercado estable</b>\n\n` +
    `💰 Precio actual: <b>${stats.currentPrice.toFixed(2)} VES</b>\n` +
    `📊 Precio promedio (24h): <b>${stats.avgPrice.toFixed(2)} VES</b>\n` +
    `📈 Diferencia vs promedio: <b>${stats.pctAboveAvg >= 0 ? "+" : ""}${stats.pctAboveAvg.toFixed(2)}%</b>\n\n` +
    `Sin señal clara de compra o venta por ahora. Este es un aviso de estado (máximo uno por hora) para confirmar que el monitoreo sigue activo.\n\n` +
    `⏰ ${fmt.format(now)} VET` +
    bestHoursSection
  );
}

export function buildSellSignalMessage(
  stats: MarketStats,
  level: "strong" | "soft",
  now: Date,
  bestHoursSection: string
): string {
  const fmt = new Intl.DateTimeFormat("es-VE", {
    timeZone: "America/Caracas",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  if (level === "strong") {
    return (
      `<b>🟢 SEÑAL FUERTE — VENDE USDT</b>\n\n` +
      `💰 Precio actual: <b>${stats.currentPrice.toFixed(2)} VES</b>\n` +
      `📊 Precio promedio (24h): <b>${stats.avgPrice.toFixed(2)} VES</b>\n` +
      `📈 Estás <b>${stats.pctAboveAvg.toFixed(2)}%</b> POR ENCIMA del promedio\n` +
      `🔺 Máximo reciente: <b>${stats.maxPrice.toFixed(2)} VES</b>\n` +
      `🔻 Mínimo reciente: <b>${stats.minPrice.toFixed(2)} VES</b>\n` +
      `💵 Mejor compra (tu venta): <b>${stats.buyPrice.toFixed(2)} VES</b>\n` +
      `💶 Mejor venta (tu recompra): <b>${stats.sellPrice.toFixed(2)} VES</b>\n` +
      `📈 Vol. demanda (compradores): <b>${stats.buyVolume.toFixed(0)} USDT</b>\n` +
      `📉 Vol. oferta (vendedores): <b>${stats.sellVolume.toFixed(0)} USDT</b>\n\n` +
      `💡 El precio está alto vs el promedio de las últimas 24h. Hay buena demanda. ` +
      `Considera vender USDT ahora y recomprar cuando baje.\n\n` +
      `🎯 Posible recompra objetivo: <b>${(stats.avgPrice * 0.98).toFixed(2)}</b> - <b>${stats.avgPrice.toFixed(2)} VES</b>\n` +
      `⏰ ${fmt.format(now)} VET` +
      bestHoursSection
    );
  }

  return (
    `<b>✅ SEÑAL — VENDE USDT</b>\n\n` +
    `💰 Precio actual: <b>${stats.currentPrice.toFixed(2)} VES</b>\n` +
    `📊 Precio promedio (24h): <b>${stats.avgPrice.toFixed(2)} VES</b>\n` +
    `📈 Estás <b>${stats.pctAboveAvg.toFixed(2)}%</b> arriba del promedio\n` +
    `💵 Mejor compra: <b>${stats.buyPrice.toFixed(2)} VES</b>\n` +
    `📈 Vol. demanda: <b>${stats.buyVolume.toFixed(0)} USDT</b>\n` +
    `📉 Vol. oferta: <b>${stats.sellVolume.toFixed(0)} USDT</b>\n\n` +
    `💡 El precio está por encima del promedio. Buen momento para vender si necesitas liquidez.\n` +
    `⏰ ${fmt.format(now)} VET` +
    bestHoursSection
  );
}

export function buildBuySignalMessage(
  stats: MarketStats,
  level: "strong" | "soft",
  now: Date,
  bestHoursSection: string
): string {
  const fmt = new Intl.DateTimeFormat("es-VE", {
    timeZone: "America/Caracas",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  if (level === "strong") {
    return (
      `<b>🟣 SEÑAL — COMPRA USDT</b>\n\n` +
      `💰 Precio actual: <b>${stats.currentPrice.toFixed(2)} VES</b>\n` +
      `📊 Precio promedio (24h): <b>${stats.avgPrice.toFixed(2)} VES</b>\n` +
      `📉 Estás <b>${Math.abs(stats.pctAboveAvg).toFixed(2)}%</b> POR DEBAJO del promedio\n` +
      `🔻 Mínimo reciente: <b>${stats.minPrice.toFixed(2)} VES</b>\n` +
      `🔺 Máximo reciente: <b>${stats.maxPrice.toFixed(2)} VES</b>\n` +
      `💶 Mejor venta (tu compra): <b>${stats.sellPrice.toFixed(2)} VES</b>\n` +
      `💵 Mejor compra (tu venta futura): <b>${stats.buyPrice.toFixed(2)} VES</b>\n` +
      `📉 Vol. oferta (vendedores): <b>${stats.sellVolume.toFixed(0)} USDT</b>\n` +
      `📈 Vol. demanda (compradores): <b>${stats.buyVolume.toFixed(0)} USDT</b>\n\n` +
      `💡 El precio está bajo vs el promedio de las últimas 24h. Hay buena oferta. ` +
      `Considera comprar USDT ahora y vender cuando suba.\n\n` +
      `🎯 Posible venta objetivo: <b>${stats.avgPrice.toFixed(2)}</b> - <b>${(stats.avgPrice * 1.02).toFixed(2)} VES</b>\n` +
      `⏰ ${fmt.format(now)} VET` +
      bestHoursSection
    );
  }

  return (
    `<b>✅ SEÑAL — COMPRA USDT</b>\n\n` +
    `💰 Precio actual: <b>${stats.currentPrice.toFixed(2)} VES</b>\n` +
    `📊 Precio promedio (24h): <b>${stats.avgPrice.toFixed(2)} VES</b>\n` +
    `📉 Estás <b>${Math.abs(stats.pctAboveAvg).toFixed(2)}%</b> abajo del promedio\n` +
    `💶 Mejor venta: <b>${stats.sellPrice.toFixed(2)} VES</b>\n` +
    `📉 Vol. oferta: <b>${stats.sellVolume.toFixed(0)} USDT</b>\n` +
    `📈 Vol. demanda: <b>${stats.buyVolume.toFixed(0)} USDT</b>\n\n` +
    `💡 El precio está por debajo del promedio. Buen momento para comprar USDT.\n` +
    `⏰ ${fmt.format(now)} VET` +
    bestHoursSection
  );
}

export interface DailySummaryParams {
  currentPrice: number;
  avg24h: number;
  max24h: number;
  min24h: number;
  pctVsAvg: number;
  buyVolume: number;
  sellVolume: number;
  totalVolume: number;
  buyPrice: number | null;
  sellPrice: number | null;
  bcvPrice: number | null;
  dailySignal: string;
  bestHoursSection: string;
  exchangeSection: string;
  dateLabel: string;
}

export function buildDailySummaryMessage(params: DailySummaryParams): string {
  const lines: string[] = [
    `<b>📊 RESUMEN DIARIO — ${params.dateLabel}</b>`,
    "",
    "━━━━━━━━━━━━━━━",
    "<b>💱 Mercado Actual</b>",
    "",
    `💰 Tasa Paralelo: <b>${fmtNum(params.currentPrice)} VES</b>`,
    params.bcvPrice
      ? `🏛️ BCV: <b>${fmtNum(params.bcvPrice)} VES</b>`
      : null,
    `📊 Prom. 24h: <b>${fmtNum(params.avg24h)} VES</b> (${params.pctVsAvg >= 0 ? "+" : ""}${params.pctVsAvg.toFixed(2)}%)`,
    `🔺 Máx 24h: <b>${fmtNum(params.max24h)} VES</b> | 🔻 Mín: <b>${fmtNum(params.min24h)} VES</b>`,
    "",
    `💵 Mejor compra: <b>${params.buyPrice ? fmtNum(params.buyPrice) + " VES" : "—"}</b>`,
    `💶 Mejor venta: <b>${params.sellPrice ? fmtNum(params.sellPrice) + " VES" : "—"}</b>`,
    `📈 Vol. compra: <b>${fmtNum(params.buyVolume, 0)} USDT</b> | Vol. venta: <b>${fmtNum(params.sellVolume, 0)} USDT</b>`,
    params.totalVolume > 0
      ? `📊 Vol. total: <b>${fmtNum(params.totalVolume, 0)} USDT</b>`
      : null,
    "",
    `🔮 Señal del día: <b>${params.dailySignal}</b>`,
  ].filter(Boolean) as string[];

  if (params.exchangeSection) {
    lines.push("");
    lines.push(params.exchangeSection);
  }

  if (params.bestHoursSection) {
    lines.push("");
    lines.push(params.bestHoursSection);
  }

  return lines.join("\n");
}

export interface TimingWindowParams {
  kind: "buy" | "sell";
  hour: number;
  /** % típico de esta hora frente al promedio del día. */
  devPct: number;
  /** % de los días en que la hora cumplió el patrón. */
  sharePct: number;
  days: number;
  businessDay: boolean;
  /** false: patrón preliminar con el precio de referencia. */
  isReal: boolean;
  buyPrice: number;
  sellPrice: number;
  /** Lectura combinada del momento, si se pudo calcular. */
  verdict?: "buy" | "sell" | "wait" | null;
  /** Banco con el que se calcularon el patrón y los precios. */
  bankLabel?: string | null;
}

const VERDICT_TEXT = { buy: "comprar", sell: "vender", wait: "esperar" } as const;

export function buildTimingWindowMessage(p: TimingWindowParams): string {
  const buy = p.kind === "buy";
  const dev = `${p.devPct > 0 ? "+" : "−"}${fmtNum(Math.abs(p.devPct))}%`;
  const dayLabel = p.businessDay ? "días hábiles" : "fines de semana y feriados";
  return (
    `<b>${buy ? "🟢 Ventana de compra" : "🔴 Ventana de venta"} · ${getHourLabel(p.hour)}</b>\n` +
    `En ${dayLabel} esta suele ser la mejor hora para ${buy ? "comprar" : "vender"} USDT en Binance: ` +
    `<b>${dev}</b> frente al promedio del día, ${buy ? "más barato" : "más caro"} que el promedio ` +
    `${p.sharePct}% de los días (${p.days} días analizados).\n\n` +
    (p.bankLabel ? `Por ${p.bankLabel}:\n` : "") +
    `Comprar ahora: <b>${fmtNum(p.buyPrice)} VES</b>\n` +
    `Vender ahora: <b>${fmtNum(p.sellPrice)} VES</b>` +
    (p.verdict
      ? `\nLectura de volumen y otros exchanges: <b>${VERDICT_TEXT[p.verdict]}</b>`
      : "") +
    (p.isReal
      ? ""
      : `\n\n<i>Patrón preliminar con el precio de referencia; todavía se están acumulando precios reales de Binance.</i>`)
  );
}

export interface DayPlanParams {
  /** Fecha ya formateada, p. ej. "martes 23 de diciembre". */
  dateLabel: string;
  businessDay: boolean;
  /** Banco con el que se calculó el patrón; null si es el mejor de cada lado. */
  bankLabel: string | null;
  /** false: patrón preliminar con el precio de referencia. */
  isReal: boolean;
  days: number;
  bestBuy: { hour: number; devPct: number }[];
  bestSell: { hour: number; devPct: number }[];
  roundTrip: {
    buyHour: number;
    sellHour: number;
    sameDay: boolean;
    medianPct: number;
    positive: number;
    total: number;
    worstPct: number;
  } | null;
  currentHour: number;
  /** % típico del precio de compra a esta hora frente al promedio del día. */
  currentDevPct: number | null;
  banks: { label: string; buyPrice: number; sellPrice: number }[];
  verdict?: "buy" | "sell" | "wait" | null;
}

function signedPct(n: number): string {
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${fmtNum(Math.abs(n))}%`;
}

/** Plan del día: qué horas suelen convenir hoy y cómo está el precio ahora. */
export function buildDayPlanMessage(p: DayPlanParams): string {
  const hours = (xs: { hour: number; devPct: number }[]) =>
    xs.map((x) => `${getHourLabel(x.hour)} (${signedPct(x.devPct)})`).join(", ");

  const lines = [
    `<b>🗓 Plan de hoy · ${p.dateLabel}</b>`,
    `${p.businessDay ? "Día hábil" : "Fin de semana o feriado"}${p.bankLabel ? ` · ${p.bankLabel}` : ""}`,
    "",
  ];

  if (p.bestBuy.length === 0 || p.bestSell.length === 0) {
    lines.push("Todavía no hay días suficientes de este tipo para sugerir horas.");
  } else {
    lines.push(
      `🟢 <b>Comprar</b>: suele salir más barato a las ${hours(p.bestBuy)}`,
      `🔴 <b>Vender</b>: suele pagar más a las ${hours(p.bestSell)}`
    );
    if (p.roundTrip) {
      const rt = p.roundTrip;
      lines.push(
        `Comprar a las ${getHourLabel(rt.buyHour)} y vender a las ${getHourLabel(rt.sellHour)}` +
          `${rt.sameDay ? "" : " del día siguiente"} dio <b>${signedPct(rt.medianPct)}</b> típico: ` +
          `ganó ${rt.positive} de ${rt.total} días, peor día ${signedPct(rt.worstPct)}.`
      );
    }
    if (p.currentDevPct !== null) {
      lines.push(
        `A esta hora (${getHourLabel(p.currentHour)}) comprar suele estar ${signedPct(p.currentDevPct)} frente al promedio del día.`
      );
    }
  }

  if (p.banks.length > 0) {
    lines.push("", "<b>Ahora en Binance</b>");
    for (const b of p.banks) {
      lines.push(`• ${b.label}: comprar ${fmtNum(b.buyPrice)} · vender ${fmtNum(b.sellPrice)}`);
    }
  }
  if (p.verdict) {
    lines.push(`Lectura de volumen y otros exchanges: <b>${VERDICT_TEXT[p.verdict]}</b>`);
  }

  lines.push(
    "",
    p.isReal
      ? `<i>Patrón con precios reales de Binance (${p.days} días).</i>`
      : `<i>Patrón preliminar con el precio de referencia (${p.days} días): no descuenta el diferencial entre comprar y vender.</i>`
  );
  return lines.join("\n");
}

function fmtGap(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Aviso al administrador sobre huecos en la recolección de precios. */
export function buildCollectionAlertMessage(
  kind: "down" | "recovered",
  gapMinutes: number
): string {
  if (kind === "down") {
    return (
      `<b>⚠️ Sin datos de Binance</b>\n` +
      `Hace <b>${fmtGap(gapMinutes)}</b> que no se guarda un precio de Binance. ` +
      `El patrón por hora y los avisos quedan con un hueco mientras dure.\n\n` +
      `Avisaré cuando vuelva. Si sigue caído, este mensaje se repite cada 6 h.`
    );
  }
  return (
    `<b>✅ Recolección restablecida</b>\n` +
    `Volvieron a guardarse precios de Binance. El hueco fue de <b>${fmtGap(gapMinutes)}</b>.`
  );
}
