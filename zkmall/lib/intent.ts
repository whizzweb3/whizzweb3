import type { Address, Hex } from "viem";

export type TransferIntent = {
  signer: Address;
  token: Address;
  recipient: Address;
  amount: bigint;
  nonce: bigint;
  deadline: bigint;
};

/** JSON-safe form (bigints as decimal strings) used inside the encrypted envelope. */
export type SerializedIntent = { [K in keyof TransferIntent]: string };

export type SignedIntentPayload = { intent: SerializedIntent; signature: Hex };

export const EIP712_DOMAIN_NAME = "ZKmall Settlement";
export const EIP712_DOMAIN_VERSION = "1";

export const intentTypes = {
  TransferIntent: [
    { name: "signer", type: "address" },
    { name: "token", type: "address" },
    { name: "recipient", type: "address" },
    { name: "amount", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export function intentDomain(chainId: number, verifyingContract: Address) {
  return { name: EIP712_DOMAIN_NAME, version: EIP712_DOMAIN_VERSION, chainId, verifyingContract } as const;
}

export function serializeIntent(i: TransferIntent): SerializedIntent {
  return {
    signer: i.signer,
    token: i.token,
    recipient: i.recipient,
    amount: i.amount.toString(),
    nonce: i.nonce.toString(),
    deadline: i.deadline.toString(),
  };
}

export const settlementAbi = [
  {
    type: "function", name: "settle", stateMutability: "nonpayable",
    inputs: [
      { name: "intent", type: "tuple", components: [
        { name: "signer", type: "address" }, { name: "token", type: "address" },
        { name: "recipient", type: "address" }, { name: "amount", type: "uint256" },
        { name: "nonce", type: "uint256" }, { name: "deadline", type: "uint256" },
      ] },
      { name: "signature", type: "bytes" },
    ],
    outputs: [{ name: "digest", type: "bytes32" }],
  },
  { type: "function", name: "nonces", stateMutability: "view", inputs: [{ name: "owner", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "supportedToken", stateMutability: "view", inputs: [{ name: "token", type: "address" }], outputs: [{ type: "bool" }] },
  {
    type: "event", name: "IntentSettled", anonymous: false,
    inputs: [
      { name: "intentHash", type: "bytes32", indexed: true },
      { name: "signer", type: "address", indexed: true },
      { name: "recipient", type: "address", indexed: true },
      { name: "token", type: "address", indexed: false },
      { name: "amount", type: "uint256", indexed: false },
      { name: "nonce", type: "uint256", indexed: false },
      { name: "relayer", type: "address", indexed: false },
    ],
  },
  { type: "error", name: "UnsupportedToken", inputs: [{ name: "token", type: "address" }] },
  { type: "error", name: "InvalidRecipient", inputs: [{ name: "recipient", type: "address" }] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "IntentExpired", inputs: [{ name: "deadline", type: "uint256" }] },
  { type: "error", name: "InvalidSignature", inputs: [] },
  { type: "error", name: "InvalidAccountNonce", inputs: [{ name: "account", type: "address" }, { name: "currentNonce", type: "uint256" }] },
  { type: "error", name: "SafeERC20FailedOperation", inputs: [{ name: "token", type: "address" }] },
  { type: "error", name: "ERC20InsufficientBalance", inputs: [{ name: "sender", type: "address" }, { name: "balance", type: "uint256" }, { name: "needed", type: "uint256" }] },
  { type: "error", name: "ERC20InsufficientAllowance", inputs: [{ name: "spender", type: "address" }, { name: "allowance", type: "uint256" }, { name: "needed", type: "uint256" }] },
] as const;

export type PublicRelayConfig = {
  chainId: number;
  chainName: string;
  isLocal: boolean;
  rpcUrl: string;
  explorerUrl: string | null;
  settlement: Address;
  relayer: Address;
  encryptionPublicKey: string; // base64 raw uncompressed P-256 point
  tokens: { address: Address; symbol: string; decimals: number }[];
  maxDeadlineSeconds: number;
};
