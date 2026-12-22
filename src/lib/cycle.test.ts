import { describe, it, expect } from "vitest";
import { analyzeCycle, cycleMarginPct } from "./cycle";

const HOUR = 60 * 60 * 1000;
// Lunes 14 de diciembre de 2026, 00:00 de Venezuela (UTC-4).
const monday = Date.UTC(2026, 11, 14, 4, 0, 0);

function day(start: number, sellAt: (hour: number) => number) {
  return Array.from({ length: 24 }, (_, h) => ({ ts: start + h * HOUR + 60000, sell: sellAt(h) }));
}

describe("cycleMarginPct", () => {
  it("calcula el margen bruto sobre la tasa oficial", () => {
    expect(cycleMarginPct(1100, 1000)).toBe(10);
    expect(cycleMarginPct(0, 1000)).toBeNull();
    expect(cycleMarginPct(1100, 0)).toBeNull();
  });
});

describe("analyzeCycle", () => {
  it("encuentra la hora con más margen en días hábiles", () => {
    const sells = [
      ...day(monday, (h) => (h === 18 ? 1120 : 1100)),
      ...day(monday + 24 * HOUR, (h) => (h === 18 ? 1232 : 1210)),
    ];
    const official = [
      { ts: monday - HOUR, price: 1000 },
      { ts: monday + 24 * HOUR - 1000, price: 1100 },
    ];
    const r = analyzeCycle(sells, official);
    expect(r.days).toBe(2);
    expect(r.bestHours[0]).toBe(18);
    const h18 = r.hours.find((h) => h.hour === 18)!;
    expect(h18.marginPct).toBe(12);
    expect(h18.vsDayPct).toBeGreaterThan(1.8);
    expect(r.avgMarginPct).toBeCloseTo(10.08, 1);
  });

  it("ignora fines de semana y precios sin tasa oficial previa", () => {
    const saturday = monday + 5 * 24 * HOUR;
    expect(analyzeCycle(day(saturday, () => 1100), [{ ts: monday, price: 1000 }]).days).toBe(0);
    expect(analyzeCycle(day(monday, () => 1100), [{ ts: monday + 48 * HOUR, price: 1000 }]).days).toBe(0);
  });

  it("devuelve vacío sin datos", () => {
    expect(analyzeCycle([], [])).toEqual({ days: 0, avgMarginPct: null, hours: [], bestHours: [] });
  });
});
