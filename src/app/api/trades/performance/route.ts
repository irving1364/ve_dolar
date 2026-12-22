import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { loadTimingSeries } from "@/lib/timing-data";
import { compareTrades } from "@/lib/performance";
import type { ClosedTrade, TradeComparison } from "@/lib/performance";

export const dynamic = "force-dynamic";

/** Operaciones cerradas más recientes que entran en la comparación. */
const MAX_TRADES = 100;

/**
 * Operaciones cerradas del usuario frente a lo que habría dado, ese mismo
 * día, la regla fija de "Mejor momento" con los precios del mismo banco.
 */
export async function GET(): Promise<NextResponse> {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const trades = await prisma.trade.findMany({
      where: { userId: session.user.id, status: "closed", profitPct: { not: null } },
      orderBy: { createdAt: "desc" },
      take: MAX_TRADES,
    });

    const closed: ClosedTrade[] = trades.map((t) => ({
      id: t.id,
      type: t.type,
      bank: t.bank,
      amount: t.amount,
      price: t.price,
      profitPct: t.profitPct ?? 0,
      createdAt: t.createdAt.getTime(),
      closedAt: t.closedAt ? t.closedAt.getTime() : null,
    }));

    // Cada banco tiene su serie de precios y su regla: se comparan por separado.
    const now = new Date();
    const banks = [...new Set(closed.map((t) => t.bank))];
    const rows: TradeComparison[] = [];
    let rule: { buyHour: number; sellHour: number } | null = null;
    for (const bank of banks) {
      const series = await loadTimingSeries(now, bank);
      const fixed = series.data.strategy.rules.find((r) => r.id === "fixed") ?? null;
      const bankRule = fixed ? { buyHour: fixed.buyHour, sellHour: fixed.sellHour } : null;
      rule = rule ?? bankRule;
      rows.push(
        ...compareTrades(
          closed.filter((t) => t.bank === bank),
          bankRule,
          series.realPoints,
          series.referencePoints
        ).rows
      );
    }
    rows.sort((a, b) => (a.dayKey < b.dayKey ? 1 : a.dayKey > b.dayKey ? -1 : b.id - a.id));

    const compared = rows.filter((r) => r.rulePct !== null);
    const avg = (xs: number[]) =>
      xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 100) / 100 : null;

    return NextResponse.json({
      rule,
      rows,
      summary: {
        count: rows.length,
        avgResultPct: avg(rows.map((r) => r.resultPct)),
        compared: compared.length,
        avgComparedResultPct: avg(compared.map((r) => r.resultPct)),
        avgRulePct: avg(compared.map((r) => r.rulePct as number)),
        beatRule: compared.filter((r) => (r.diffPct as number) > 0).length,
      },
    });
  } catch (err) {
    console.error("Error en /api/trades/performance:", err);
    return NextResponse.json(
      { error: "Error al comparar tus operaciones" },
      { status: 500 }
    );
  }
}
