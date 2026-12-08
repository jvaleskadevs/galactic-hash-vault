# AGENTS.md

Onboarding for anyone (human or agent) picking this up cold. Read this before the code.
It records the *why* so the design doesn't get accidentally undone.

## What this is

A learning prototype: an Ethereum vault unlocked by one-time hash-chain secrets instead of a
key. Three chains, three gates, generation counter. **Unaudited, local only, not for real
funds.**

## Why it exists

Public-key recovery (ECDLP) on secp256k1 is ~2^128. A claimed classical advance drops it to
~2^85. Anything gated by an ECDSA key inherits that. This vault puts the money behind hash
preimage instead, so a key leak alone moves nothing.

## Threat model — get this right, it is subtle

Three capabilities, deliberately split: write (owner key **and** prepare secret), cash (make
secret **and** a matching commitment), reload (owner key **and** reload secret **and** both
successor heads **and** lengths).

| Holds | Write | Cash | Reload | Theft |
|---|---|---|---|---|
| nothing | no | no | no | no |
| owner key | no\* | no | no | no\* |
| owner signature for step N | step N | no | no | no |
| secrets | no | yes | no | no |
| key + secrets | yes | yes | yes | yes |

\* One write per attempt, by copying an element that is currently in flight. Never a cash,
because a make element is only in calldata if the owner is cashing at that same moment.

**A key-only attacker can poison but cannot take.** `makePayment` needs a preimage of
`gateMake`. `gateMake` is public, but it is the hash of the next element, not the element; only
a make reveals it, and the attacker is not making. So a poisoned note sits, the owner
overwrites it with the next prepare element, and the eventual make pays the prepared target.
**Grief, not theft.** That is the property the whole two-chain split exists to produce.

It holds because of ordering, not by accident: once a note has landed the gate has advanced and
the next preimage is unrevealed, so a landed note cannot be poisoned. The attacker is locked
out until the owner acts again.

A signature path exists (`preparePaymentWithSig`) for an owner whose account has been swept of
gas. It replaces the caller check only: the hash is verified first, so a forged signature with
no secret is worthless. Post-quantum it is the one place a forger gains anything — it can mint
the EIP-712 signature — but it still cannot produce `w`, so the outcome stays grief.

The single exception: owner submits prepare and make *together*, neither mined. Then the make
element is in calldata too and a bundle can front-run both and settle to itself. Theft needs a
make in flight; nothing less does it. Mitigation is to let prepare confirm first, or submit the
pair through a private relay.

Master-secret compromise alone is not theft — it cashes early to the right people. Key plus
master secret is. Receiving needs no key, so an EOA recipient is fine *for this contract's job*
(funds landing in a breakable EOA are then breakable).

## Architecture (contracts/HashVault.sol)

State machine: `generation == 0` → `arm()` → `generation >= 1` → `rearm()` → `generation + 1`.
Prepare and make interleave freely inside a generation.

- `owner` — immutable, deployer.
- `domain` = `keccak256(chainid, address(this), "HashVault0")`.
- `generation` — 0 until armed, +1 per reload, inside the P and M link hashes.
- `vaultBalance` — tracked deposits; the only figure the final sweep compares against.
- `gatePrepare`, `gateMake`, `gateRearm` — heads of three chains.
- `prepIdx`, `makeIdx` — per-chain counters, in the link hashes, reset on reload.
- `rearmIdx` — reload counter, monotone, never reset.
- `prepMax`, `makeMax`, `rearmMax` — declared lengths, floored at 15/5/5, read by the
  exhaustion guards, and committed inside the R link for the next generation.
- `nextPayloadHash`, `committed` — the commitment. The amount is not stored; it is re-supplied
  at cash and re-hashed.

Functions:
- `arm(gp, gm, gr, pMax, mMax, rMax)` — owner-only, once (`AlreadyArmed`). Generation 1.
- `preparePayment(payloadHash, w)` — owner-only; checks `H(domain,"P",generation,prepIdx,w) ==
  gatePrepare`; sets `gatePrepare = w`, `prepIdx++`, overwrites `nextPayloadHash`, `committed = true`.
