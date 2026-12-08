## README

# Hash-Chain Vault

A tiny experimental vault for Ethereum. Instead of a private key, it is unlocked with
one-time passwords that only work once, for one amount, to one address. It is a learning
project, not production software.

---

## The chequebook

Imagine a chequebook where every cheque is a single-use secret. Only the account that owns
the vault may write a cheque. When cheque #1 is used, the book moves to cheque #2, and #1 is
dead forever.

A second book controls *cashing*. Writing a cheque is not enough to move money: cashing needs
a secret from the second book. The vault never stores either book. It stores one fingerprint
per book, of the next cheque only. To move forward you must hand over the exact string that
matches the fingerprint, and fingerprints do not run backwards.

That gives three separate capabilities, and the whole design is about keeping them apart:

- **write a cheque** — needs the owner account *and* the next prepare secret
- **cash a cheque** — needs the next make secret, and the amount and recipient must match
- **replace the books** — needs the next reload secret, *and* the first
  cheque of both replacement books

## Who can do what

This table is the design. Read it before anything else.

| Holds | Can write | Can cash | Can reload |
|---|---|---|---|
| nothing | no | no | no |
| owner key | no | no | no |
| prepare + make secrets | no | yes | no |
| owner key + all secrets | yes | yes | yes |

"No" for the key means "not from the key alone". Every function that changes state also checks
a secret the key does not provide.

A stolen browser profile gives you the books and lets you cash early — to the same recipients,
at the same amounts. It cannot write and cannot redirect. A leaked key gives nothing at all:
`preparePayment` is `msg.sender == owner`, so a secret is useless from the wrong address.

The one thing an attacker *can* do with just the key is copy an element out of a transaction
it can see and land ahead of it. That is worth a section of its own.

## The prepare race, precisely

The prepare element is in the calldata of the owner's transaction. Anyone watching the mempool
sees it before it is mined. So:

1. Owner broadcasts `preparePayment(H(alice, 1 ether), w)`.
2. Attacker copies `w`, broadcasts `preparePayment(H(attacker, 1 ether), w)` with more gas.
3. The copy lands first. `w` is a valid preimage, so it passes. The note now says "pay the
   attacker". The owner's transaction reverts.

One attack costs the owner one prepare secret.

Now the important part. **The attacker cannot cash its own poisoned note.** Cashing needs the
next make element, and no make transaction exists yet. `gateMake` is public, but it is the hash
of the next element, not the element. Only a make reveals it, and the attacker is not making.

So the poisoned note just sits. The owner writes a new one with the next prepare secret and
overwrites it. Later a make cashes the owner's note. The attacker's note is gone, having cost
one secret and one lost race.

### Why the attacker cannot simply try again

After its poison lands, `gatePrepare` holds `w`. The next write needs the preimage of `w`, which
is the next secret and is still unrevealed. So the attacker must wait for the owner to act. The
race is one step, always.

The same applies in reverse: **once a note has landed, it cannot be poisoned.** The gate has
advanced and the next preimage is secret. So the note a make will cash is settled, and the
attacker is locked out of touching it.

### The one case that is not grief

There is a narrow exception, and it is worth knowing. If the owner has a make in flight at the
same moment — prepare and make submitted together, neither yet mined — then the make element is
in calldata too, and the attacker can copy both:

```
preparePayment(H(attacker, 1 ether), wP)   // poison
makePayment(attacker, 1 ether, wM)         // cash it
```

Both land before the owner's two. The money goes to the attacker.

So: **grief by default, theft only if prepare and make are both in flight at once.** The
mitigation is to let a prepare confirm before submitting the make, or to submit the pair through
a private relay so the calldata is not public until it is mined.

This is also why the note is not "locked" in the way a naive reading suggests. It is frozen for
everyone **except the owner**, and the owner always can overwrite it. That overwrite is not a
loophole, it is the recovery mechanism: if `preparePayment` refused to overwrite, a single
poisoned cheque would wedge the vault forever.

## Signing a cheque when you have no gas

`preparePayment` is `msg.sender == owner`, which assumes the owner holds gas. A sweep can take
the balance and leave the key, so `preparePaymentWithSig` lets the owner sign the cheque and
anyone carry it.

The signature is EIP-712 over `(payloadHash, w)`. It does not cover `generation` or `prepIdx`
because those are already inside the link — `w` is bound to its step and the signature inherits
that binding. There is no nonce and no deadline: `w` is the nonce, and its lifetime is the step.

The signature replaces the caller check, not the chain. The hash is verified first, so a forged
signature with no secret is worthless, and a valid signature with the wrong `w` is worthless.
The cost is that the secret now travels inside a signature rather than calldata, so the race
above applies to it unchanged: one step of grief, no theft.

## Reloading

Books are finite. A third book, the *reload* book, retires the current two and installs the
next pair. A reload bumps a `generation` counter that is mixed into every prepare and make
link, so an old element cannot be replayed into a new generation.

The reload check hashes the two incoming book-heads together with the reload secret:

$$H(\text{domain}, \text{"R"}, \text{rearmIdx}, \text{gateP}, \text{gateM}, \text{pMax}, \text{mMax}, w) = \text{gateRearm}$$

The heads are *inside* the hash, and so are the two book lengths. A reload call must supply all
of them, and all of them must be the ones committed. Which means:

