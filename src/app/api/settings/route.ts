import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_THRESHOLDS, parseThresholdUpdate } from "@/lib/signals";
import { bankLabel, getP2PBanks } from "@/lib/exchanges/types";
import { isAdminEmail } from "@/lib/admin";
import {
  MAX_REFERENCE_AMOUNT_USDT,
  MIN_REFERENCE_AMOUNT_USDT,
  isValidReferenceAmount,
  loadReferenceAmountUsdt,
  saveReferenceAmountUsdt,
} from "@/lib/app-config";

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    let settings = await prisma.userSettings.findUnique({
      where: { userId: session.user.id },
    });

    if (!settings) {
      settings = await prisma.userSettings.create({
        data: { userId: session.user.id },
      });
    }

    return NextResponse.json({
      settings,
      defaultThresholds: DEFAULT_THRESHOLDS,
      bankOptions: getP2PBanks().map((bank) => ({ bank, label: bankLabel(bank) })),
      referenceAmountUsdt: await loadReferenceAmountUsdt(),
      // Solo el administrador puede cambiar el monto: afecta a toda la app.
      isAdmin: isAdminEmail(session.user.email),
    });
  } catch (err) {
    console.error("Error getting settings:", err);
    return NextResponse.json(
      { error: "Error al obtener configuración" },
      { status: 500 }
    );
  }
}

export async function PUT(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }

    const body = await req.json();
    const { telegramChatId, notifications, timingAlerts, bank, referenceAmountUsdt } = body;

    if (bank !== undefined && bank !== null && !getP2PBanks().includes(bank)) {
      return NextResponse.json({ error: "Banco no disponible" }, { status: 400 });
    }

    if (referenceAmountUsdt !== undefined) {
      if (!isAdminEmail(session.user.email)) {
        return NextResponse.json(
          { error: "Solo el administrador puede cambiar el monto" },
          { status: 403 }
        );
      }
      if (!isValidReferenceAmount(referenceAmountUsdt)) {
        return NextResponse.json(
          {
            error: `El monto debe estar entre ${MIN_REFERENCE_AMOUNT_USDT} y ${MAX_REFERENCE_AMOUNT_USDT} USDT`,
          },
          { status: 400 }
        );
      }
    }

    if (timingAlerts !== undefined && typeof timingAlerts !== "boolean") {
      return NextResponse.json(
        { error: "timingAlerts debe ser verdadero o falso" },
        { status: 400 }
      );
    }

    if (
      telegramChatId !== undefined &&
      telegramChatId !== null &&
      !/^-?\d+$/.test(String(telegramChatId).trim())
    ) {
      return NextResponse.json(
        { error: "telegramChatId debe ser un identificador numérico de Telegram" },
        { status: 400 }
      );
    }

    const existing = await prisma.userSettings.findUnique({
      where: { userId: session.user.id },
      select: { buyPct: true, strongBuyPct: true, sellPct: true, strongSellPct: true },
    });
    const parsed = parseThresholdUpdate(body, existing ?? DEFAULT_THRESHOLDS);
    if ("error" in parsed) {
      return NextResponse.json({ error: parsed.error }, { status: 400 });
    }
    const thresholdData = parsed.data;

    const settings = await prisma.userSettings.upsert({
      where: { userId: session.user.id },
      create: {
        userId: session.user.id,
        telegramChatId: telegramChatId ?? null,
        notifications: notifications ?? true,
        timingAlerts: timingAlerts ?? false,
        bank: bank ?? null,
        ...thresholdData,
      },
      update: {
        ...(telegramChatId !== undefined && {
          telegramChatId: telegramChatId ?? null,
        }),
        ...(notifications !== undefined && { notifications }),
        ...(timingAlerts !== undefined && { timingAlerts }),
        ...(bank !== undefined && { bank }),
        ...thresholdData,
      },
    });

    if (referenceAmountUsdt !== undefined) {
      await saveReferenceAmountUsdt(referenceAmountUsdt);
    }

    return NextResponse.json({ settings });
  } catch (err) {
    console.error("Error updating settings:", err);
    return NextResponse.json(
      { error: "Error al actualizar configuración" },
      { status: 500 }
    );
  }
}
