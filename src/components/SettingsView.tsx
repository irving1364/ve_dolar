"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import {
  DEFAULT_THRESHOLDS,
  THRESHOLD_KEYS,
  THRESHOLD_MAX,
  THRESHOLD_MIN,
} from "@/lib/signals";
import type { SignalThresholds } from "@/lib/signals";

const POLL_INTERVAL_MS = 2500;

type ThresholdForm = Record<keyof SignalThresholds, string>;

const THRESHOLD_FIELDS: {
  key: keyof SignalThresholds;
  label: string;
  sign: "−" | "+";
  hint: string;
}[] = [
  { key: "buyPct", label: "Compra", sign: "−", hint: "por debajo del promedio" },
  { key: "strongBuyPct", label: "Compra fuerte", sign: "−", hint: "por debajo del promedio" },
  { key: "sellPct", label: "Venta", sign: "+", hint: "por encima del promedio" },
  { key: "strongSellPct", label: "Venta fuerte", sign: "+", hint: "por encima del promedio" },
];

function toForm(t: SignalThresholds): ThresholdForm {
  return {
    buyPct: String(t.buyPct),
    strongBuyPct: String(t.strongBuyPct),
    sellPct: String(t.sellPct),
    strongSellPct: String(t.strongSellPct),
  };
}

/** Valida el formulario de umbrales. Devuelve los números o un mensaje de error. */
function parseForm(form: ThresholdForm): { values: SignalThresholds } | { error: string } {
  const values = {} as SignalThresholds;
  for (const key of THRESHOLD_KEYS) {
    const n = Number(form[key].trim().replace(",", "."));
    if (form[key].trim() === "" || !isFinite(n) || n < THRESHOLD_MIN || n > THRESHOLD_MAX) {
      return { error: `Cada porcentaje debe estar entre ${THRESHOLD_MIN} y ${THRESHOLD_MAX}` };
    }
    values[key] = Math.round(n * 100) / 100;
  }
  if (values.strongBuyPct < values.buyPct) {
    return { error: "La compra fuerte debe ser igual o mayor que la compra" };
  }
  if (values.strongSellPct < values.sellPct) {
    return { error: "La venta fuerte debe ser igual o mayor que la venta" };
  }
  return { values };
}

