import { describe, it, expect } from "vitest";
import {
  fmtNum,
  getHourLabel,
  buildBestHoursSection,
  buildExchangeComparisonSection,
  buildTargetReachedMessage,
  buildDayPlanMessage,
  buildSellSignalMessage,
  buildBuySignalMessage,
  buildDailySummaryMessage,
  buildTimingWindowMessage,
} from "./telegram";
import type { ExchangeDepth } from "./exchanges";

const depths: ExchangeDepth[] = [
  {
    exchange: "binance",
    buyPrice: 845,
    sellPrice: 855,
    buyVolume: 1000,
    sellVolume: 2000,
    avgPrice: 850,
  },
  {
    exchange: "bybit",
    buyPrice: 840,
    sellPrice: 850,
    buyVolume: 100,
    sellVolume: 100,
    avgPrice: 845,
  },
  {
    exchange: "okx",
    buyPrice: 860,
    sellPrice: 870,
    buyVolume: 50,
    sellVolume: 50,
    avgPrice: 865,
  },
];

describe("fmtNum / getHourLabel", () => {
  it("formatea números en es-VE", () => {
    expect(fmtNum(845.5)).toBe("845,50");
  });
  it("formatea horas", () => {
    expect(getHourLabel(6)).toBe("06:00");
    expect(getHourLabel(23)).toBe("23:00");
  });
});

describe("buildExchangeComparisonSection", () => {
  it("resalta dónde comprar más barato y vender más caro", () => {
    const section = buildExchangeComparisonSection(depths);
    expect(section).toContain("Comparativa de Exchanges");
    expect(section).toContain("Binance");
    expect(section).toContain("Bybit");
    expect(section).toContain("OKX");
    expect(section).toContain("Comprar más barato:");
    expect(section).toContain("Bybit"); // 840 es el más barato
    expect(section).toContain("Vender más caro:");
    expect(section).toContain("OKX"); // 870 es la mejor venta
  });

  it("devuelve vacío con menos de 2 exchanges válidos", () => {
    expect(buildExchangeComparisonSection([depths[0]])).toBe("");
    expect(
      buildExchangeComparisonSection([
        { ...depths[0], sellPrice: 0 },
        depths[1],
      ])
    ).toBe("");
  });
});

describe("buildBestHoursSection", () => {
  it("devuelve vacío si no hay horas", () => {
    expect(buildBestHoursSection(null)).toBe("");
    expect(buildBestHoursSection({ sellHours: [], buyHours: [] })).toBe("");
  });

  it("listas las mejores horas", () => {
    const section = buildBestHoursSection({
      sellHours: [{ hour: 9, price: 1100, buyVol: 5000 }],
      buyHours: [{ hour: 18, price: 1000, sellVol: 4000 }],
    });
    expect(section).toContain("Mejores horas del día");
    expect(section).toContain("VENDER USDT");
    expect(section).toContain("09:00");
    expect(section).toContain("COMPRAR USDT");
    expect(section).toContain("18:00");
  });
});

describe("mensajes de señal", () => {
  const stats = {
    currentPrice: 850,
    avgPrice: 800,
    maxPrice: 860,
    minPrice: 780,
    pctAboveAvg: 6.25,
    buyVolume: 6000,
    sellVolume: 4000,
    totalVolume: 10000,
    sellPrice: 855,
    buyPrice: 845,
    isLiquid: true,
  };
  const now = new Date("2026-01-01T12:00:00Z");

  it("buildTargetReachedMessage incluye datos del trade", () => {
    const msg = buildTargetReachedMessage(
      { id: 3, type: "sell", amount: 100, targetPrice: 820 },
      800
    );
    expect(msg).toContain("Objetivo alcanzado");
    expect(msg).toContain("Venta #3");
    expect(msg).toContain("100.00");
  });

  it("buildTargetReachedMessage muestra el resultado y el banco de una compra", () => {
    const msg = buildTargetReachedMessage(
      { id: 7, type: "buy", amount: 3000, targetPrice: 1085, price: 1080, bank: "BancoDeVenezuela" },
      1086
    );
    expect(msg).toContain("Compra #7 · Banco de Venezuela");
    expect(msg).toContain("Vender ahora: <b>1086.00 VES</b>");
    expect(msg).toContain("+0,56%");
    expect(msg).toContain("+18.000 VES");
  });

  it("buildDayPlanMessage resume horas, ida y vuelta y precios por banco", () => {
    const msg = buildDayPlanMessage({
      dateLabel: "martes 23 de diciembre",
      businessDay: true,
      bankLabel: "Banco de Venezuela",
      isReal: false,
      days: 21,
      bestBuy: [{ hour: 13, devPct: -0.3 }, { hour: 14, devPct: -0.25 }],
      bestSell: [{ hour: 18, devPct: 0.14 }],
      roundTrip: { buyHour: 13, sellHour: 18, sameDay: true, medianPct: 0.47, positive: 17, total: 21, worstPct: -1.43 },
      currentHour: 7,
      currentDevPct: -0.13,
      banks: [{ label: "BNC", buyPrice: 1088, sellPrice: 1084.5 }],
      verdict: "wait",
    });
    expect(msg).toContain("Plan de hoy · martes 23 de diciembre");
    expect(msg).toContain("Día hábil · Banco de Venezuela");
    expect(msg).toContain("13:00 (−0,30%), 14:00 (−0,25%)");
    expect(msg).toContain("ganó 17 de 21 días, peor día −1,43%");
    expect(msg).toContain("BNC: comprar 1.088,00 · vender 1.084,50");
    expect(msg).toContain("<b>esperar</b>");
    expect(msg).toContain("Patrón preliminar");
  });

  it("buildDayPlanMessage avisa cuando no hay patrón", () => {
    const msg = buildDayPlanMessage({
      dateLabel: "sábado 27 de diciembre",
      businessDay: false,
      bankLabel: null,
      isReal: true,
      days: 0,
      bestBuy: [],
      bestSell: [],
      roundTrip: null,
      currentHour: 7,
      currentDevPct: null,
      banks: [],
    });
    expect(msg).toContain("Fin de semana o feriado");
    expect(msg).toContain("Todavía no hay días suficientes");
  });

  it("buildSellSignalMessage fuerte incluye posible recompra", () => {
    const msg = buildSellSignalMessage(stats, "strong", now, "");
    expect(msg).toContain("SEÑAL FUERTE — VENDE USDT");
    expect(msg).toContain("Posible recompra objetivo");
  });

  it("buildBuySignalMessage suave incluye datos del mercado", () => {
    const msg = buildBuySignalMessage(stats, "soft", now, "");
    expect(msg).toContain("SEÑAL — COMPRA USDT");
    expect(msg).toContain("850");
  });
});

