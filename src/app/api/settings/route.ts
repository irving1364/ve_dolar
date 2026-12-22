import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { NextRequest, NextResponse } from "next/server";
import { DEFAULT_THRESHOLDS, parseThresholdUpdate } from "@/lib/signals";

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

    return NextResponse.json({ settings, defaultThresholds: DEFAULT_THRESHOLDS });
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
    const { telegramChatId, notifications, timingAlerts } = body;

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
        ...thresholdData,
      },
      update: {
        ...(telegramChatId !== undefined && {
          telegramChatId: telegramChatId ?? null,
        }),
        ...(notifications !== undefined && { notifications }),
        ...(timingAlerts !== undefined && { timingAlerts }),
        ...thresholdData,
      },
    });

    return NextResponse.json({ settings });
  } catch (err) {
    console.error("Error updating settings:", err);
    return NextResponse.json(
      { error: "Error al actualizar configuración" },
      { status: 500 }
    );
  }
}
