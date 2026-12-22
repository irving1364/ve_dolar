/**
 * Compara cada operación cerrada con lo que habría dado, ese mismo día, la
 * regla fija de la app (comprar a su hora y vender a la suya).
 */
import { getVetParts } from "./timing";
import type { TimingPoint } from "./timing";

export interface ClosedTrade {
  id: number;
  type: string;
  bank: string | null;
  amount: number;
  price: number;
  /** Resultado real al cerrar, en %. */
  profitPct: number;
  createdAt: number;
  closedAt: number | null;
}

export interface RuleSpec {
  buyHour: number;
  sellHour: number;
}

export interface TradeComparison {
  id: number;
  type: string;
  bank: string | null;
  /** Día de la operación, AAAA-MM-DD en hora de Venezuela. */
  dayKey: string;
  amount: number;
  resultPct: number;
  /** Lo que habría dado la regla ese día; null si no aplica o no hay datos. */
  rulePct: number | null;
  /** Con qué precios se midió la regla. "reference" no descuenta el diferencial. */
  ruleBasis: "real" | "reference" | null;
  /** Tu resultado menos el de la regla, en puntos de %. */
  diffPct: number | null;
}

export interface PerformanceSummary {
  /** Operaciones cerradas. */
  count: number;
  avgResultPct: number | null;
  /** Operaciones que se pudieron comparar con la regla. */
  compared: number;
  /** De las comparadas: promedio tuyo y de la regla, y cuántas veces ganaste tú. */
  avgComparedResultPct: number | null;
  avgRulePct: number | null;
  beatRule: number;
}

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function round(n: number, decimals = 2): number {
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

type HourTable = Map<string, { buy: number[][]; sell: number[][] }>;

function hourTable(points: TimingPoint[]): HourTable {
  const table: HourTable = new Map();
  for (const p of points) {
    if (!(p.buy > 0) || !(p.sell > 0)) continue;
    const { dayKey, hour } = getVetParts(p.ts);
    let day = table.get(dayKey);
    if (!day) {
      day = {
        buy: Array.from({ length: 24 }, () => []),
        sell: Array.from({ length: 24 }, () => []),
      };
      table.set(dayKey, day);
    }
    day.buy[hour].push(p.buy);
    day.sell[hour].push(p.sell);
  }
  return table;
}

function ruleOnDay(table: HourTable, dayKey: string, rule: RuleSpec): number | null {
  const day = table.get(dayKey);
  if (!day) return null;
  const buys = day.buy[rule.buyHour];
  const sells = day.sell[rule.sellHour];
  if (!buys?.length || !sells?.length) return null;
  return (mean(sells) / mean(buys) - 1) * 100;
}

export function compareTrades(
  trades: ClosedTrade[],
  rule: RuleSpec | null,
  real: TimingPoint[],
  reference: TimingPoint[]
): { rows: TradeComparison[]; summary: PerformanceSummary } {
  const realTable = hourTable(real);
  const referenceTable = hourTable(reference);

  const rows: TradeComparison[] = trades.map((t) => {
    const { dayKey, dayType } = getVetParts(t.createdAt);
    let rulePct: number | null = null;
    let ruleBasis: TradeComparison["ruleBasis"] = null;
    // La regla es comprar y luego vender, probada en días hábiles: solo se
    // compara con compras hechas en día hábil.
    if (rule && t.type === "buy" && dayType === "business") {
      const realPct = ruleOnDay(realTable, dayKey, rule);
      if (realPct !== null) {
        rulePct = realPct;
        ruleBasis = "real";
      } else {
        const refPct = ruleOnDay(referenceTable, dayKey, rule);
        if (refPct !== null) {
          rulePct = refPct;
          ruleBasis = "reference";
        }
      }
    }
    return {
      id: t.id,
      type: t.type,
      bank: t.bank,
      dayKey,
      amount: t.amount,
      resultPct: round(t.profitPct),
      rulePct: rulePct === null ? null : round(rulePct),
      ruleBasis,
      diffPct: rulePct === null ? null : round(t.profitPct - rulePct),
    };
  });

  const compared = rows.filter((r) => r.rulePct !== null);
  return {
    rows,
    summary: {
      count: rows.length,
      avgResultPct: rows.length ? round(mean(rows.map((r) => r.resultPct))) : null,
      compared: compared.length,
      avgComparedResultPct: compared.length ? round(mean(compared.map((r) => r.resultPct))) : null,
      avgRulePct: compared.length ? round(mean(compared.map((r) => r.rulePct as number))) : null,
      beatRule: compared.filter((r) => (r.diffPct as number) > 0).length,
    },
  };
}