describe("buildDailySummaryMessage", () => {
  const base = {
    currentPrice: 850,
    avg24h: 820,
    max24h: 870,
    min24h: 800,
    pctVsAvg: 3.66,
    buyVolume: 5000,
    sellVolume: 6000,
    totalVolume: 11000,
    buyPrice: 845,
    sellPrice: 855,
    bcvPrice: 40,
    dailySignal: "✅ Vender",
    bestHoursSection: "MEJORES HORAS",
    exchangeSection: "COMPARATIVA",
    dateLabel: "31 JULIO 2026 VET",
  };

  it("arma el resumen completo con comparativa", () => {
    const msg = buildDailySummaryMessage(base);
    expect(msg).toContain("RESUMEN DIARIO");
    expect(msg).toContain("Tasa Paralelo: <b>850,00 VES</b>");
    expect(msg).toContain("BCV: <b>40,00 VES</b>");
    expect(msg).toContain("COMPARATIVA");
    expect(msg).toContain("MEJORES HORAS");
    expect(msg).toContain("Señal del día");
  });

  it("omite la línea BCV si no hay precio", () => {
    const msg = buildDailySummaryMessage({ ...base, bcvPrice: null });
    expect(msg).not.toContain("BCV:");
  });

  it("omite secciones vacías", () => {
    const msg = buildDailySummaryMessage({
      ...base,
      exchangeSection: "",
      bestHoursSection: "",
    });
    expect(msg).not.toContain("COMPARATIVA");
    expect(msg).not.toContain("MEJORES HORAS");
  });
});

describe("buildTimingWindowMessage", () => {
  const base = {
    hour: 13,
    devPct: -0.41,
    sharePct: 73,
    days: 11,
    businessDay: true,
    isReal: true,
    buyPrice: 1082,
    sellPrice: 1080.5,
  };

  it("arma el aviso de compra con la hora, el patrón y los precios actuales", () => {
    const msg = buildTimingWindowMessage({ ...base, kind: "buy" });
    expect(msg).toContain("Ventana de compra · 13:00");
    expect(msg).toContain("−0,41%");
    expect(msg).toContain("73% de los días (11 días analizados)");
    expect(msg).toContain("Comprar ahora: <b>1.082,00 VES</b>");
    expect(msg).not.toContain("preliminar");
  });

  it("marca el aviso de venta como preliminar si aún no hay precios reales", () => {
    const msg = buildTimingWindowMessage({ ...base, kind: "sell", hour: 19, devPct: 0.2, isReal: false });
    expect(msg).toContain("Ventana de venta · 19:00");
    expect(msg).toContain("+0,20%");
    expect(msg).toContain("preliminar");
  });
});

describe("buildTimingWindowMessage con lectura", () => {
  it("incluye la lectura combinada cuando existe", () => {
    const msg = buildTimingWindowMessage({
      kind: "buy",
      hour: 13,
      devPct: -0.3,
      sharePct: 62,
      days: 21,
      businessDay: true,
      isReal: false,
      buyPrice: 1077.7,
      sellPrice: 1076.21,
      verdict: "wait",
    });
    expect(msg).toContain("Lectura de volumen y otros exchanges: <b>esperar</b>");
  });
});
