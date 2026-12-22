import { prisma } from "./prisma";
import { getReferenceAmountUsdt } from "./exchanges/stats";

const REFERENCE_AMOUNT_KEY = "referenceAmountUsdt";

export const MIN_REFERENCE_AMOUNT_USDT = 50;
export const MAX_REFERENCE_AMOUNT_USDT = 100000;

export function isValidReferenceAmount(n: unknown): n is number {
  return (
    typeof n === "number" &&
    isFinite(n) &&
    n >= MIN_REFERENCE_AMOUNT_USDT &&
    n <= MAX_REFERENCE_AMOUNT_USDT
  );
}

export async function getConfigValue(key: string): Promise<string | null> {
  const row = await prisma.appConfig.findUnique({ where: { key } });
  return row?.value ?? null;
}

export async function setConfigValue(key: string, value: string): Promise<void> {
  await prisma.appConfig.upsert({
    where: { key },
    create: { key, value },
    update: { value },
  });
}

/**
 * Monto (USDT) con el que se calcula el precio ejecutable de Binance. Manda el
 * guardado desde Ajustes; si no hay o falla la base, el de la variable de
 * entorno o el valor por defecto.
 */
export async function loadReferenceAmountUsdt(): Promise<number> {
  try {
    const raw = Number(await getConfigValue(REFERENCE_AMOUNT_KEY));
    if (isValidReferenceAmount(raw)) return raw;
  } catch {
    // sin base de datos se usa el valor de entorno
  }
  return getReferenceAmountUsdt();
}

export async function saveReferenceAmountUsdt(amount: number): Promise<void> {
  await setConfigValue(REFERENCE_AMOUNT_KEY, String(amount));
}
