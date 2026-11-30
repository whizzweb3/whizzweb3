/**
 * Hybrid authenticated encryption for signed intents (ECIES-style), built only from
 * standard Web Crypto primitives available in browsers and Node 20+:
 *   ECDH P-256 (ephemeral client key x static relay key)
 *   -> HKDF-SHA-256 (salt = ephemeral pub || relay pub, info = "zkmall/intent/v1")
 *   -> AES-256-GCM with 96-bit random IV and AAD binding chainId + settlement contract.
 * No custom cryptography. The relay's private key never leaves the server.
 */
export const ENVELOPE_VERSION = 1 as const;
export type EncryptedEnvelope = { v: 1; alg: "ECDH-P256+HKDF-SHA256+A256GCM"; epk: string; iv: string; ct: string };

type Bytes = Uint8Array<ArrayBuffer>;
const subtle = () => globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64encode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export function b64decode(s: string): Bytes {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function envelopeAad(chainId: number, settlement: string): Bytes {
  return new Uint8Array(enc.encode(`zkmall/v1/${chainId}/${settlement.toLowerCase()}`));
}

async function deriveAesKey(priv: CryptoKey, peerPub: CryptoKey, epkRaw: Bytes, relayRaw: Bytes, usage: KeyUsage) {
  const shared = await subtle().deriveBits({ name: "ECDH", public: peerPub }, priv, 256);
  const ikm = await subtle().importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const salt = new Uint8Array(epkRaw.length + relayRaw.length);
  salt.set(epkRaw, 0);
  salt.set(relayRaw, epkRaw.length);
  return subtle().deriveKey(
    { name: "HKDF", hash: "SHA-256", salt, info: enc.encode("zkmall/intent/v1") },
    ikm, { name: "AES-GCM", length: 256 }, false, [usage],
  );
}

export async function encryptForRelay(plaintext: string, relayPublicKeyB64: string, aad: Bytes): Promise<EncryptedEnvelope> {
  const relayRaw = b64decode(relayPublicKeyB64);
  const relayPub = await subtle().importKey("raw", relayRaw, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const eph = await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const epkRaw = new Uint8Array(await subtle().exportKey("raw", eph.publicKey));
  const key = await deriveAesKey(eph.privateKey, relayPub, epkRaw, relayRaw, "encrypt");
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv, additionalData: aad }, key, enc.encode(plaintext)));
  return { v: ENVELOPE_VERSION, alg: "ECDH-P256+HKDF-SHA256+A256GCM", epk: b64encode(epkRaw), iv: b64encode(iv), ct: b64encode(ct) };
}

/** Server side. Throws on any malformed, tampered or mis-bound envelope. */
export async function decryptEnvelope(env: EncryptedEnvelope, relayPrivateKey: CryptoKey, relayPublicRaw: Bytes, aad: Bytes): Promise<string> {
  const epkRaw = b64decode(env.epk);
  if (epkRaw.length !== 65 || epkRaw[0] !== 4) throw new Error("bad epk");
  const iv = b64decode(env.iv);
  if (iv.length !== 12) throw new Error("bad iv");
  const epk = await subtle().importKey("raw", epkRaw, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const key = await deriveAesKey(relayPrivateKey, epk, epkRaw, relayPublicRaw, "decrypt");
  const pt = await subtle().decrypt({ name: "AES-GCM", iv, additionalData: aad }, key, b64decode(env.ct));
  return dec.decode(pt);
}

export async function generateRelayKeyPair(): Promise<{ privatePkcs8: string; publicRaw: string }> {
  const kp = await subtle().generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  return {
    privatePkcs8: b64encode(new Uint8Array(await subtle().exportKey("pkcs8", kp.privateKey))),
    publicRaw: b64encode(new Uint8Array(await subtle().exportKey("raw", kp.publicKey))),
  };
}

export async function importRelayPrivateKey(pkcs8B64: string): Promise<{ key: CryptoKey; publicRaw: Bytes }> {
  const key = await subtle().importKey("pkcs8", b64decode(pkcs8B64), { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const jwk = await subtle().exportKey("jwk", key);
  const pub = await subtle().importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDH", namedCurve: "P-256" }, true, []);
  return { key, publicRaw: new Uint8Array(await subtle().exportKey("raw", pub)) };
}
