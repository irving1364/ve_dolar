import { NextRequest, NextResponse } from "next/server";
import { loadTimingData } from "@/lib/timing-data";

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    // ?bank=<banco> analiza ese banco; ?bank=all, el mejor banco en cada lado.
    const bank = new URL(req.url).searchParams.get("bank");
    const data = await loadTimingData(new Date(), bank);
    return NextResponse.json(data, {
      headers: { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600" },
    });
  } catch (err) {
    console.error("Error en /api/patterns/timing:", err);
    return NextResponse.json(
      { error: "Error al calcular el mejor momento" },
      { status: 500 }
    );
  }
}
