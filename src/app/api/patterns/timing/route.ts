import { NextResponse } from "next/server";
import { loadTimingData } from "@/lib/timing-data";

export async function GET(): Promise<NextResponse> {
  try {
    const data = await loadTimingData();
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