- `preparePaymentWithSig(payloadHash, w, sig)` — anyone; same checks, plus an EIP-712 check of
  `(payloadHash, w)` against `owner` via `SignatureChecker`.
- `makePayment(to, amount, w)` — permissionless; requires `committed`, `H(to,amount) ==
  nextPayloadHash`, `H(domain,"M",generation,makeIdx,w) == gateMake`; clears `committed`,
  advances `gateMake`, pays.
- `rearm(gp, gm, pMax, mMax, w)` — permissionless; checks `H(domain,"R",rearmIdx,gp,gm,pMax,mMax,w) ==
  gateRearm`; increments `generation`, installs `gp`/`gm` and `pMax`/`mMax`, `gateRearm = w`, resets both indices,
  `rearmIdx++`.

## Invariants — do not break

1. **The payload is NOT in the prepare link hash.** Only `H(to,amount)` is stored separately.
   The payload must be free at write time; putting it in the link forces build-time payloads.
2. **`preparePayment` must stay `msg.sender == owner`.** Stops non-key attackers. A copied
   element is useless off-address. `preparePaymentWithSig` relaxes the caller, never the requirement: the
   hash check runs before the signature, so the secret is still mandatory.
3. **`preparePayment` must NOT check `committed`.** It overwrites unconditionally. This is the
   recovery path: a poisoned note must be replaceable by the owner. Adding
   `if (committed) revert` wedges the vault on the first poison.
4. **The p chain must stay.** Each write consumes an element, so a racing attacker gets exactly
   one write per owner attempt and must wait for the next reveal — and a landed note cannot be
   poisoned at all. Remove the chain and a key-holder writes at will.
5. **`makePayment` must NOT be gated on `msg.sender`.** It is gated on the m chain instead,
   which the key does not provide. This is what makes a poisoned note un-cashable by the
   attacker and turns a key break into grief.
6. **The commitment check in make is mandatory.** It is what binds the payload, and it is the
   second half of "grief, not theft": even a cash by the wrong party pays the prepared target.
7. **Domain tag `"P"`/`"M"`/`"R"`, the per-chain index, and `generation` stay in the link
   hashes.** Without tags and indices the chains cross-replay; without `generation` a
   pre-reload element replays into the fresh generation.
8. **The reload link must hash `gateP`, `gateM`, `pMax` and `mMax` inside the check.**
   `H(...,"R",rearmIdx,gp,gm,pMax,mMax,w)`. This is what stops a caller substituting heads and what makes
   a key-only reload impossible. The lengths stop a caller shortening the next books to wedge them or stretching
   them.
9. **`rearm` must stay r-gated.** The R secret is the whole permission — no key check.
10. **`prepIdx` and `makeIdx` reset to 0 on reload; `rearmIdx` does not.** Indices are
    per-generation, the reload counter is global.
11. **No per-cheque deadline.** A deadline bricks the pointer.
12. **Maximums are enforced and derived, never typed.** `prepMax`/`makeMax` come from the chain
    lengths; `rearmMax` is fixed at arm and never updated, because the reload chain cannot be
    extended. Guards sit before the hash checks so exhaustion is distinguishable from a bad
    element.
13. **Maximums are floored at 15/5/5 and committed in the R link.** A typed `arm`/`rearm`
    argument is fine; an uncommitted one is not, or a relayer could set `pMax = 0` and wedge the
    generation.
14. **The final generation sweeps.** 13. **The final generation sweeps.** When `rearmIdx == rearmMax`, `makePayment` requires
    `amount == vaultBalance` and `to != address(this)`, and `fund`/`receive` revert. Compare
    against `vaultBalance`, never `address.balance` — a `selfdestruct` force-send moves the
    latter and would brick the sweep

## Off-chain

`lib/hash-chain.ts` derives from **one master secret**, never from the reload chain. The reload
chain is a checklist of generations, not a source of material.

- Per generation: derive a seed from the master secret with the generation mixed in, then build
  the prepare and make books backwards (`e[i-1] = H(domain, tag, generation, i-1, e[i])`).
  `e[0]` is the head handed to `arm`/`rearm`; index `k` uses `e[k+1]`.
