import { NextResponse } from "next/server";
import { getActivity } from "@/lib/server/relay";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return NextResponse.json({ items: await getActivity() });
  } catch (e) {
    console.error("[activity]", (e as Error).message);
    return NextResponse.json({ error: "unavailable", items: [] }, { status: 503 });
  }
}
