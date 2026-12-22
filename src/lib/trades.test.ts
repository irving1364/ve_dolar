import { describe, it, expect } from "vitest";
import { computeCloseProfit, exitPrice, targetFromGain, targetReached } from "./trades";

describe("computeCloseProfit", () => {
  it("venta: ganancia = (precioVenta - precioActual) * cantidad", () => {
    const r = computeCloseProfit("sell", 850, 800, 100);
    expect(r).toEqual({ profit: 5000, profitPct: 5.88235294117647 });
  });

  it("compra: ganancia = (precioActual - precioCompra) * cantidad", () => {
    const r = computeCloseProfit("buy", 800, 850, 100);
    expect(r).toEqual({ profit: 5000, profitPct: 6.25 });
  });

  it("venta con pérdida cuando el precio sube", () => {
    const r = computeCloseProfit("sell", 800, 850, 100);
    expect(r!.profit).toBe(-5000);
  });

  it("devuelve null con precios inválidos", () => {
    expect(computeCloseProfit("sell", 0, 850, 100)).toBeNull();
    expect(computeCloseProfit("buy", 800, 0, 100)).toBeNull();
    expect(computeCloseProfit("buy", -1, 850, 100)).toBeNull();
  });
});

describe("exitPrice y targetReached", () => {
  const market = {
    buyPrice: 1084,
    sellPrice: 1085,
    banks: [
      { bank: "BancoDeVenezuela", buyPrice: 1084, sellPrice: 1080 },
      { bank: "BNCBancoNacional", buyPrice: 1088, sellPrice: 1085 },
    ],
  };

  it("una compra se cierra al precio de venta de su banco", () => {
    expect(exitPrice({ type: "buy", bank: "BancoDeVenezuela" }, market)).toBe(1080);
    expect(exitPrice({ type: "buy", bank: "BNCBancoNacional" }, market)).toBe(1085);
  });

  it("una venta se cierra al precio de compra de su banco", () => {
    expect(exitPrice({ type: "sell", bank: "BNCBancoNacional" }, market)).toBe(1088);
  });

  it("sin banco usa el precio general", () => {
    expect(exitPrice({ type: "buy" }, market)).toBe(1085);
    expect(exitPrice({ type: "sell", bank: null }, market)).toBe(1084);
  });

  it("sin dato de ese banco no inventa un precio", () => {
    expect(exitPrice({ type: "buy", bank: "Banesco" }, market)).toBeNull();
  });

  it("compra cumple al llegar al objetivo; venta, al bajar hasta él", () => {
    expect(targetReached("buy", 1090, 1090)).toBe(true);
    expect(targetReached("buy", 1089.9, 1090)).toBe(false);
    expect(targetReached("sell", 1070, 1075)).toBe(true);
    expect(targetReached("sell", 1080, 1075)).toBe(false);
  });

  it("targetFromGain calcula el precio para la ganancia pedida", () => {
    expect(targetFromGain("buy", 1000, 0.5)).toBe(1005);
    expect(targetFromGain("sell", 1000, 0.5)).toBe(995);
  });
});
