import { describe, it, expect } from "vitest";
import { analyzeTiming, currentWindow, getVetParts } from "./timing";
import type { TimingPoint } from "./timing";

/** Hora local de Venezuela (UTC-4) -> ms epoch. */
function vet(day: string, hour: number, minute = 0): number {
  return Date.parse(`${day}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00-04:00`);
}

/**
 * Día sintético: precio base, barato a las 13h (-1%), caro a las 19h (+1%),
 * con 2 bolívares de diferencia entre comprar y vender.
 */
function makeDay(day: string, base: number, cheapHour = 13, dearHour = 19): TimingPoint[] {
  const points: TimingPoint[] = [];
  for (let h = 0; h < 24; h++) {
    const factor = h === cheapHour ? 0.99 : h === dearHour ? 1.01 : 1;
    for (const m of [5, 35]) {
      points.push({ ts: vet(day, h, m), buy: base * factor + 1, sell: base * factor - 1 });
    }
  }
  return points;
}

// 2026-12-14 es lunes.
const WEEK = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"];

describe("getVetParts", () => {
  it("usa la hora de Venezuela para el día y la hora", () => {
    // 02:30 UTC del martes sigue siendo lunes 22:30 en Venezuela.
    const p = getVetParts(Date.parse("2026-12-15T02:30:00Z"));
    expect(p).toEqual({ dayKey: "2026-12-14", hour: 22, dayType: "business" });
  });

  it("trata sábados, domingos y feriados como no hábiles", () => {
    expect(getVetParts(vet("2026-12-19", 10)).dayType).toBe("weekend"); // sábado
    expect(getVetParts(vet("2026-12-20", 10)).dayType).toBe("weekend"); // domingo
    expect(getVetParts(vet("2026-12-25", 10)).dayType).toBe("weekend"); // viernes feriado
    expect(getVetParts(vet("2026-12-23", 10)).dayType).toBe("business");
  });
});

describe("analyzeTiming", () => {
  it("encuentra la hora barata para comprar y la cara para vender", () => {
    // El precio base sube cada día: el patrón no debe confundirse con la tendencia.
    const points = WEEK.flatMap((d, i) => makeDay(d, 1000 + i * 20));
    const { business, weekend } = analyzeTiming(points);

    expect(business.days).toBe(5);
    expect(business.reliable).toBe(true);
    expect(business.bestBuyHours[0]).toBe(13);
    expect(business.bestSellHours[0]).toBe(19);
    expect(weekend.days).toBe(0);
    expect(weekend.reliable).toBe(false);

    const h13 = business.hours.find((h) => h.hour === 13)!;
    expect(h13.buyDevPct).toBeLessThan(-0.9);
    expect(h13.buyBelowAvgShare).toBe(100);
    expect(h13.days).toBe(5);
  });

  it("calcula el resultado de comprar y vender el mismo día con el diferencial real", () => {
    const points = WEEK.flatMap((d) => makeDay(d, 1000));
    const rt = analyzeTiming(points).business.roundTrip!;
    expect(rt.buyHour).toBe(13);
    expect(rt.sellHour).toBe(19);
    expect(rt.sameDay).toBe(true);
    // Compra a 991, vende a 1009.
    expect(rt.medianPct).toBeCloseTo((1009 / 991 - 1) * 100, 2);
    expect(rt.positive).toBe(5);
    expect(rt.total).toBe(5);
  });

  it("si la mejor venta es antes que la mejor compra, vende al día siguiente", () => {
    const points = WEEK.flatMap((d) => makeDay(d, 1000, 14, 9));
    const rt = analyzeTiming(points).business.roundTrip!;
    expect(rt.sameDay).toBe(false);
    // El viernes no tiene día siguiente con datos.
    expect(rt.total).toBe(4);
    expect(rt.positive).toBe(4);
  });

  it("separa fines de semana de días hábiles", () => {
    const points = [
      ...WEEK.flatMap((d) => makeDay(d, 1000, 13, 19)),
      ...makeDay("2026-12-19", 1000, 20, 9),
      ...makeDay("2026-12-20", 1000, 20, 9),
    ];
    const { business, weekend } = analyzeTiming(points);
    expect(business.bestBuyHours[0]).toBe(13);
    expect(weekend.days).toBe(2);
    expect(weekend.reliable).toBe(false);
    expect(weekend.bestBuyHours[0]).toBe(20);
    expect(weekend.bestSellHours[0]).toBe(9);
  });

  it("ignora días incompletos y precios inválidos", () => {
    const partial = makeDay("2026-12-21", 1000).filter((p) => getVetParts(p.ts).hour < 6);
    const invalid: TimingPoint[] = [{ ts: vet("2026-12-22", 10), buy: 0, sell: 1000 }];
    const { business } = analyzeTiming([...partial, ...invalid]);
    expect(business.days).toBe(0);
    expect(business.hours).toEqual([]);
    expect(business.roundTrip).toBeNull();
  });
});

describe("currentWindow", () => {
  const analysis = analyzeTiming(WEEK.flatMap((d) => makeDay(d, 1000)));

  it("avisa compra en la hora más barata y venta en la más cara", () => {
    expect(currentWindow(analysis, vet("2026-12-22", 13, 7))?.kind).toBe("buy");
    expect(currentWindow(analysis, vet("2026-12-22", 19, 2))?.kind).toBe("sell");
  });

  it("no avisa en otras horas ni en un tipo de día sin patrón", () => {
    expect(currentWindow(analysis, vet("2026-12-22", 10))).toBeNull();
    expect(currentWindow(analysis, vet("2026-12-26", 13))).toBeNull(); // sábado
  });
});
