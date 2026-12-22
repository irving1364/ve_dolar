import { describe, it, expect } from "vitest";
import { analyzeStrategy, verdictFromScore } from "./strategy";
import type { StrategyRow, OtherExchangeRow } from "./strategy";
import { analyzeTiming } from "./timing";

const HOUR = 60 * 60 * 1000;
// Lunes 7 de diciembre de 2026, 00:00 en Venezuela.
const START = Date.parse("2026-12-07T00:00:00-04:00");
const DAYS = 14;
const END = START + DAYS * 24 * HOUR;

/** Precio con un ciclo diario: mínimo a las 13h, máximo a la 01h. */
function priceAt(ts: number): number {
  const hour = ((ts - START) / HOUR) % 24;
  return 1000 + 10 * Math.cos(((hour - 1) / 24) * 2 * Math.PI);
}

function makeRows(extra: (ts: number) => Partial<StrategyRow> = () => ({})): StrategyRow[] {
  const rows: StrategyRow[] = [];
  for (let ts = START; ts < END; ts += HOUR / 2) {
    rows.push({ ts, price: priceAt(ts), demand: 1000, supply: 1000, ...extra(ts) });
  }
  return rows;
}

/** Otro exchange que se adelanta 6 horas al precio. */
function leadingExchange(): OtherExchangeRow[] {
  const out: OtherExchangeRow[] = [];
  for (let ts = START; ts < END; ts += HOUR / 2) out.push({ ts, price: priceAt(ts + 6 * HOUR) });
  return out;
}

function run(rows: StrategyRow[], others: OtherExchangeRow[][], now = END - HOUR / 2, realFrom = END) {
  const reference = analyzeTiming(rows.map((r) => ({ ts: r.ts, buy: r.price, sell: r.price })));
  const real = analyzeTiming(
    rows.filter((r) => r.ts >= realFrom && r.buy && r.sell).map((r) => ({ ts: r.ts, buy: r.buy!, sell: r.sell! }))
  );
  return analyzeStrategy({ rows, others, realFrom, timing: { real, reference }, now });
}

describe("verdictFromScore", () => {
  it("pide dos votos netos para comprar o vender", () => {
    expect(verdictFromScore(2)).toBe("buy");
    expect(verdictFromScore(1)).toBe("wait");
    expect(verdictFromScore(-1)).toBe("wait");
    expect(verdictFromScore(-2)).toBe("sell");
  });
});

describe("analyzeStrategy", () => {
  it("aprende del histórico que el otro exchange adelanta el precio", () => {
    const s = run(makeRows(), [leadingExchange()]);
    expect(s.basis).toBe("reference");
    expect(s.days).toBe(DAYS);

    const others = s.conditions.find((c) => c.id === "others")!;
    expect(others.active).toBe(true);
    expect(others.horizonH).toBe(6);

    // Cuando la lectura dijo comprar, el precio subió; cuando dijo vender, bajó.
    expect(s.verdictHistory.buy!.avgPct).toBeGreaterThan(0.5);
    expect(s.verdictHistory.buy!.upSharePct).toBe(100);
    expect(s.verdictHistory.sell!.avgPct).toBeLessThan(-0.5);
    expect(s.verdictHistory.sell!.upSharePct).toBe(0);
  });

  it("un indicador que no varía no vota", () => {
    const s = run(makeRows(), [leadingExchange()]);
    const balance = s.conditions.find((c) => c.id === "balance")!;
    const supply = s.conditions.find((c) => c.id === "supply")!;
    expect(balance.active).toBe(false);
    expect(balance.vote).toBe(0);
    expect(supply.active).toBe(false);
    expect(supply.vote).toBe(0);
  });

  it("lee el momento actual: a las 13h (mínimo del día) toca comprar", () => {
    // Viernes 18 a las 13:20.
    const now = Date.parse("2026-12-18T13:20:00-04:00");
    const s = run(makeRows().filter((r) => r.ts <= now), [leadingExchange()], now);
    expect(s.conditions.find((c) => c.id === "hour")!.vote).toBe(1);
    expect(s.conditions.find((c) => c.id === "others")!.vote).toBe(1);
    expect(s.score).toBe(2);
    expect(s.verdict).toBe("buy");
  });

  it("no da lectura si el último dato es viejo", () => {
    const s = run(makeRows(), [leadingExchange()], END + 5 * HOUR);
    expect(s.verdict).toBeNull();
    expect(s.conditions).toEqual([]);
    expect(s.rules.length).toBeGreaterThan(0);
  });

  it("prueba la regla fija con los precios de cada día hábil", () => {
    const s = run(makeRows(), []);
    const fixed = s.rules.find((r) => r.id === "fixed")!;
    expect(fixed.days).toBe(10); // dos semanas de lunes a viernes
    expect(fixed.wins).toBe(10);
    expect(fixed.buyHour).toBe(13);
    expect(fixed.medianPct).toBeGreaterThan(0);
    expect(fixed.worstPct).toBeGreaterThan(0);
  });

  it("con suficientes precios reales usa compra y venta, con su diferencial", () => {
    // Comprar cuesta 2 más y vender paga 2 menos que la referencia.
    const rows = makeRows((ts) => ({ buy: priceAt(ts) + 2, sell: priceAt(ts) - 2 }));
    const real = run(rows, [], END - HOUR / 2, START);
    const reference = run(makeRows(), []);
    expect(real.basis).toBe("real");
    const a = real.rules.find((r) => r.id === "fixed")!;
    const b = reference.rules.find((r) => r.id === "fixed")!;
    expect(a.medianPct).toBeLessThan(b.medianPct);
    expect(b.medianPct - a.medianPct).toBeCloseTo(0.4, 1);
  });
});
