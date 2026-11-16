import { describe, it, expect } from "vitest";
import {
  computeMarketStats,
  evaluateSignal,
  dailySignalLabel,
  resolveThresholds,
  parseThresholdUpdate,
  shouldNotifySignal,
  DEFAULT_THRESHOLDS,
  SIGNAL_REPEAT_MS,
} from "./signals";
import type { MarketStats } from "./telegram";

const history = Array.from({ length: 10 }, (_, i) => ({ price: 1000 + i }));

function makeStats(overrides: Partial<MarketStats> = {}): MarketStats {
  return {
    currentPrice: 1010,
    avgPrice: 1004.5,
    maxPrice: 1009,
    minPrice: 1000,
    pctAboveAvg: 0.55,
    buyVolume: 2_000_000,
    sellVolume: 2_000_000,
    totalVolume: 4_000_000,
    sellPrice: 1012,
    buyPrice: 1000,
    isLiquid: true,
    ...overrides,
  };
}

describe("computeMarketStats", () => {
  it("devuelve null sin histórico suficiente", () => {
    expect(computeMarketStats(null, history)).toBeNull();
    expect(computeMarketStats({ price: 1000 }, [])).toBeNull();
  });

  it("calcula pctAboveAvg, mínimo y máximo", () => {
    const stats = computeMarketStats({ price: 1010 }, history)!;
    expect(stats.pctAboveAvg).toBeCloseTo(0.55);
    expect(stats.avgPrice).toBeCloseTo(1004.5);
    expect(stats.minPrice).toBe(1000);
    expect(stats.maxPrice).toBe(1009);
  });

  it("ignora los precios en 0 del histórico", () => {
    const withZeros = [...history, { price: 0 }, { price: 0 }, { price: 0 }];
    const stats = computeMarketStats({ price: 1010 }, withZeros)!;
    expect(stats.avgPrice).toBeCloseTo(1004.5);
    expect(stats.minPrice).toBe(1000);
  });

  it("devuelve null si el precio actual es 0", () => {
    expect(computeMarketStats({ price: 0 }, history)).toBeNull();
  });

  it("no cuenta los ceros para el mínimo de registros", () => {
    const mostlyZeros = [
      ...history.slice(0, 5),
      ...Array.from({ length: 20 }, () => ({ price: 0 })),
    ];
    expect(computeMarketStats({ price: 1010 }, mostlyZeros)).toBeNull();
  });
});

describe("evaluateSignal (umbrales recomendados)", () => {
  it("usa -0.5 / -1.0 / +1.0 / +1.5 por defecto", () => {
    expect(DEFAULT_THRESHOLDS).toEqual({
      buyPct: 0.5,
      strongBuyPct: 1.0,
      sellPct: 1.0,
      strongSellPct: 1.5,
    });
  });

  it("venta fuerte desde +1.5%", () => {
    const stats = makeStats({ pctAboveAvg: 1.5 });
    expect(evaluateSignal(stats)).toBe("strong_sell");
    expect(dailySignalLabel(stats)).toBe("🟢 Vender USDT");
  });

  it("venta entre +1.0% y +1.5%", () => {
    const stats = makeStats({ pctAboveAvg: 1.2 });
    expect(evaluateSignal(stats)).toBe("sell");
    expect(dailySignalLabel(stats)).toBe("✅ Vender");
  });

  it("compra fuerte desde -1.0%", () => {
    const stats = makeStats({ pctAboveAvg: -1.0 });
    expect(evaluateSignal(stats)).toBe("strong_buy");
    expect(dailySignalLabel(stats)).toBe("🟣 Comprar USDT");
  });

  it("compra entre -0.5% y -1.0%", () => {
    const stats = makeStats({ pctAboveAvg: -0.7 });
    expect(evaluateSignal(stats)).toBe("buy");
    expect(dailySignalLabel(stats)).toBe("✅ Comprar");
  });

  it("sin señal dentro de la banda", () => {
    expect(evaluateSignal(makeStats({ pctAboveAvg: 0.9 }))).toBeNull();
    expect(evaluateSignal(makeStats({ pctAboveAvg: -0.4 }))).toBeNull();
    expect(dailySignalLabel(makeStats({ pctAboveAvg: 0.1 }))).toBe("⏸️ Esperar");
  });
});

describe("evaluateSignal (umbrales del usuario)", () => {
  const custom = { buyPct: 0.2, strongBuyPct: 2, sellPct: 0.3, strongSellPct: 3 };

  it("respeta umbrales más sensibles", () => {
    expect(evaluateSignal(makeStats({ pctAboveAvg: 0.4 }), custom)).toBe("sell");
    expect(evaluateSignal(makeStats({ pctAboveAvg: -0.25 }), custom)).toBe("buy");
  });

  it("respeta umbrales fuertes más exigentes", () => {
    expect(evaluateSignal(makeStats({ pctAboveAvg: 2.5 }), custom)).toBe("sell");
    expect(evaluateSignal(makeStats({ pctAboveAvg: 3 }), custom)).toBe("strong_sell");
    expect(evaluateSignal(makeStats({ pctAboveAvg: -1.5 }), custom)).toBe("buy");
    expect(evaluateSignal(makeStats({ pctAboveAvg: -2 }), custom)).toBe("strong_buy");
  });
});

