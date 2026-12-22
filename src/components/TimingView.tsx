"use client";

import { useEffect, useState } from "react";
import { MIN_RELIABLE_DAYS } from "@/lib/timing";
import type { DayType, DayTypeTiming, HourStat } from "@/lib/timing";
import { COMBINED_BANKS } from "@/lib/exchanges/types";
import type { CycleData, TimingData } from "@/lib/timing-data";
import type { ConditionReading, RuleResult, Strategy, Verdict } from "@/lib/strategy";

const DAY_TYPE_LABEL: Record<DayType, string> = {
  business: "Días hábiles",
  weekend: "Fines de semana y feriados",
};

const BANK_STORAGE_KEY = "timingBank";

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

const VERDICT_LABEL: Record<Verdict, string> = {
  buy: "Comprar",
  sell: "Vender",
  wait: "Esperar",
};

const VERDICT_HINT: Record<Verdict, string> = {
  buy: "Las condiciones apuntan a que el precio sube en las próximas horas.",
  sell: "Las condiciones apuntan a que el precio baja en las próximas horas.",
  wait: "Las condiciones no coinciden lo suficiente en una dirección.",
};

const CONDITION_LABEL: Record<ConditionReading["id"], string> = {
  hour: "Hora del día",
  balance: "Peso de los compradores en el volumen",
  supply: "Oferta publicada, últimas 3 h",
  others: "Bybit y OKX frente a Binance",
};

function conditionValue(c: ConditionReading): string {
  if (c.value === null) return "sin dato";
  switch (c.id) {
    case "hour":
      return `suele estar ${fmtPct(c.value)} frente al promedio del día`;
    case "balance":
      return `${fmtPct(c.value, 1).replace("%", "")} puntos frente a su media de 24 h`;
    default:
      return fmtPct(c.value);
  }
}

function conditionVote(c: ConditionReading): { text: string; className: string } {
  if (!c.active) return { text: "No vota: sin efecto claro en el histórico", className: "text-brand-green/40" };
  if (c.vote > 0) return { text: "Apunta a subida", className: "text-brand-up" };
  if (c.vote < 0) return { text: "Apunta a bajada", className: "text-brand-down" };
  return { text: "Neutral", className: "text-brand-green/50" };
}

function ruleLabel(r: RuleResult): string {
  const buy = hourLabel(r.buyHour);
  const sell = hourLabel(r.sellHour);
  switch (r.id) {
    case "early":
      return `Comprar temprano (${buy}) y vender a las ${sell}`;
    case "after-drop":
      return `Comprar a las ${buy} solo si el precio cayó desde las 07:00, vender a las ${sell}`;
    case "take-profit":
      return `Comprar a las ${buy} y vender al ganar 0,4 % (o a las ${sell})`;
    case "signal":
      return `Comprar cuando la lectura diga comprar y vender a las ${sell}`;
    default:
      return `Comprar a las ${buy} y vender a las ${sell}`;
  }
}