- The reload book is built backwards too, each link hashing both next-generation heads **and
  both successor lengths** for every generation must exist before the earlier ones are armed**, 
  since they are inside earlier reload links. Changing the derivation function invalidates the 
  whole schedule and requires a fresh deploy.
- Derive on demand; do not pre-materialise all books. That is the point of generation mode.
- `payloadHash(to, amount)` mirrors the contract. `domainFor` must match the constructor
  exactly, `"HashVault0"` included.
- `app/page.tsx`: connect, deploy, build, arm, fund, prepare, make, reload. Live commitment
  indicator (green only when the local hash matches on-chain `nextPayloadHash`). Attacker path
  uses Hardhat account #1 over raw RPC.

## Toolchain quirks (already solved — don't "fix" them)

- **hardhat pinned `2.19.5`.** Newer needs the EDR Rust binding, which trips npm's
  optional-dependency bug (`Cannot find native binding`).
- **No `hardhat-toolbox`.** Peers `hardhat@^2.28`, reintroducing EDR. Deploy is via viem.
- **`ts-node` override in `tsconfig.json`** (`module: commonjs`, `moduleResolution: node`).
  Without it `hardhat.config.ts` throws "Cannot use import statement outside a module."
- **`typechain-types/` deleted and excluded.** Stale, unused.
- Never add `"type": "module"` to package.json.
- `npm run compile` before `npm run dev` — the app imports the compiled artifact JSON.

## Commands

```bash
npm install
npx hardhat node            # local chain; #0 owner, #1 attacker, #2 relayer
npx hardhat compile
npm run dev                 # http://localhost:3000
npm run clean               # wipe .next, artifacts, cache
```

## Open work (roughly in priority order)

1. **Close the prepare+make-in-flight window.** Theft needs a make element in calldata at the
   same time as a prepare. Options: UI holds the make until the prepare confirms; or submit the
   pair through a private relay / bundle so the calldata is not public until mined. Document
   whichever is chosen in the learn panel.
2. Move `arm` into the constructor behind CREATE2 + salt, and take `owner` as a constructor
   argument — otherwise the factory becomes `owner` and needs ERC-1271 for the gasless path
3. Persist the master secret across reload (encrypted localStorage) — in memory today, and it
   derives every future generation, so loss is total.
4. Tests: `NotOwner` on prepare and reload; poisoned-write makes cash revert (never a wrong
   pay); a poisoned note is not cashable without the make element; cross-domain replay fails;
   stale index fails; pre-reload element rejected by `generation`; reload with wrong heads
   rejected; double arm reverts; reload with `committed` set (see item 2).
   A signature is rejected off-step and after use; a replayed gasless signature
   reverts `BadHash`.
5. Mobile layout (grid collapses at 900px; verify).

## Conventions

- Solidity `0.8.24`, `evmVersion: "cancun"`, custom errors, effects-before-interaction, NatSpec header.
- **`evmVersion: "cancun"` is required.** OpenZeppelin 5.1 uses `mcopy` in `Bytes.sol` and
  `SignatureChecker.sol`; Hardhat's `paris` default fails with `Function "mcopy" not found`.
- Keep the **?** tooltips and the learn panel in sync with behaviour.
- Plain-language README is a product requirement. Accuracy outranks reassurance — this project
  is for learning, and a comfortable false claim teaches worse than an uncomfortable true one.

## Don't

- Don't move the payload into the p link hash "for safety".
- Don't gate make on `msg.sender`.
- Don't add an `if (committed) revert` to prepare.
- Don't derive books from the reload chain.
- Don't drop `generation` from the P/M link hashes, or `gp`/`gm` from the reload link.
- Don't re-add an owner check to `rearm` and not remove the hashed heads and limits.
- Don't drop `payloadHash` from the prepare digest, or `pMax`/`mMax` from the reload link.
- Don't add a per-cheque deadline.
- Don't describe the race as theft. It is grief; the attacker cannot cash. Name the in-flight
  make as the one exception.
- Don't claim it's audited or safe for real funds.
