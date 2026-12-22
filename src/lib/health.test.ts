import { describe, it, expect } from "vitest";
import { healthEvent } from "./health";

const MIN = 60 * 1000;
const now = Date.UTC(2026, 11, 23, 12, 0, 0);

describe("healthEvent", () => {
  it("no avisa si el último registro es reciente", () => {
    expect(healthEvent({ now, lastRecordAt: now - 5 * MIN, savedNow: false, lastAlertAt: null })).toBeNull();
    expect(healthEvent({ now, lastRecordAt: now - 5 * MIN, savedNow: true, lastAlertAt: null })).toBeNull();
  });

  it("no avisa sin historia previa", () => {
    expect(healthEvent({ now, lastRecordAt: null, savedNow: false, lastAlertAt: null })).toBeNull();
  });

  it("avisa de caída cuando lleva más de 25 min sin guardar", () => {
    expect(healthEvent({ now, lastRecordAt: now - 40 * MIN, savedNow: false, lastAlertAt: null })).toEqual({
      kind: "down",
      gapMinutes: 40,
    });
  });

  it("no repite la caída antes de 6 h y la repite después", () => {
    const base = { now, lastRecordAt: now - 400 * MIN, savedNow: false };
    expect(healthEvent({ ...base, lastAlertAt: now - 60 * MIN })).toBeNull();
    expect(healthEvent({ ...base, lastAlertAt: now - 361 * MIN })?.kind).toBe("down");
  });

  it("avisa de la recuperación con el tamaño del hueco", () => {
    expect(healthEvent({ now, lastRecordAt: now - 95 * MIN, savedNow: true, lastAlertAt: now - 60 * MIN })).toEqual({
      kind: "recovered",
      gapMinutes: 95,
    });
  });
});
