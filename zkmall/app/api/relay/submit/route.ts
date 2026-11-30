import { NextResponse } from "next/server";
import { relayEncryptedIntent, RelayError } from "@/lib/server/relay";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const text = await req.text();
  if (text.length > 16_384) return NextResponse.json({ error: "invalid_payload", message: "Payload too large" }, { status: 413 });
  let body: unknown;
  try { body = JSON.parse(text); } catch { return NextResponse.json({ error: "invalid_payload", message: "Body is not JSON" }, { status: 400 }); }
  try {
    return NextResponse.json(await relayEncryptedIntent(body));
  } catch (e) {
    if (e instanceof RelayError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.httpStatus });
    console.error("[relay] internal error:", (e as Error).message);
    return NextResponse.json({ error: "internal", message: "Relay failed unexpectedly" }, { status: 500 });
  }
}
