/** Sin registro nuevo de Binance en este tiempo, la recolección se da por caída. */
export const STALE_AFTER_MS = 25 * 60 * 1000;
/** Mientras siga caída, el aviso se repite como mucho cada este tiempo. */
export const REALERT_AFTER_MS = 6 * 60 * 60 * 1000;

export interface HealthEvent {
  kind: "down" | "recovered";
  /** Minutos desde el último registro guardado antes de esta pasada. */
  gapMinutes: number;
}

/**
 * Decide si hay que avisar del estado de la recolección en esta pasada.
 * - "down": esta pasada tampoco guardó y el último registro ya es viejo.
 * - "recovered": esta pasada guardó, pero venía de un hueco largo.
 */
export function healthEvent(input: {
  now: number;
  /** Último registro de Binance anterior a esta pasada (ms), si existe. */
  lastRecordAt: number | null;
  /** true si esta pasada guardó un registro de Binance. */
  savedNow: boolean;
  /** Cuándo se envió el último aviso de caída (ms), si sigue vigente. */
  lastAlertAt: number | null;
}): HealthEvent | null {
  if (input.lastRecordAt === null) return null;
  const gap = input.now - input.lastRecordAt;
  if (gap <= STALE_AFTER_MS) return null;
  const gapMinutes = Math.round(gap / 60000);
  if (input.savedNow) return { kind: "recovered", gapMinutes };
  if (input.lastAlertAt !== null && input.now - input.lastAlertAt < REALERT_AFTER_MS) {
    return null;
  }
  return { kind: "down", gapMinutes };
}
