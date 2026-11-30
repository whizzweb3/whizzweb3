import { NextResponse } from "next/server";
import { isHex } from "viem";
import { getTxStatus } from "@/lib/server/relay";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const hash = new URL(req.url).searchParams.get("hash");
  if (!hash || !isHex(hash) || hash.length !== 66) return NextResponse.json({ error: "bad_hash" }, { status: 400 });
  return NextResponse.json(await getTxStatus(hash));
}
