import { describe, it, expect } from "vitest";
import { compareTrades } from "./performance";
import type { ClosedTrade } from "./performance";

const HOUR = 60 * 60 * 1000;
// Lunes 14 de diciembre de 2026, 00:00 de Venezuela (UTC-4).
const monday = Date.UTC(2026, 11, 14, 4, 0, 0);
const at = (dayOffset: number, hour: number) => monday + dayOffset * 24 * HOUR + hour * HOUR + 60000;

const rule = { buyHour: 13, sellHour: 18 };

function trade(over: Partial<ClosedTrade>): ClosedTrade {
  return {
    id: 1,
    type: "buy",
    bank: "BancoDeVenezuela",
    amount: 1000,
    price: 1000,
    profitPct: 0.8,
    createdAt: at(0, 9),
    closedAt: at(0, 17),
    ...over,
  };
}

describe("compareTrades", () => {
  const real = [
    { ts: at(0, 13), buy: 1000, sell: 996 },
    { ts: at(0, 18), buy: 1009, sell: 1005 },
  ];
  const reference = [
    { ts: at(1, 13), buy: 1000, sell: 1000 },
    { ts: at(1, 18), buy: 1010, sell: 1010 },
  ];

  it("compara una compra con la regla usando precios reales", () => {
    const { rows, summary } = compareTrades([trade({})], rule, real, reference);
    expect(rows[0]).toMatchObject({ dayKey: "2026-12-14", rulePct: 0.5, ruleBasis: "real", diffPct: 0.3 });
    expect(summary).toMatchObject({ count: 1, compared: 1, beatRule: 1, avgRulePct: 0.5 });
  });

  it("cae al precio de referencia cuando no hay precios reales ese día", () => {
    const { rows } = compareTrades([trade({ createdAt: at(1, 10), profitPct: 0.4 })], rule, real, reference);
    expect(rows[0]).toMatchObject({ rulePct: 1, ruleBasis: "reference", diffPct: -0.6 });
  });

  it("no compara ventas, fines de semana ni días sin datos", () => {
    const { rows, summary } = compareTrades(
      [
        trade({ id: 1, type: "sell" }),
        trade({ id: 2, createdAt: at(5, 10) }),
        trade({ id: 3, createdAt: at(2, 10) }),
      ],
      rule,
      real,
      reference
    );
    expect(rows.map((r) => r.rulePct)).toEqual([null, null, null]);
    expect(summary).toMatchObject({ count: 3, compared: 0, avgRulePct: null, avgResultPct: 0.8 });
  });

  it("sin regla solo resume tus resultados", () => {
    const { summary } = compareTrades([trade({}), trade({ id: 2, profitPct: -0.2 })], null, real, reference);
    expect(summary).toMatchObject({ count: 2, compared: 0, avgResultPct: 0.3 });
  });
});
