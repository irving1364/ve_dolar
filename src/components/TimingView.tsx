"use client";

import { useEffect, useState } from "react";
import { MIN_RELIABLE_DAYS } from "@/lib/timing";
import type { DayType, DayTypeTiming, HourStat } from "@/lib/timing";
import type { TimingData } from "@/lib/timing-data";

const DAY_TYPE_LABEL: Record<DayType, string> = {
  business: "Días hábiles",
  weekend: "Fines de semana y feriados",
};

function hourLabel(h: number): string {
  return `${h.toString().padStart(2, "0")}:00`;
}

function fmtPrice(n: number): string {
  return n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtPct(n: number, decimals = 2): string {
  const s = Math.abs(n).toLocaleString("es-VE", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${n > 0 ? "+" : n < 0 ? "−" : ""}${s}%`;
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString("es-VE", {
    timeZone: "America/Caracas",
    day: "numeric",
    month: "long",
  });
}

/** Usa el patrón real cuando ya tiene suficientes días; si no, el de referencia. */
function pickBasis(data: TimingData, dayType: DayType): { timing: DayTypeTiming; isReal: boolean } {
  const real = data.real[dayType];
  if (real.reliable) return { timing: real, isReal: true };
  return { timing: data.reference[dayType], isReal: false };
}

function BestHours({
  title,
  hours,
  stats,
  kind,
  currentHour,
}: {
  title: string;
  hours: number[];
  stats: HourStat[];
  kind: "buy" | "sell";
  currentHour: number | null;
}) {
  return (
    <div className="border-t border-brand-green/10 pt-4">
      <p
        className={`mb-2 text-[11px] uppercase tracking-[0.12em] ${
          kind === "buy" ? "text-brand-up" : "text-brand-yellow"
        }`}
      >
        {title}
      </p>
      <div className="divide-y divide-brand-green/10">
        {hours.map((hour, i) => {
          const s = stats.find((x) => x.hour === hour);
          if (!s) return null;
          const dev = kind === "buy" ? s.buyDevPct : s.sellDevPct;
          const share = kind === "buy" ? s.buyBelowAvgShare : s.sellAboveAvgShare;
          return (
            <div key={hour} className="flex items-center justify-between py-2.5">
              <div className="flex items-center gap-2">
                <span className="w-5 font-mono text-xs text-brand-green/40">{i + 1}</span>
                <span className="text-sm font-medium text-brand-green">{hourLabel(hour)}</span>
                {hour === currentHour && <span className="text-xs text-brand-green/50">← ahora</span>}
              </div>
              <div className="text-right">
                <p className="font-mono text-sm font-medium tabular-nums text-brand-green">{fmtPct(dev)}</p>
                <p className="text-xs text-brand-green/40">
                  {kind === "buy" ? "más barato" : "más caro"} que el promedio {share}% de los días
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function HourBars({
  timing,
  isReal,
  currentHour,
}: {
  timing: DayTypeTiming;
  isReal: boolean;
  currentHour: number | null;
}) {
  const maxAbs = Math.max(
    ...timing.hours.map((h) => Math.max(Math.abs(h.buyDevPct), Math.abs(h.sellDevPct))),
    0.05
  );
  const bestBuy = new Set(timing.bestBuyHours);
  const bestSell = new Set(timing.bestSellHours);

  return (
    <div className="overflow-x-auto border-y border-brand-green/10">
      <table className="w-full text-left text-sm">
        <thead className="border-b border-brand-green/10">
          <tr>
            <th className="px-4 py-3 font-medium text-brand-green/50">Hora</th>
            <th className="w-1/2 px-4 py-3 font-medium text-brand-green/50">
              {isReal ? "Precio de compra frente al promedio del día" : "Precio frente al promedio del día"}
            </th>
            <th className="px-4 py-3 text-right font-medium text-brand-green/50">
              {isReal ? "Comprar" : "Precio"}
            </th>
            {isReal && <th className="px-4 py-3 text-right font-medium text-brand-green/50">Vender</th>}
            <th className="px-4 py-3 text-right font-medium text-brand-green/50">Días</th>
            <th className="px-4 py-3 font-medium text-brand-green/50">Conviene</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-brand-green/10">
          {timing.hours.map((h) => {
            const width = (Math.abs(h.buyDevPct) / maxAbs) * 50;
            const cheap = h.buyDevPct < 0;
            return (
              <tr key={h.hour} className={h.hour === currentHour ? "bg-brand-green/5" : undefined}>
                <td className="whitespace-nowrap px-4 py-2 font-mono text-xs tabular-nums text-brand-green">
                  {hourLabel(h.hour)}
                  {h.hour === currentHour && <span className="ml-2 text-brand-green/50">ahora</span>}
                </td>
                <td className="px-4 py-2">
                  <div className="relative h-3" title={fmtPct(h.buyDevPct, 3)}>
                    <div className="absolute inset-y-0 left-1/2 w-px bg-brand-green/20" />
                    <div
                      className={`absolute inset-y-0 ${cheap ? "bg-brand-up" : "bg-brand-down"}`}
                      style={cheap ? { right: "50%", width: `${width}%` } : { left: "50%", width: `${width}%` }}
                    />
                  </div>
                </td>
                <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-brand-green">
                  {fmtPct(h.buyDevPct)}
                </td>
                {isReal && (
                  <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-brand-green">
                    {fmtPct(h.sellDevPct)}
                  </td>
                )}
                <td className="px-4 py-2 text-right font-mono text-xs tabular-nums text-brand-green/50">{h.days}</td>
                <td className="whitespace-nowrap px-4 py-2 text-xs">
                  {bestBuy.has(h.hour) && <span className="text-brand-up">Comprar</span>}
                  {bestBuy.has(h.hour) && bestSell.has(h.hour) && <span className="text-brand-green/40"> · </span>}
                  {bestSell.has(h.hour) && <span className="text-brand-yellow">Vender</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function TimingView() {
  const [data, setData] = useState<TimingData | null>(null);
  const [error, setError] = useState(false);
  const [dayType, setDayType] = useState<DayType | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () =>
      fetch("/api/patterns/timing")
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
        .then((d: TimingData) => {
          if (cancelled) return;
          setData(d);
          setError(false);
        })
        .catch(() => {
          if (!cancelled) setError(true);
        });
    load();
    const id = setInterval(load, 5 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, []);

  if (error && !data) {
    return (
      <div className="border border-brand-green/10 p-8 text-center text-brand-green/50">
        No se pudo calcular el mejor momento. Intenta de nuevo en unos minutos.
      </div>
    );
  }
  if (!data) {
    return <div className="border border-brand-green/10 p-8 text-center text-brand-green/40">Calculando…</div>;
  }

  const now = data.now;
  const selected: DayType = dayType ?? now?.dayType ?? "business";
  const { timing, isReal } = pickBasis(data, selected);
  const realDays = data.real[selected].days;
  const currentHour = now && now.dayType === selected ? now.hour : null;
  const rt = timing.roundTrip;

  return (
    <div className="space-y-6">
      {now && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-brand-green/10 py-4 sm:grid-cols-4">
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-brand-green/50">Comprar ahora</p>
            <p className="font-mono text-lg tabular-nums text-brand-green">{fmtPrice(now.buyPrice)}</p>
            {now.buyVsTodayPct !== null && (
              <p className={`text-xs ${now.buyVsTodayPct <= 0 ? "text-brand-up" : "text-brand-down"}`}>
                {fmtPct(now.buyVsTodayPct)} frente al promedio de hoy
              </p>
            )}
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-brand-green/50">Vender ahora</p>
            <p className="font-mono text-lg tabular-nums text-brand-green">{fmtPrice(now.sellPrice)}</p>
            {now.sellVsTodayPct !== null && (
              <p className={`text-xs ${now.sellVsTodayPct >= 0 ? "text-brand-up" : "text-brand-down"}`}>
                {fmtPct(now.sellVsTodayPct)} frente al promedio de hoy
              </p>
            )}
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-brand-green/50">Diferencial</p>
            <p className="font-mono text-lg tabular-nums text-brand-green">{fmtPct(now.spreadPct).replace("+", "")}</p>
            <p className="text-xs text-brand-green/40">lo que cuesta comprar y vender al instante</p>
          </div>
          <div>
            <p className="text-[11px] uppercase tracking-[0.12em] text-brand-green/50">Hora (VET)</p>
            <p className="font-mono text-lg tabular-nums text-brand-green">{hourLabel(now.hour)}</p>
            <p className="text-xs text-brand-green/40">
              {now.dayType === "business" ? "día hábil" : "fin de semana o feriado"}
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex border border-brand-green/15">
          {(["business", "weekend"] as DayType[]).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setDayType(t)}
              aria-pressed={selected === t}
              className={`px-3 py-1.5 text-xs transition-colors ${
                selected === t
                  ? "bg-brand-green text-brand-cream"
                  : "text-brand-green/60 hover:text-brand-green"
              }`}
            >
              {DAY_TYPE_LABEL[t]}
            </button>
          ))}
        </div>
        <p className="text-xs text-brand-green/50">
          Precios de Binance para una orden de {data.amountUsdt.toLocaleString("es-VE")} USDT
        </p>
      </div>

      <p className="border-l-2 border-brand-green/20 pl-3 text-xs leading-relaxed text-brand-green/60">
        {isReal ? (
          <>
            Patrón calculado con los precios reales de compra y venta de Binance en {timing.days} días.
          </>
        ) : (
          <>
            Patrón preliminar: usa el precio de referencia ({timing.days} días), que casi no se mueve de noche y no
            incluye el diferencial entre comprar y vender. Los precios reales de Binance se guardan desde el{" "}
            {fmtDate(data.realSince)}: van {realDays} de {MIN_RELIABLE_DAYS} días necesarios para este tipo de día.
          </>
        )}
      </p>

      {timing.hours.length === 0 ? (
        <div className="border border-brand-green/10 p-8 text-center text-brand-green/40">
          Todavía no hay días completos de este tipo para calcular el patrón.
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <BestHours
              title="Mejores horas para comprar USDT"
              hours={timing.bestBuyHours}
              stats={timing.hours}
              kind="buy"
              currentHour={currentHour}
            />
            <BestHours
              title="Mejores horas para vender USDT"
              hours={timing.bestSellHours}
              stats={timing.hours}
              kind="sell"
              currentHour={currentHour}
            />
          </div>

          {rt && (
            <div className="border-t border-brand-green/10 pt-4">
              <p className="mb-2 text-[11px] uppercase tracking-[0.12em] text-brand-green/50">
                Comprar a las {hourLabel(rt.buyHour)} y vender a las {hourLabel(rt.sellHour)}
                {rt.sameDay ? " del mismo día" : " del día siguiente"}
              </p>
              <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
                <div>
                  <p className={`font-mono text-lg tabular-nums ${rt.medianPct > 0 ? "text-brand-up" : "text-brand-down"}`}>
                    {fmtPct(rt.medianPct)}
                  </p>
                  <p className="text-xs text-brand-green/40">resultado típico</p>
                </div>
                <div>
                  <p className="font-mono text-lg tabular-nums text-brand-green">
                    {rt.positive} de {rt.total}
                  </p>
                  <p className="text-xs text-brand-green/40">días con ganancia</p>
                </div>
                <div>
                  <p className="font-mono text-lg tabular-nums text-brand-green">{fmtPct(rt.worstPct)}</p>
                  <p className="text-xs text-brand-green/40">peor día</p>
                </div>
                <div>
                  <p className="font-mono text-lg tabular-nums text-brand-green">{fmtPct(rt.bestPct)}</p>
                  <p className="text-xs text-brand-green/40">mejor día</p>
                </div>
              </div>
              {!isReal && (
                <p className="mt-2 text-xs text-brand-green/50">
                  Sin descontar el diferencial entre comprar y vender
                  {now ? ` (ahora ${fmtPct(now.spreadPct).replace("+", "")})` : ""}.
                </p>
              )}
            </div>
          )}

          <HourBars timing={timing} isReal={isReal} currentHour={currentHour} />
        </>
      )}
    </div>
  );
}
