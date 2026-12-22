"use client";

import { useEffect, useState } from "react";
import { bankLabel } from "@/lib/exchanges/types";
import type { PerformanceSummary, TradeComparison } from "@/lib/performance";

interface PerformanceResponse {
  rule: { buyHour: number; sellHour: number } | null;
  rows: TradeComparison[];
  summary: PerformanceSummary;
}

function hourLabel(h: number): string {
  return `${h.toString().padStart(2, "0")}:00`;
}

function fmtPct(n: number): string {
  const s = Math.abs(n).toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${s}%`;
}

function tone(n: number | null): string {
  if (n === null || n === 0) return "text-brand-green";
  return n > 0 ? "text-brand-up" : "text-brand-down";
}

function fmtDay(dayKey: string): string {
  const [, m, d] = dayKey.split("-");
  return `${d}/${m}`;
}

/** Operaciones cerradas frente a la regla fija de "Mejor momento". */
export default function TradePerformance({ refreshKey }: { refreshKey: number }) {
  const [data, setData] = useState<PerformanceResponse | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/trades/performance")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: PerformanceResponse) => {
        if (cancelled) return;
        setData(d);
        setError(false);
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (error && !data) {
    return (
      <div className="border border-brand-green/10 p-6 text-center text-sm text-brand-green/50">
        No se pudo calcular la comparación. Intenta de nuevo en unos minutos.
      </div>
    );
  }
  if (!data) return null;

  const { rule, rows, summary } = data;
  if (summary.count === 0) {
    return (
      <div className="border border-brand-green/10 p-6 text-center text-sm text-brand-green/40">
        Cuando cierres operaciones, aquí verás tu resultado frente a lo que habría dado la regla ese mismo día.
      </div>
    );
  }

  const anyReference = rows.some((r) => r.ruleBasis === "reference");

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-x-6 gap-y-3 border-y border-brand-green/10 py-4 sm:grid-cols-4">
        <div>
          <p className={`font-mono text-lg tabular-nums ${tone(summary.avgResultPct)}`}>
            {summary.avgResultPct !== null ? fmtPct(summary.avgResultPct) : "—"}
          </p>
          <p className="text-xs text-brand-green/40">tu promedio en {summary.count} operaciones cerradas</p>
        </div>
        <div>
          <p className={`font-mono text-lg tabular-nums ${tone(summary.avgComparedResultPct)}`}>
            {summary.avgComparedResultPct !== null ? fmtPct(summary.avgComparedResultPct) : "—"}
          </p>
          <p className="text-xs text-brand-green/40">tu promedio en las {summary.compared} comparables</p>
        </div>
        <div>
          <p className={`font-mono text-lg tabular-nums ${tone(summary.avgRulePct)}`}>
            {summary.avgRulePct !== null ? fmtPct(summary.avgRulePct) : "—"}
          </p>
          <p className="text-xs text-brand-green/40">la regla en esos mismos días</p>
        </div>
        <div>
          <p className="font-mono text-lg tabular-nums text-brand-green">
            {summary.compared > 0 ? `${summary.beatRule} de ${summary.compared}` : "—"}
          </p>
          <p className="text-xs text-brand-green/40">veces que superaste a la regla</p>
        </div>
      </div>

      <div className="overflow-x-auto border-y border-brand-green/10">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-brand-green/10">
            <tr>
              <th className="px-4 py-3 font-medium text-brand-green/50">Día</th>
              <th className="px-4 py-3 font-medium text-brand-green/50">Operación</th>
              <th className="px-4 py-3 text-right font-medium text-brand-green/50">Tu resultado</th>
              <th className="px-4 py-3 text-right font-medium text-brand-green/50">La regla</th>
              <th className="px-4 py-3 text-right font-medium text-brand-green/50">Diferencia</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-green/10">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-2.5 font-mono text-xs tabular-nums text-brand-green/60">
                  {fmtDay(r.dayKey)}
                </td>
                <td className="px-4 py-2.5 text-brand-green">
                  {r.type === "buy" ? "Compra" : "Venta"} #{r.id}
                  {r.bank ? <span className="text-brand-green/50"> · {bankLabel(r.bank)}</span> : null}
                </td>
                <td className={`whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums ${tone(r.resultPct)}`}>
                  {fmtPct(r.resultPct)}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums text-brand-green">
                  {r.rulePct !== null ? `${fmtPct(r.rulePct)}${r.ruleBasis === "reference" ? " *" : ""}` : "—"}
                </td>
                <td className={`whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums ${tone(r.diffPct)}`}>
                  {r.diffPct !== null ? fmtPct(r.diffPct).replace("%", " pts") : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="text-xs leading-relaxed text-brand-green/50">
        {rule
          ? `La regla es comprar a las ${hourLabel(rule.buyHour)} y vender a las ${hourLabel(rule.sellHour)} del mismo día, con los precios del banco de cada operación. `
          : "Todavía no hay una regla calculada con la que comparar. "}
        Solo se comparan compras hechas en día hábil y de los últimos 30 días; el resto aparece sin regla.
        {anyReference
          ? " * Regla medida con el precio de referencia, sin descontar el diferencial entre comprar y vender: sale mejor de lo que se habría podido ejecutar."
          : ""}
      </p>
    </div>
  );
}
