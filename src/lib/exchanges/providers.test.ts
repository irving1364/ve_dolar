import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchBinanceDepth } from "./binance";
import { fetchBybitDepth } from "./bybit";
import { fetchOkxDepth } from "./okx";
import { validateDepth } from "./index";
import { getEnabledExchanges } from "./types";

const okResponse = (data: unknown) =>
  ({ ok: true, json: async () => data }) as Response;

function parseBody(init?: RequestInit): Record<string, unknown> {
  if (!init?.body) return {};
  try {
    return JSON.parse(String(init.body));
  } catch {
    return {};
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.P2P_EXCHANGES;
  delete process.env.P2P_BANKS;
});

describe("fetchBinanceDepth", () => {
  beforeEach(() => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!url.includes("p2p.binance.com")) {
          return okResponse({ success: false, data: [] });
        }
        const body = parseBody(init);
        const page = Number(body.page ?? 1);
        if (page > 1) return okResponse({ success: true, data: [] });
        const tradeType = String(body.tradeType);
        return okResponse({
          success: true,
          data:
            // Binance responde segun la accion del usuario: "BUY" trae
            // anunciantes que VENDEN y "SELL" anunciantes que COMPRAN.
            tradeType === "BUY"
              ? [
                  // Oferta mínima: no admite el monto típico de 3.000 USDT.
                  { adv: { price: "850", surplusAmount: "100" } },
                  { adv: { price: "852", surplusAmount: "5000" } },
                  { adv: { price: "860", surplusAmount: "50" } },
                ]
              : [
                  { adv: { price: "845", surplusAmount: "300" } },
                  // Tiene saldo, pero su mínimo por orden supera el monto típico.
                  {
                    adv: {
                      price: "843",
                      surplusAmount: "4000",
                      minSingleTransAmount: "5000000",
                    },
                  },
                  { adv: { price: "840", surplusAmount: "6000" } },
                  { adv: { price: "846", surplusAmount: "9000", isTradable: false } },
                ],
        });
      }
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  it("consulta ambos lados y normaliza precios/volúmenes", async () => {
    const d = await fetchBinanceDepth();
    expect(d.exchange).toBe("binance");
    // Precio ejecutable para 3.000 USDT, no el mejor anuncio suelto.
    expect(d.buyPrice).toBe(852); // vendedor mas barato que admite el monto
    expect(d.sellPrice).toBe(840); // comprador que mas paga y admite el monto
    expect(d.buyVolume).toBe(10300); // demanda: volumen de los compradores
    expect(d.sellVolume).toBe(5150); // oferta: volumen de los vendedores
    expect(d.avgPrice).toBe(846);
  });

  it("sin bancos configurados usa el mercado completo", async () => {
    process.env.P2P_BANKS = "";
    const d = await fetchBinanceDepth();
    expect(d.buyPrice).toBe(852);
    expect(d.sellPrice).toBe(840);
    expect(d.banks).toBeUndefined();
    const withBank = vi.mocked(fetch).mock.calls.filter((c) => parseBody(c[1]).payTypes);
    expect(withBank.length).toBe(0);
  });

  it("con bancos compra por el más barato y vende por el que más paga", async () => {
    process.env.P2P_BANKS = "BancoDeVenezuela, BNCBancoNacional";
    const byBank: Record<string, { BUY: string; SELL: string }> = {
      BancoDeVenezuela: { BUY: "1082.8", SELL: "1079.55" },
      BNCBancoNacional: { BUY: "1088.4", SELL: "1084" },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = parseBody(init);
        if (Number(body.page ?? 1) > 1) return okResponse({ success: true, data: [] });
        const side = String(body.tradeType) as "BUY" | "SELL";
        const payTypes = body.payTypes as string[] | undefined;
        // Mercado completo: Banesco paga más al vender que cualquiera de mis bancos.
        const price = payTypes ? byBank[payTypes[0]][side] : side === "BUY" ? "1082.8" : "1086.5";
        return okResponse({ success: true, data: [{ adv: { price, surplusAmount: "9000" } }] });
      })
    );

    const d = await fetchBinanceDepth();
    expect(d.buyPrice).toBe(1082.8); // Banco de Venezuela
    expect(d.sellPrice).toBe(1084); // BNC, no los 1086.5 de otro banco
    expect(d.banks).toEqual([
      { bank: "BancoDeVenezuela", buyPrice: 1082.8, sellPrice: 1079.55 },
      { bank: "BNCBancoNacional", buyPrice: 1088.4, sellPrice: 1084 },
    ]);
    // Los volúmenes siguen siendo los del mercado completo.
    expect(d.buyVolume).toBe(9000);
    expect(d.sellVolume).toBe(9000);
  });

  it("envía el body correcto (USDT/VES, merchant, rows 20)", async () => {
    await fetchBinanceDepth();
    const fetchMock = vi.mocked(fetch);
    const call = fetchMock.mock.calls[0];
    const body = parseBody(call[1]);
    expect(body.asset).toBe("USDT");
    expect(body.fiat).toBe("VES");
    expect(body.rows).toBe(20);
    expect(body.publisherType).toBe("merchant");
    expect(["BUY", "SELL"]).toContain(body.tradeType);
  });
});

