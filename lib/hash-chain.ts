import { keccak256, encodeAbiParameters, parseAbiParameters } from "viem";
import type { Address, Hex } from "viem";

const LINK = parseAbiParameters("bytes32 domain, string tag, uint256 generation, uint256 idx, bytes32 w");
const ADMIN_LINK = parseAbiParameters("bytes32 domain, string tag, uint256 idx, bytes32 nextGp, bytes32 nextGm, uint256 maxP, uint256 maxM, bytes32 w");
const TAIL = parseAbiParameters("bytes32 seed, string tag, uint256 generation");
const PAYLOAD = parseAbiParameters("address to, uint256 amount");
const DOMAIN = parseAbiParameters("uint256, address, string");

export const MIN_CHAIN_STEPS = 5;
export const MIN_P_STEPS = MIN_CHAIN_STEPS * 3; 

function randomBytes(n: number): Hex {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return ("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")) as Hex;
}

// this is like a private key: back it up and keep it secret
// the whole vault, every generation, derives from this 96 bytes secret
export function randomMasterSeed(): Hex { return randomBytes(96); }

export function randomAddress(): Address {
  const b = new Uint8Array(20);
  crypto.getRandomValues(b);
  return ("0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")) as Address;
}

export function domainFor(chainId: bigint, vault: Address): Hex {
  return keccak256(
    encodeAbiParameters(DOMAIN, [chainId, vault, "HashVault0"])
  );
}

export function hashPayload(to: Address, amount: bigint): Hex {
  return keccak256(encodeAbiParameters(PAYLOAD, [to, amount]));
}

/**
 * "0x" is 2 chars, 2 hex chars per byte, so byte 0 starts at char 2 and byte 32 at char 66:
 *   slice(2,66)    = bytes 0..31  -> pSeed
 *   slice(66,130)  = bytes 32..63 -> mSeed
 *   slice(130,194) = bytes 64..95 -> rSeed
 */
export function splitMaster(master: Hex): { pSeed: Hex; mSeed: Hex; rSeed: Hex } {
  return {
    pSeed: ("0x" + master.slice(2, 66)) as Hex,
    mSeed: ("0x" + master.slice(66, 130)) as Hex,
    rSeed: ("0x" + master.slice(130, 194)) as Hex,
  };
}

/** Per-generation tail: distinct per generation, but derivable ahead of time so its
 *  root can be committed in the previous generation's R link. */
function tail(seed: Hex, tag: "P" | "M" | "R", generation: bigint): Hex {
  return keccak256(encodeAbiParameters(TAIL, [seed, tag, generation]));
}

/** Backward chain: e[i-1] = H(domain, tag, i-1, e[i]); e[0] is the gate zero. 
    Prototype creates fresh random chains, backup bytes96 key on production
    to generate the chains on demand instead storing chains on local storage.
*/
export function buildChain(domain: Hex, tag: "P" | "M", n: number, generation: bigint, tail: Hex): Hex[] {
  const e: Hex[] = new Array(n + 1);
  e[n] = tail;
  for (let i = n; i >= 1; i--) {
    e[i - 1] = keccak256(encodeAbiParameters(LINK, [domain, tag, generation, BigInt(i - 1), e[i]]));
  }
  return e;
}

/** Backward R chain; each link commits the next generation's roots. */
export function buildAdminChain(
  domain: Hex, tail: Hex, gates: { gateP: Hex; gateM: Hex, pMax: number; mMax: number }[]
): Hex[] {
  const n = gates.length;
  const e: Hex[] = new Array(n + 1);
  e[n] = tail;
  for (let k = n - 1; k >= 0; k--) {
    e[k] = keccak256(encodeAbiParameters(
      ADMIN_LINK, 
      [domain, "R", BigInt(k), gates[k].gateP, gates[k].gateM, BigInt(gates[k].pMax), BigInt(gates[k].mMax), e[k + 1]
    ]));
  }
  return e;
}

export interface Generation { 
  domain: Hex; 
  P: Hex[];   // chain P
  M: Hex[];   // chain M
  gateP: Hex; // P[0], first P gate
  gateM: Hex; // M[0], first M gate
}

export function buildGeneration(
  master: Hex, chainId: bigint, vault: Address, generation: bigint, nP: number, nM: number
): Generation {
  const domain = domainFor(chainId, vault);
  const { pSeed, mSeed } = splitMaster(master);
  const P = buildChain(domain, "P", nP, generation, tail(pSeed, "P", generation));
  const M = buildChain(domain, "M", nM, generation, tail(mSeed, "M", generation));
  return { domain, P, M, gateP: P[0], gateM: M[0] };
}

/**
 * Everything from one master. Every generation's chains are derived, so all seeds exist
 * here and the R chain can commit them. generations[g-1] is generation g; admin[0] is the
 * arm gate; admin[k+1] rolls to generation k+2.
 */
export function buildVault(
  master: Hex, chainId: bigint, vault: Address, opts: { rearms: number; nP: number; nM: number }
): { generations: Generation[]; admin: Hex[] } {
  const { rearms, nP, nM } = opts;
  if (rearms < MIN_CHAIN_STEPS) throw new Error(`rearms < ${MIN_CHAIN_STEPS}`);
  if (nP < MIN_P_STEPS) throw new Error(`nP < ${MIN_P_STEPS}`);
  if (nM < MIN_CHAIN_STEPS) throw new Error(`nM < ${MIN_CHAIN_STEPS}`);
  const domain = domainFor(chainId, vault);
  const { rSeed } = splitMaster(master);

  const generations: Generation[] = [];
  for (let g = 1; g <= rearms + 1; g++) {
    generations.push(buildGeneration(master, chainId, vault, BigInt(g), nP, nM));
  }
  const gates = generations.slice(1).map((g) => ({ 
    gateP: g.gateP, gateM: g.gateM, pMax: nP, mMax: nM, 
  }));
  const admin = buildAdminChain(domain, tail(rSeed, "R", 0n), gates);
  return { generations, admin };
}

export function signPrepare(
  walletClient: any, address: Address, chainId: bigint, vault: Address, payloadHash: Hex, w: Hex,
) {
  return walletClient.signTypedData({
    account: address,
    domain: { name: "HashVault", version: "1", chainId, verifyingContract: vault },
    types: {
      PreparePaymentWithSig: [
        { name: "payloadHash", type: "bytes32" },
        { name: "w", type: "bytes32" },
      ],
    },
    primaryType: "PreparePaymentWithSig",
    message: { payloadHash, w },
  });
}

/** Only valid once rearmIdx == rearmMax. Use the *tracked* vaultBalance(), never
 *  address.balance — a force-send changes the latter and bricks the drain. */
export function finalDrainPayload(vaultBalance: bigint, recipient: Address, vault: Address): Hex {
  if (recipient.toLowerCase() === vault.toLowerCase()) {
    throw new Error("final recipient must not be the vault");
  }
  return hashPayload(recipient, vaultBalance);
}