- **An attacker cannot reload.** It has no reload secret.
- **Nobody can choose where the next books point**, even holding a reload secret. The heads are
  already committed.
- **Nobody can shorten the next books** to wedge them, or lengthen them to outrun the schedule.
  The lengths are committed too.

Note what happens when a prepare book runs out: writing stops until a reload. The vault knows
the length of every book, so it refuses the write that has nothing behind it instead of failing
with a bad-secret error. The contract floors the three sizes at 15 prepares, 5 makes and 5 reloads.
Reloads are the liveness budget and the lifetime is fixed at
deployment: the reload book cannot be extended, so the count you arm with is the count you
have.

The last reload is different. From that point on the vault can only empty itself: every payment
must take the whole balance, so the final generation is an exit ramp rather than a working book.
Funding is frozen once it begins, so the balance cannot be nudged mid-exit.

The exit is: stop receiving, reload, prepare `H(destination, balance)`, make. Point the
destination at a new vault to migrate.

## How the secrets are made

There is one master secret. Everything derives from it, and nothing derives from anything but
it — the reload book is a *checklist of generations*, not a source of material.

For a generation `g`, a seed is derived from the master secret with `g` mixed in. From that
seed the prepare book and the make book are built backwards: pick a random tail, hash it to get
the element before it, hash that, and so on. The vault only ever sees the first element's
fingerprint.

The reload book is built the same backwards way, except each link hashes the first cheque of
both books of the next generation. Because those two heads are fixed the moment the master
secret is fixed, the entire schedule exists before the vault is deployed. Nothing needs to be
printed in advance, which is what makes long-lived chains practical: the tool derives one book
from the master secret when it needs it, and can rebuild any other the same way.

Two consequences to sit with:

- Whoever holds the master secret holds every secret of every generation, past and future.
  The master secret is the real key. The owner account is a second, independent lock.
- The master secret alone still cannot write. Losing both is what costs you the money.

## What it protects against, and what it doesn't

Protects:
- A leaked key on its own. The attacker can only overwrite notes; nothing leaves to a wrong
  address. Recovery costs one secret per attempt.
- Redirecting a landed note, by anyone but the owner.
- Reusing a cheque, or using it on another chain, another copy of the vault, or an earlier
  generation.
- A leaked browser profile: cashes early, to the same people.

Does not protect:
- A leaked key while a make is in flight. That is theft, as above.
- A forged signature, post-quantum. A quantum adversary can mint the EIP-712 signature, so the
  gasless path falls back to grief — it still cannot produce `w`.
- A stolen master secret: everything, immediately, to the right people. With the key as well,
  theft outright.
- An owner who goes quiet. A poisoned note just sits, and the note is not going anywhere.
- Running out. Books and reloads are finite and neither is enforced.
- It is **not audited**. Do not put savings in it.

## Why bother

Ordinary Ethereum security rests on one hard problem: recovering a private key from a public
key. A recent claim says a shortcut drops that from about 2^128 to about 2^85, roughly nine
trillion times cheaper.

This vault puts the money behind a different hard problem — reversing a hash — that the
shortcut does not touch. With the key and nothing else, an attacker can only burn a prepare
element per attempt. It cannot cash, so the money cannot leave to a wrong address.

The gap is the one named above: a key leak *plus* a make in flight. Narrow, but real.

## Things to try

- Deploy, arm, fund, prepare and make. Complete a full payment flow.
- Prepare gasless and make. Then replay the same signature from another account — it reverts
  `BadHash`, the step is spent.
- Prepare, then change the recipient box and press Make. It refuses — amount and recipient are
  hashed into the commitment.
- Prepare twice in a row. The second succeeds and overwrites the first. That is the recovery
  path, not a bug.
- Poison a note as the attacker, then re-prepare as the owner. The poisoned note dies, and the
  attacker cannot cash it.
- Reload, then try to cash with an element from the previous generation. It fails: `generation`
  is inside the link hash.
- Read the **?** bubbles. They explain each step as you go.

## Run it

Node 18+ and a wallet that can point at a local network.

```bash
npm install
npx hardhat node      # terminal 1: throwaway local chain
npx hardhat compile   # builds the contract
npm run build         # build the app and the contract artifacts
npm run dev           # http://localhost:3000
```

Add `http://127.0.0.1:8545`, chain id `31337`. Import a test account Hardhat prints: account
#0 is the owner, account #1 the pretend attacker.

Then: **Connect**, **Deploy**, **Build chains**, **Arm**, **Fund**, then **Prepare** and
**Make**. **Reload** when the books run low.

## Learn more

- Check [CRYPTOGRAPHY](/CRYPTOGRAPHY.md) and [AGENTS](/AGENTS.md)

## Files

- `contracts/HashVault.sol` — the vault.
- `lib/hash-chain.ts` — derives the books from the master secret, in the browser.
- `app/` — the web page.
- `hardhat.config.ts`, `package.json` — setup.

## Background Reading

- PayWord (Rivest & Shamir, 1996) — paying with hash chains.
- S/KEY, RFC 2289 — one-time passwords from hash chains.
- Permit2 and EIP-3009 — commit and reveal, single use.
- Pollard's rho and the Shoup bound — why 128-bit keys mean 128-bit security.

Built for study. Fork it, break it, learn from it.