describe("resolveThresholds", () => {
  it("usa los recomendados si no hay ajustes", () => {
    expect(resolveThresholds(null)).toEqual(DEFAULT_THRESHOLDS);
    expect(resolveThresholds({})).toEqual(DEFAULT_THRESHOLDS);
  });

  it("acepta números y textos con coma", () => {
    expect(
      resolveThresholds({ buyPct: "0,75", strongBuyPct: 2, sellPct: "1.25", strongSellPct: 4 })
    ).toEqual({ buyPct: 0.75, strongBuyPct: 2, sellPct: 1.25, strongSellPct: 4 });
  });

  it("limita el rango y descarta valores inválidos", () => {
    const t = resolveThresholds({ buyPct: -5, strongBuyPct: "abc", sellPct: 999, strongSellPct: NaN });
    expect(t.buyPct).toBe(0.1);
    expect(t.strongBuyPct).toBe(1.0);
    expect(t.sellPct).toBe(20);
    expect(t.strongSellPct).toBe(20);
  });

  it("la señal fuerte nunca queda por debajo de la normal", () => {
    const t = resolveThresholds({ buyPct: 2, strongBuyPct: 1, sellPct: 3, strongSellPct: 0.5 });
    expect(t.strongBuyPct).toBe(2);
    expect(t.strongSellPct).toBe(3);
  });
});

describe("shouldNotifySignal", () => {
  const now = new Date("2026-11-16T12:00:00Z");
  const recent = new Date(now.getTime() - 10 * 60 * 1000);
  const old = new Date(now.getTime() - SIGNAL_REPEAT_MS);

  it("avisa la primera vez", () => {
    expect(shouldNotifySignal("buy", null, null, now)).toBe(true);
  });

  it("no repite la misma señal si es reciente", () => {
    expect(shouldNotifySignal("buy", "buy", recent, now)).toBe(false);
    expect(shouldNotifySignal("strong_sell", "strong_sell", recent, now)).toBe(false);
  });

  it("repite pasado el tiempo de repetición", () => {
    expect(shouldNotifySignal("buy", "buy", old, now)).toBe(true);
  });

  it("avisa al cambiar de dirección", () => {
    expect(shouldNotifySignal("sell", "buy", recent, now)).toBe(true);
    expect(shouldNotifySignal("buy", "strong_sell", recent, now)).toBe(true);
  });

  it("avisa al pasar a fuerte, pero no al bajar a normal", () => {
    expect(shouldNotifySignal("strong_buy", "buy", recent, now)).toBe(true);
    expect(shouldNotifySignal("buy", "strong_buy", recent, now)).toBe(false);
  });
});

describe("parseThresholdUpdate", () => {
  it("guarda solo los campos enviados", () => {
    expect(parseThresholdUpdate({ buyPct: 0.2 }, DEFAULT_THRESHOLDS)).toEqual({
      data: { buyPct: 0.2 },
    });
    expect(parseThresholdUpdate({ notifications: false }, DEFAULT_THRESHOLDS)).toEqual({
      data: {},
    });
  });

  it("acepta texto con coma y redondea a 2 decimales", () => {
    expect(parseThresholdUpdate({ sellPct: "1,256" }, DEFAULT_THRESHOLDS)).toEqual({
      data: { sellPct: 1.26 },
    });
  });

  it("rechaza valores fuera de rango o no numéricos", () => {
    for (const bad of [0, -1, 50, "abc", null, NaN]) {
      expect(parseThresholdUpdate({ buyPct: bad }, DEFAULT_THRESHOLDS)).toHaveProperty("error");
    }
  });

  it("rechaza una señal fuerte más laxa que la normal, contra lo ya guardado", () => {
    // compra 3% con compra fuerte guardada en 1% -> inválido
    expect(parseThresholdUpdate({ buyPct: 3 }, DEFAULT_THRESHOLDS)).toHaveProperty("error");
    expect(parseThresholdUpdate({ strongSellPct: 0.5 }, DEFAULT_THRESHOLDS)).toHaveProperty("error");
    // enviados juntos y coherentes -> válido
    expect(
      parseThresholdUpdate({ buyPct: 3, strongBuyPct: 4 }, DEFAULT_THRESHOLDS)
    ).toEqual({ data: { buyPct: 3, strongBuyPct: 4 } });
  });
});