function ReadingPanel({ strategy }: { strategy: Strategy }) {
  const verdict = strategy.verdict;
  if (!verdict) return null;
  const tone =
    verdict === "buy" ? "text-brand-up" : verdict === "sell" ? "text-brand-down" : "text-brand-green";
  const history = strategy.verdictHistory[verdict];

  return (
    <div className="border border-brand-green/15 p-4 sm:p-5">
      <p className="text-[11px] uppercase tracking-[0.12em] text-brand-green/50">Lectura de ahora</p>
      <p className={`mt-1 font-serif text-3xl ${tone}`}>{VERDICT_LABEL[verdict]}</p>
      <p className="mt-1 text-sm text-brand-green/70">{VERDICT_HINT[verdict]}</p>
      {history && (
        <p className="mt-1 text-xs text-brand-green/50">
          Las {history.n} veces que la lectura dio esto, el precio cambió en promedio {fmtPct(history.avgPct)} en
          las 6 h siguientes y subió el {history.upSharePct}% de las veces.
        </p>
      )}

      <div className="mt-4 divide-y divide-brand-green/10 border-t border-brand-green/10">
        {strategy.conditions.map((c) => {
          const vote = conditionVote(c);
          return (
            <div key={c.id} className="grid grid-cols-1 gap-1 py-2.5 sm:grid-cols-[1fr_auto] sm:gap-6">
              <div>
                <p className="text-sm text-brand-green">{CONDITION_LABEL[c.id]}</p>
                <p className="text-xs text-brand-green/50">{conditionValue(c)}</p>
              </div>
              <div className="sm:text-right">
                <p className={`text-sm ${vote.className}`}>{vote.text}</p>
                {c.active && c.stats && (
                  <p className="text-xs text-brand-green/40">
                    así estuvo {c.stats.n} veces: {fmtPct(c.stats.avgPct)} en {c.horizonH} h, subió {c.stats.upSharePct}%
                  </p>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-3 text-xs leading-relaxed text-brand-green/50">
        Se necesitan dos condiciones netas en la misma dirección para decir comprar o vender. Los aciertos están
        medidos sobre los mismos {strategy.days} días con los que se calibra
        {strategy.basis === "reference" ? ", con el precio de referencia" : ", con precios reales de Binance"}; tómalo
        como orientación, no como garantía.
      </p>
    </div>
  );
}

function RulesTable({ strategy }: { strategy: Strategy }) {
  if (strategy.rules.length === 0) return null;
  return (
    <div>
      <p className="mb-2 text-[11px] uppercase tracking-[0.12em] text-brand-green/50">
        Reglas probadas día por día (días hábiles)
      </p>
      <div className="overflow-x-auto border-y border-brand-green/10">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-brand-green/10">
            <tr>
              <th className="px-4 py-3 font-medium text-brand-green/50">Regla</th>
              <th className="px-4 py-3 text-right font-medium text-brand-green/50">Resultado típico</th>
              <th className="px-4 py-3 text-right font-medium text-brand-green/50">Días con ganancia</th>
              <th className="px-4 py-3 text-right font-medium text-brand-green/50">Peor día</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-brand-green/10">
            {strategy.rules.map((r) => (
              <tr key={r.id}>
                <td className="px-4 py-2.5 text-brand-green">{ruleLabel(r)}</td>
                <td
                  className={`whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums ${
                    r.medianPct > 0 ? "text-brand-up" : "text-brand-down"
                  }`}
                >
                  {fmtPct(r.medianPct)}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums text-brand-green">
                  {r.wins} de {r.days}
                </td>
                <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-xs tabular-nums text-brand-green">
                  {fmtPct(r.worstPct)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-brand-green/50">
        {strategy.basis === "reference"
          ? "Calculado con el precio de referencia, sin descontar el diferencial entre comprar y vender. Se recalcula solo con los precios reales de Binance cuando haya suficientes días."
          : "Calculado con los precios reales de compra y venta de Binance: ya incluye el diferencial."}
      </p>
    </div>
  );
}

function CyclePanel({ cycle, bankLabel }: { cycle: CycleData; bankLabel: string | null }) {
  if (cycle.officialPrice === null) return null;
  const { analysis } = cycle;
  const best = analysis.bestHours
    .map((h) => analysis.hours.find((x) => x.hour === h))
    .filter((h): h is NonNullable<typeof h> => !!h);

  return (
    <div>
      <p className="mb-2 text-[11px] uppercase tracking-[0.12em] text-brand-green/50">
        Ciclo del banco: comprar a tasa oficial y vender en Binance
      </p>
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-brand-green/10 py-4 sm:grid-cols-4">
        <div>
          <p className="font-mono text-lg tabular-nums text-brand-green">{fmtPrice(cycle.officialPrice)}</p>
          <p className="text-xs text-brand-green/40">tasa oficial (BCV)</p>
        </div>
        {cycle.banks.length > 0 ? (
          cycle.banks.map((b) => (
            <div key={b.bank}>
              <p className={`font-mono text-lg tabular-nums ${b.marginPct > 0 ? "text-brand-up" : "text-brand-down"}`}>
                {fmtPct(b.marginPct)}
              </p>
              <p className="text-xs text-brand-green/40">margen ahora vendiendo por {b.label}</p>
            </div>
          ))
        ) : cycle.nowMarginPct !== null ? (
          <div>
            <p className={`font-mono text-lg tabular-nums ${cycle.nowMarginPct > 0 ? "text-brand-up" : "text-brand-down"}`}>
              {fmtPct(cycle.nowMarginPct)}
            </p>
            <p className="text-xs text-brand-green/40">margen ahora</p>
          </div>
        ) : null}
        {analysis.avgMarginPct !== null && (
          <div>
            <p className="font-mono text-lg tabular-nums text-brand-green">{fmtPct(analysis.avgMarginPct)}</p>
            <p className="text-xs text-brand-green/40">margen promedio en {analysis.days} días hábiles</p>
          </div>
        )}
      </div>

      {best.length > 0 && (
        <div className="divide-y divide-brand-green/10 border-b border-brand-green/10">
          {best.map((h, i) => (
            <div key={h.hour} className="flex items-center justify-between py-2.5">
              <div className="flex items-center gap-2">
                <span className="w-5 font-mono text-xs text-brand-green/40">{i + 1}</span>
                <span className="text-sm font-medium text-brand-green">{hourLabel(h.hour)}</span>
              </div>
              <div className="text-right">
                <p className="font-mono text-sm font-medium tabular-nums text-brand-green">{fmtPct(h.marginPct)}</p>
                <p className="text-xs text-brand-green/40">
                  {fmtPct(h.vsDayPct).replace("%", " pts")} frente al promedio de su día · {h.days} días
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="mt-2 text-xs leading-relaxed text-brand-green/50">
        {best.length > 0
          ? "Arriba, las horas en que vender suele dejar más margen sobre la tasa oficial. "
          : "Todavía no hay días hábiles suficientes para decir a qué hora el margen es mayor. "}
        Es un margen bruto: no descuenta comisiones del banco ni lo que cueste llevar los dólares a Binance, y no
        dice a qué hora el banco vende divisas.{" "}
        {cycle.basis === "real"
          ? `Calculado con el precio real de venta${bankLabel ? ` por ${bankLabel}` : ""}.`
          : "Las horas usan el precio de referencia hasta que haya suficientes días con precios reales."}
      </p>
    </div>
  );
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
  // undefined: todavía no se leyó la preferencia guardada. null: banco por defecto.
  const [bank, setBank] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    const saved = window.localStorage.getItem(BANK_STORAGE_KEY);
    if (saved) {
      setBank(saved);
      return;
    }
    // Sin elección en este navegador: el banco guardado en Ajustes, si hay sesión.
    let cancelled = false;
    fetch("/api/settings")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!cancelled) setBank(d?.settings?.bank ?? null);
      })
      .catch(() => {
        if (!cancelled) setBank(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const chooseBank = (value: string) => {
    window.localStorage.setItem(BANK_STORAGE_KEY, value);
    setBank(value);
  };

  useEffect(() => {
    if (bank === undefined) return;
    let cancelled = false;
    const load = () =>
      fetch(`/api/patterns/timing${bank ? `?bank=${encodeURIComponent(bank)}` : ""}`)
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
  }, [bank]);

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
  const bankOptions = data.bankOptions ?? [];
  const selectedBank = data.bank ?? null;
  const selectedBankLabel = bankOptions.find((b) => b.bank === selectedBank)?.label ?? null;
  const bankChoices =
    bankOptions.length > 1
      ? [...bankOptions.map((b) => ({ value: b.bank, label: b.label })), { value: COMBINED_BANKS, label: "Mejor de cada lado" }]
      : [];

  return (
    <div className="space-y-6">
      {bankChoices.length > 0 && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-[11px] uppercase tracking-[0.12em] text-brand-green/50">Operas con</p>
          <div className="flex flex-wrap border border-brand-green/15">
            {bankChoices.map((c) => {
              const active = c.value === (selectedBank ?? COMBINED_BANKS);
              return (
                <button
                  key={c.value}
                  type="button"
                  onClick={() => chooseBank(c.value)}
                  aria-pressed={active}
                  className={`px-3 py-1.5 text-xs transition-colors ${
                    active ? "bg-brand-green text-brand-cream" : "text-brand-green/60 hover:text-brand-green"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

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

      {data.banks && data.banks.length > 0 && (
        <div>
          <p className="mb-2 text-[11px] uppercase tracking-[0.12em] text-brand-green/50">Ahora, por banco</p>
          <div className="overflow-x-auto border-y border-brand-green/10">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-brand-green/10">
                <tr>
                  <th className="px-4 py-2.5 font-medium text-brand-green/50">Banco</th>
                  <th className="px-4 py-2.5 text-right font-medium text-brand-green/50">Comprar</th>
                  <th className="px-4 py-2.5 text-right font-medium text-brand-green/50">Vender</th>
                  <th className="px-4 py-2.5 text-right font-medium text-brand-green/50">Diferencial</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-green/10">
                {data.banks.map((b) => {
                  const bestBuy = b.buyPrice === Math.min(...data.banks.map((x) => x.buyPrice));
                  const bestSell = b.sellPrice === Math.max(...data.banks.map((x) => x.sellPrice));
                  return (
                    <tr key={b.bank}>
                      <td className="px-4 py-2.5 text-brand-green">{b.label}</td>
                      <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${bestBuy ? "text-brand-up" : "text-brand-green"}`}>
                        {fmtPrice(b.buyPrice)}
                      </td>
                      <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${bestSell ? "text-brand-up" : "text-brand-green"}`}>
                        {fmtPrice(b.sellPrice)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-xs tabular-nums text-brand-green/70">
                        {fmtPct(b.spreadPct).replace("+", "")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-brand-green/50">
            En verde, el banco donde sale más barato comprar y el que más paga al vender.{" "}
            {selectedBankLabel
              ? `Los precios de arriba y todo el análisis son comprando y vendiendo por ${selectedBankLabel}.`
              : "Los precios de arriba y todo el análisis toman el mejor banco en cada lado: para repetirlo tendrías que pasar los bolívares de un banco al otro (el pago móvil cuesta 0,30 %)."}
          </p>
        </div>
      )}

      {data.strategy && <ReadingPanel strategy={data.strategy} />}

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
          {selectedBankLabel
            ? ` por ${selectedBankLabel}`
            : data.banks && data.banks.length > 0
              ? ` por ${data.banks.map((b) => b.label).join(" o ")}`
              : ""}
        </p>
      </div>

      <p className="border-l-2 border-brand-green/20 pl-3 text-xs leading-relaxed text-brand-green/60">
        {isReal ? (
          <>
            Patrón calculado con los precios reales de compra y venta de Binance
            {selectedBankLabel ? ` por ${selectedBankLabel}` : ""} en {timing.days} días.
          </>
        ) : (
          <>
            Patrón preliminar: usa el precio de referencia ({timing.days} días), que casi no se mueve de noche y no
            incluye el diferencial entre comprar y vender. Los precios reales de Binance
            {selectedBankLabel ? ` por ${selectedBankLabel}` : ""} se guardan desde el{" "}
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

      {data.strategy && <RulesTable strategy={data.strategy} />}

      {data.cycle && <CyclePanel cycle={data.cycle} bankLabel={selectedBankLabel} />}
    </div>
  );
}