describe("fetchBybitDepth", () => {
  beforeEach(() => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!url.includes("api2.bybit.com")) {
          return okResponse({});
        }
        const body = parseBody(init);
        const side = String(body.side);
        return okResponse({
          ret_code: 0,
          result: {
            items:
              side === "0"
                ? [
                    { price: "850", lastQuantity: "100" },
                    { price: "860", lastQuantity: "50" },
                  ]
                : [
                    { price: "840", lastQuantity: "200" },
                    { price: "845", lastQuantity: "300" },
                  ],
          },
        });
      }
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  it("normaliza precios y volúmenes de Bybit", async () => {
    const d = await fetchBybitDepth();
    expect(d.exchange).toBe("bybit");
    expect(d.buyPrice).toBe(840);
    expect(d.sellPrice).toBe(860);
    expect(d.buyVolume).toBe(500);
    expect(d.sellVolume).toBe(150);
  });

  it("lanza error si el endpoint no responde", async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 500 }) as Response)
    );
    await expect(fetchBybitDepth()).rejects.toThrow(/HTTP 500/);
  });
});

describe("fetchOkxDepth", () => {
  beforeEach(() => {
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL) => {
        const url = String(input);
        if (!url.includes("www.okx.com")) return okResponse({});
        const side = url.includes("side=sell") ? "sell" : "buy";
        return okResponse({
          code: "0",
          data: {
            sell: [
              { price: "840", availableAmount: "200" },
              { price: "845", availableAmount: "300" },
            ],
            buy: [
              { price: "850", availableAmount: "100" },
              { price: "860", availableAmount: "50" },
            ],
          },
        });
      }
    );
    vi.stubGlobal("fetch", fetchMock);
  });

  it("normaliza el libro C2C de OKX", async () => {
    const d = await fetchOkxDepth();
    expect(d.exchange).toBe("okx");
    expect(d.buyPrice).toBe(840);
    expect(d.sellPrice).toBe(860);
    expect(d.buyVolume).toBe(500);
    expect(d.sellVolume).toBe(150);
  });

  it("solicita quoteCurrency VES y baseCurrency USDT", async () => {
    await fetchOkxDepth();
    const url = String(vi.mocked(fetch).mock.calls[0][0]);
    expect(url).toContain("quoteCurrency=VES");
    expect(url).toContain("baseCurrency=USDT");
  });
});

describe("validateDepth", () => {
  const base = {
    exchange: "binance" as const,
    buyPrice: 850,
    sellPrice: 860,
    buyVolume: 100,
    sellVolume: 200,
    avgPrice: 855,
  };

  it("acepta precios dentro de ±50% de la referencia", () => {
    expect(validateDepth(base, 855)).toBe(true);
    expect(validateDepth({ ...base, buyPrice: 855 * 0.5 }, 855)).toBe(true);
    expect(validateDepth({ ...base, sellPrice: 855 * 1.5 }, 855)).toBe(true);
  });

  it("rechaza precios fuera de rango o no positivos", () => {
    expect(validateDepth({ ...base, buyPrice: 855 * 0.49 }, 855)).toBe(false);
    expect(validateDepth({ ...base, sellPrice: 855 * 1.51 }, 855)).toBe(false);
    expect(validateDepth({ ...base, buyPrice: 0 }, 855)).toBe(false);
    expect(validateDepth({ ...base, sellPrice: NaN }, 855)).toBe(false);
  });

  it("solo valida positividad si no hay referencia", () => {
    expect(validateDepth(base, 0)).toBe(true);
    expect(validateDepth({ ...base, buyPrice: 1 }, 0)).toBe(true);
    expect(validateDepth({ ...base, buyPrice: 0 }, 0)).toBe(false);
  });
});

describe("getEnabledExchanges", () => {
  it("devuelve todos los exchanges si no hay env", () => {
    expect(getEnabledExchanges()).toEqual(["binance", "bybit", "okx"]);
  });

  it("filtra según P2P_EXCHANGES e ignora valores inválidos", () => {
    process.env.P2P_EXCHANGES = "binance, OKX, kucoin";
    expect(getEnabledExchanges()).toEqual(["binance", "okx"]);
  });
});