export default function SettingsView({
  onThresholdsSaved,
}: {
  onThresholdsSaved?: () => void;
}) {
  const [thresholds, setThresholds] = useState<ThresholdForm>(toForm(DEFAULT_THRESHOLDS));
  const [savingThresholds, setSavingThresholds] = useState(false);
  const [thresholdMessage, setThresholdMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [telegramChatId, setTelegramChatId] = useState("");
  const [notifications, setNotifications] = useState(true);
  const [timingAlerts, setTimingAlerts] = useState(false);
  const [bank, setBank] = useState("");
  const [bankOptions, setBankOptions] = useState<{ bank: string; label: string }[]>([]);
  const [isAdmin, setIsAdmin] = useState(false);
  const [amount, setAmount] = useState("");
  const [savedAmount, setSavedAmount] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [message, setMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const [linkCode, setLinkCode] = useState<string | null>(null);
  const [linkExpiresAt, setLinkExpiresAt] = useState<number | null>(null);
  const [linkStatus, setLinkStatus] = useState<"idle" | "waiting" | "expired">("idle");
  const [generatingLink, setGeneratingLink] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const linkExpiresAtRef = useRef<number | null>(null);

  useEffect(() => {
    linkExpiresAtRef.current = linkExpiresAt;
  }, [linkExpiresAt]);

  useEffect(() => {
    fetch("/api/settings")
      .then((r) => r.json())
      .then((data) => {
        if (data.settings) {
          setTelegramChatId(data.settings.telegramChatId ?? "");
          setNotifications(data.settings.notifications ?? true);
          setTimingAlerts(data.settings.timingAlerts ?? false);
          setBank(data.settings.bank ?? "");
          setThresholds(
            toForm({
              buyPct: data.settings.buyPct ?? DEFAULT_THRESHOLDS.buyPct,
              strongBuyPct: data.settings.strongBuyPct ?? DEFAULT_THRESHOLDS.strongBuyPct,
              sellPct: data.settings.sellPct ?? DEFAULT_THRESHOLDS.sellPct,
              strongSellPct: data.settings.strongSellPct ?? DEFAULT_THRESHOLDS.strongSellPct,
            })
          );
        }
        setBankOptions(data.bankOptions ?? []);
        setIsAdmin(!!data.isAdmin);
        if (typeof data.referenceAmountUsdt === "number") {
          setAmount(String(data.referenceAmountUsdt));
          setSavedAmount(data.referenceAmountUsdt);
        }
      })
      .catch(() => {});
  }, []);

  const stopPolling = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => stopPolling, [stopPolling]);

  const startLink = async () => {
    setGeneratingLink(true);
    setMessage(null);
    stopPolling();
    try {
      const res = await fetch("/api/settings/telegram-link", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setMessage({ type: "error", text: data.error ?? "No se pudo generar el código" });
        return;
      }
      setLinkCode(data.code);
      setLinkExpiresAt(new Date(data.expiresAt).getTime());
      setLinkStatus("waiting");

      pollRef.current = setInterval(async () => {
        if (Date.now() > (linkExpiresAtRef.current ?? 0)) {
          setLinkStatus("expired");
          stopPolling();
          return;
        }
        try {
          const checkRes = await fetch("/api/settings/telegram-link");
          const checkData = await checkRes.json();
          if (checkData.linked) {
            setTelegramChatId(checkData.telegramChatId);
            setLinkStatus("idle");
            setLinkCode(null);
            stopPolling();
            setMessage({ type: "success", text: "Telegram conectado correctamente" });
          } else if (checkData.expired) {
            setLinkStatus("expired");
            stopPolling();
          }
        } catch {
          // reintenta en el siguiente tick
        }
      }, POLL_INTERVAL_MS);
    } catch {
      setMessage({ type: "error", text: "Error de conexión al generar el código" });
    } finally {
      setGeneratingLink(false);
    }
  };

  const saveSettings = async () => {
    const amountValue = Number(amount.replace(",", "."));
    const amountChanged = isAdmin && amount !== "" && amountValue !== savedAmount;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          telegramChatId: telegramChatId || null,
          notifications,
          timingAlerts,
          bank: bank || null,
          ...(amountChanged ? { referenceAmountUsdt: amountValue } : {}),
        }),
      });
      if (res.ok) {
        if (amountChanged) setSavedAmount(amountValue);
        // La vista "Mejor momento" arranca con el banco guardado aquí.
        if (bank) window.localStorage.setItem("timingBank", bank);
        setMessage({ type: "success", text: "Configuración guardada" });
      } else {
        const data = await res.json();
        setMessage({ type: "error", text: data.error ?? "Error al guardar" });
      }
    } catch {
      setMessage({ type: "error", text: "Error de conexión" });
    } finally {
      setSaving(false);
    }
  };

  const saveThresholds = async () => {
    const parsed = parseForm(thresholds);
    if ("error" in parsed) {
      setThresholdMessage({ type: "error", text: parsed.error });
      return;
    }
    setSavingThresholds(true);
    setThresholdMessage(null);
    try {
      const res = await fetch("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(parsed.values),
      });
      if (res.ok) {
        setThresholds(toForm(parsed.values));
        setThresholdMessage({ type: "success", text: "Porcentajes guardados. Ya aplican a tus señales." });
        onThresholdsSaved?.();
      } else {
        const data = await res.json();
        setThresholdMessage({ type: "error", text: data.error ?? "Error al guardar" });
      }
    } catch {
      setThresholdMessage({ type: "error", text: "Error de conexión" });
    } finally {
      setSavingThresholds(false);
    }
  };

  const isDefault = THRESHOLD_KEYS.every(
    (k) => Number(thresholds[k].replace(",", ".")) === DEFAULT_THRESHOLDS[k]
  );

  const testTelegram = async () => {
    if (!telegramChatId) {
      setMessage({
        type: "error",
        text: "Primero conecta o pega tu Chat ID de Telegram",
      });
      return;
    }
    setTesting(true);
    setMessage(null);
    try {
      const res = await fetch("/api/test-telegram");
      const data = await res.json();
      if (data.ok) {
        setMessage({ type: "success", text: "Mensaje de prueba enviado a Telegram" });
      } else {
        setMessage({ type: "error", text: data.error ?? "Error al enviar prueba" });
      }
    } catch {
      setMessage({ type: "error", text: "Error de conexión" });
    } finally {
      setTesting(false);
    }
  };

  const secondsLeft =
    linkStatus === "waiting" && linkExpiresAt
      ? Math.max(0, Math.round((linkExpiresAt - Date.now()) / 1000))
      : 0;

  return (
    <div className="space-y-6">
      {/* Telegram Section */}
      <div className="rounded-none border border-brand-green/10 p-6">
        <div className="mb-4 flex items-center gap-2">
          <div>
            <h3 className="text-lg font-semibold text-brand-green">Notificaciones Telegram</h3>
            <p className="text-xs text-brand-green/40">Conecta tu cuenta para recibir alertas de trading en tiempo real</p>
          </div>
        </div>

        <div className="space-y-4">
          {telegramChatId && linkStatus === "idle" ? (
            <div className="flex items-center justify-between rounded-none border border-brand-green/20 bg-brand-green/5 p-4">
              <div>
                <p className="text-sm font-medium text-brand-green">Telegram conectado</p>
                <p className="text-xs text-brand-green/40 font-mono">Chat ID: {telegramChatId}</p>
              </div>
              <button
                onClick={startLink}
                disabled={generatingLink}
                className="text-xs font-medium text-brand-green/60 underline hover:text-brand-green"
              >
                Reconectar
              </button>
            </div>
          ) : linkStatus === "waiting" ? (
            <div className="rounded-none border border-brand-green/20 bg-brand-green/5 p-5 text-center">
              <p className="mb-3 text-xs text-brand-green/50">
                Envía este código a{" "}
                <a href="https://t.me/vedolar_alertas_bot" target="_blank" rel="noopener noreferrer" className="font-mono text-brand-green underline">
                  @vedolar_alertas_bot
                </a>{" "}
                en Telegram
              </p>
              <p className="mb-3 font-mono text-3xl font-bold tracking-[0.3em] text-brand-green">{linkCode}</p>
              <p className="text-xs text-brand-green/40">
                Esperando tu mensaje… expira en {secondsLeft}s
              </p>
            </div>
          ) : (
            <div>
              {linkStatus === "expired" && (
                <p className="mb-3 text-xs text-brand-yellow">El código expiró, genera uno nuevo.</p>
              )}
              <button
                onClick={startLink}
                disabled={generatingLink}
                className="w-full rounded-none bg-brand-green px-5 py-3 text-sm font-semibold text-brand-cream transition hover:bg-brand-green/90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {generatingLink ? "Generando código…" : "Conectar con Telegram"}
              </button>
            </div>
          )}

          <button
            onClick={() => setShowManual((v) => !v)}
            className="text-xs text-brand-green/40 underline hover:text-brand-green/60"
          >
            {showManual ? "Ocultar" : "¿Ya conoces tu Chat ID? Ingrésalo manualmente"}
          </button>

          {showManual && (
            <input
              type="text"
              value={telegramChatId}
              onChange={(e) => setTelegramChatId(e.target.value)}
              placeholder="Ej: 123456789"
              className="w-full rounded-none border border-brand-green/10 px-4 py-2.5 text-sm text-brand-green placeholder:text-brand-green/30 focus:border-brand-green focus:outline-none"
            />
          )}

          <div className="flex items-center justify-between rounded-none border border-brand-green/10 p-4">
            <div>
              <p className="text-sm font-medium text-brand-green">Notificaciones activas</p>
              <p className="text-xs text-brand-green/40">Recibir alertas de señales y trades en Telegram</p>
            </div>
            <button
              onClick={() => setNotifications(!notifications)}
              className={`relative h-7 w-12 rounded-full transition ${
                notifications ? "bg-brand-green" : "bg-brand-green/20"
              }`}
            >
              <span
                className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white transition ${
                  notifications ? "translate-x-5" : ""
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between rounded-none border border-brand-green/10 p-4">
            <div>
              <p className="text-sm font-medium text-brand-green">Avisos de mejor momento</p>
              <p className="text-xs text-brand-green/40">
                El plan del día a las 7:00 con las horas que suelen convenir, y un aviso al empezar la mejor hora
                para comprar y otro para vender en Binance
              </p>
            </div>
            <button
              onClick={() => setTimingAlerts(!timingAlerts)}
              aria-pressed={timingAlerts}
              aria-label="Avisos de mejor momento"
              className={`relative h-7 w-12 shrink-0 rounded-full transition ${
                timingAlerts ? "bg-brand-green" : "bg-brand-green/20"
              }`}
            >
              <span
                className={`absolute left-0.5 top-0.5 h-6 w-6 rounded-full bg-white transition ${
                  timingAlerts ? "translate-x-5" : ""
                }`}
              />
            </button>
          </div>

          {bankOptions.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-none border border-brand-green/10 p-4">
              <div>
                <p className="text-sm font-medium text-brand-green">Tu banco en Binance</p>
                <p className="text-xs text-brand-green/40">
                  Los avisos y el plan del día usan los precios de comprar y vender por este banco
                </p>
              </div>
              <select
                value={bank}
                onChange={(e) => setBank(e.target.value)}
                aria-label="Tu banco en Binance"
                className="rounded-none border border-brand-green/10 bg-transparent px-3 py-2 text-sm text-brand-green"
              >
                <option value="">{bankOptions[0].label} (por defecto)</option>
                {bankOptions.map((b) => (
                  <option key={b.bank} value={b.bank}>
                    {b.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-none border border-brand-green/10 p-4">
              <div className="max-w-md">
                <p className="text-sm font-medium text-brand-green">Monto típico por operación (USDT)</p>
                <p className="text-xs text-brand-green/40">
                  Los precios de Binance se calculan para una orden de este tamaño. Vale para toda la app y
                  cambiarlo corta la comparación con los precios guardados antes.
                </p>
              </div>
              <input
                type="number"
                min="50"
                step="50"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-label="Monto típico por operación en USDT"
                className="w-32 rounded-none border border-brand-green/10 bg-transparent px-3 py-2 text-right font-mono text-sm text-brand-green"
              />
            </div>
          )}

          {message && (
            <div
              className={`rounded-none p-3 text-sm ${
                message.type === "success"
                  ? "border border-brand-green/20 bg-brand-green/5 text-brand-green"
                  : "border border-brand-down/30 bg-brand-down/5 text-brand-down"
              }`}
            >
              {message.text}
            </div>
          )}

          <div className="flex items-center gap-3 pt-2">
            <button
              onClick={testTelegram}
              disabled={testing || !telegramChatId}
              className="rounded-none border border-brand-green/10 px-5 py-2.5 text-sm font-medium text-brand-green/60 transition hover:border-brand-green/20 hover:text-brand-green disabled:cursor-not-allowed disabled:opacity-40"
            >
              {testing ? "Enviando..." : "Probar Telegram"}
            </button>
            <button
              onClick={saveSettings}
              disabled={saving}
              className="rounded-none bg-brand-green px-5 py-2.5 text-sm font-medium text-brand-cream transition hover:bg-brand-green/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? "Guardando..." : "Guardar configuración"}
            </button>
          </div>
        </div>
      </div>

      {/* Señales */}
      <div className="rounded-none border border-brand-green/10 p-6">
        <div className="mb-4">
          <h3 className="text-lg font-semibold text-brand-green">Señales de compra y venta</h3>
          <p className="text-xs text-brand-green/40">
            Qué tan lejos del promedio de 24 horas debe estar el precio para avisarte. Un porcentaje más bajo da más avisos; uno más alto, menos y más selectivos.
          </p>
        </div>

        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {THRESHOLD_FIELDS.map((f) => (
              <label key={f.key} className="block rounded-none border border-brand-green/10 p-4">
                <span className="text-sm font-medium text-brand-green">{f.label}</span>
                <span className="mt-2 flex items-center gap-2">
                  <span className="font-mono text-sm text-brand-green/50">{f.sign}</span>
                  <input
                    type="number"
                    inputMode="decimal"
                    min={THRESHOLD_MIN}
                    max={THRESHOLD_MAX}
                    step={0.1}
                    value={thresholds[f.key]}
                    onChange={(e) => {
                      setThresholds((prev) => ({ ...prev, [f.key]: e.target.value }));
                      setThresholdMessage(null);
                    }}
                    className="w-24 rounded-none border border-brand-green/10 bg-transparent px-3 py-2 font-mono text-sm text-brand-green focus:border-brand-green focus:outline-none"
                  />
                  <span className="font-mono text-sm text-brand-green/50">%</span>
                </span>
                <span className="mt-2 block text-xs text-brand-green/40">
                  {f.hint} · recomendado {f.sign}{String(DEFAULT_THRESHOLDS[f.key]).replace(".", ",")}%
                </span>
              </label>
            ))}
          </div>

          {thresholdMessage && (
            <div
              className={`rounded-none p-3 text-sm ${
                thresholdMessage.type === "success"
                  ? "border border-brand-green/20 bg-brand-green/5 text-brand-green"
                  : "border border-brand-down/30 bg-brand-down/5 text-brand-down"
              }`}
            >
              {thresholdMessage.text}
            </div>
          )}

          <div className="flex items-center gap-3 pt-2">
            <button
              onClick={() => {
                setThresholds(toForm(DEFAULT_THRESHOLDS));
                setThresholdMessage(null);
              }}
              disabled={isDefault}
              className="rounded-none border border-brand-green/10 px-5 py-2.5 text-sm font-medium text-brand-green/60 transition hover:border-brand-green/20 hover:text-brand-green disabled:cursor-not-allowed disabled:opacity-40"
            >
              Usar recomendados
            </button>
            <button
              onClick={saveThresholds}
              disabled={savingThresholds}
              className="rounded-none bg-brand-green px-5 py-2.5 text-sm font-medium text-brand-cream transition hover:bg-brand-green/90 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {savingThresholds ? "Guardando..." : "Guardar porcentajes"}
            </button>
          </div>
        </div>
      </div>

      {/* Account Info */}
      <div className="rounded-none border border-brand-green/10 p-6">
        <div className="mb-4 flex items-center gap-2">
          <div>
            <h3 className="text-lg font-semibold text-brand-green">Información de la cuenta</h3>
            <p className="text-xs text-brand-green/40">Tus datos de sesión</p>
          </div>
        </div>
        <p className="text-sm text-brand-green/50">
          Gestiona tu sesión desde el menú de usuario en la esquina superior derecha.
        </p>
      </div>
    </div>
  );
}
