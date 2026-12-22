import { describe, it, expect } from "vitest";
import {
  summarizeAds,
  weightedAvg,
  midMarketPrice,
  executablePrice,
  isReputable,
} from "./stats";

describe("executablePrice", () => {
  const sellers = [
    { price: 1082.5, amount: 147, minFiat: 100000, maxFiat: 159724 },
    { price: 1083, amount: 2938, minFiat: 2500000, maxFiat: 3177225 },
    { price: 1084, amount: 9000, minFiat: 500000, maxFiat: 9000000 },
    { price: 1085, amount: 20000 },
  ];

  it("al comprar toma el vendedor más barato que admite el monto completo", () => {
    expect(executablePrice(sellers, "sellers", 3000)).toBe(1084);
    expect(executablePrice(sellers, "sellers", 100)).toBe(1082.5);
  });

  it("al vender toma el comprador que más paga y admite el monto", () => {
    const buyers = [
      { price: 1083.5, amount: 1757, minFiat: 1900000, maxFiat: 1901000 },
      { price: 1082.5, amount: 80000, minFiat: 15000000, maxFiat: 36450000 },
      { price: 1080.9, amount: 2884, minFiat: 2000000, maxFiat: 3117618 },
      { price: 1080.81, amount: 71696, minFiat: 1000000, maxFiat: 36450000 },
    ];
    expect(executablePrice(buyers, "buyers", 3000)).toBe(1080.81);
    expect(executablePrice(buyers, "buyers", 20000)).toBe(1082.5);
  });

  it("si ningún anuncio admite el monto, promedia consumiendo los mejores", () => {
    const small = [
      { price: 1000, amount: 100 },
      { price: 1010, amount: 100 },
      { price: 1020, amount: 200 },
    ];
    // 100 a 1000 + 100 a 1010 + 100 a 1020
    expect(executablePrice(small, "sellers", 300)).toBe(1010);
    // No alcanza el libro: promedio de todo lo disponible.
    expect(executablePrice(small.slice(0, 2), "sellers", 300)).toBe(1005);
  });

  it("ignora anuncios basura y devuelve 0 sin datos", () => {
    const withJunk = [{ price: 500, amount: 99999 }, ...sellers];
    expect(executablePrice(withJunk, "sellers", 3000)).toBe(1084);
    expect(executablePrice([], "sellers", 3000)).toBe(0);
    expect(executablePrice(sellers, "sellers", 0)).toBe(0);
  });
});

describe("summarizeAds", () => {
  it("descarta ads basura (fuera de ±12% de la mediana)", () => {
    const entries = [
      { price: 800, amount: 1 },
      { price: 810, amount: 2 },
      { price: 820, amount: 1 },
      { price: 2450, amount: 5 },
      { price: 600, amount: 5 },
    ];

    const sellers = summarizeAds(entries, "sellers");
    expect(sellers.bestPrice).toBe(800);
    expect(sellers.totalVolume).toBe(4);
    expect(sellers.avgPrice).toBe(810);

    const buyers = summarizeAds(entries, "buyers");
    expect(buyers.bestPrice).toBe(820);
    expect(buyers.totalVolume).toBe(4);
  });

  it("devuelve ceros si no hay anuncios válidos", () => {
    const empty = summarizeAds([], "sellers");
    expect(empty).toEqual({ avgPrice: 0, totalVolume: 0, bestPrice: 0 });

    const invalid = summarizeAds(
      [
        { price: 0, amount: 1 },
        { price: NaN, amount: 1 },
        { price: 100, amount: 0 },
      ],
      "buyers"
    );
    expect(invalid).toEqual({ avgPrice: 0, totalVolume: 0, bestPrice: 0 });
  });

  it("mantiene la mediana como centro de la banda", () => {
    const entries = Array.from({ length: 21 }, (_, i) => ({
      price: 800 + i,
      amount: 1,
    }));
    const s = summarizeAds(entries, "sellers");
    expect(s.bestPrice).toBe(800);
    expect(s.totalVolume).toBe(21);
  });

  it("calcula el promedio ponderado por volumen dentro de la banda", () => {
    const entries = [
      { price: 1000, amount: 3 },
      { price: 1100, amount: 1 },
    ];
    const s = summarizeAds(entries, "sellers");
    expect(s.avgPrice).toBe(1025);
    expect(s.totalVolume).toBe(4);
  });
});

describe("weightedAvg", () => {
  it("combina dos lados ponderando por volumen", () => {
    expect(
      weightedAvg(
        { avgPrice: 1000, totalVolume: 300 },
        { avgPrice: 1100, totalVolume: 100 }
      )
    ).toBe(1025);
  });

  it("devuelve 0 si el volumen total es 0", () => {
    expect(
      weightedAvg({ avgPrice: 100, totalVolume: 0 }, { avgPrice: 200, totalVolume: 0 })
    ).toBe(0);
  });
});

describe("midMarketPrice", () => {
  it("promedia mejor compra y mejor venta", () => {
    expect(midMarketPrice(840, 860)).toBe(850);
  });

  it("hace fallback al único precio disponible", () => {
    expect(midMarketPrice(0, 860)).toBe(860);
    expect(midMarketPrice(840, 0)).toBe(840);
    expect(midMarketPrice(0, 0)).toBe(0);
  });
});

describe("executablePrice y reputación del anunciante", () => {
  const sellers = [
    // Mejor precio, pero casi sin órdenes en el mes.
    { price: 1080, amount: 5000, monthOrders: 12, finishRate: 0.99 },
    // Completa pocas de sus órdenes.
    { price: 1081, amount: 5000, monthOrders: 900, finishRate: 0.8 },
    { price: 1083, amount: 5000, monthOrders: 900, finishRate: 0.99 },
    { price: 1084, amount: 5000 },
  ];

  it("salta anunciantes con pocas órdenes o baja tasa de completado", () => {
    expect(executablePrice(sellers, "sellers", 3000)).toBe(1083);
  });

  it("acepta anuncios sin datos de reputación", () => {
    expect(executablePrice([{ price: 1084, amount: 5000 }], "sellers", 3000)).toBe(1084);
  });

  it("isReputable respeta los mínimos por variable de entorno", () => {
    process.env.P2P_MIN_MONTH_ORDERS = "10";
    try {
      expect(isReputable({ price: 1, amount: 1, monthOrders: 12, finishRate: 0.99 })).toBe(true);
    } finally {
      delete process.env.P2P_MIN_MONTH_ORDERS;
    }
    expect(isReputable({ price: 1, amount: 1, monthOrders: 12, finishRate: 0.99 })).toBe(false);
  });
});
