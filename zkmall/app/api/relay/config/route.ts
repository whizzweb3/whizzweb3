import { NextResponse } from "next/server";
import { getCtx } from "@/lib/server/relay";
import { b64encode } from "@/lib/crypto";
import type { PublicRelayConfig } from "@/lib/intent";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const { cfg, enc } = await getCtx();
    const body: PublicRelayConfig = {
      chainId: cfg.chainId, chainName: cfg.chainName, isLocal: cfg.isLocal, rpcUrl: cfg.publicRpcUrl,
      explorerUrl: cfg.explorerUrl, settlement: cfg.settlement, relayer: cfg.relayerAccount.address,
      encryptionPublicKey: b64encode(enc.publicRaw),
      tokens: cfg.tokens.map(({ address, symbol, decimals }) => ({ address, symbol, decimals })),
      maxDeadlineSeconds: cfg.maxDeadlineSeconds,
    };
    return NextResponse.json(body);
  } catch (e) {
    console.error("[relay] config unavailable:", (e as Error).message);
    return NextResponse.json({ error: "relay_unavailable", message: "Relay is not configured or the chain is unreachable." }, { status: 503 });
  }
}
