"use client";
import { useState, type ReactNode } from "react";

type Section = { n: string; t: string; b: ReactNode };

const SECTIONS: Section[] = [
  {
    n: "1",
    t: "The threat",
    b: (
      <p>
        Public-key recovery (ECDLP) on secp256k1 is about 2<sup>128</sup>. A claimed classical
        advance drops it to about 2<sup>85</sup>. Anything gated by an ECDSA key inherits that
        drop. This vault moves settlement behind hash preimage (~2<sup>256</sup>), which the
        advance does not touch.
      </p>
    ),
  },
  {
    n: "2",
    t: "Two chains, two capabilities",
    b: (
      <p>
        The <b>prepare</b> chain (p) is owner-gated and advances on every prepare, so a
        key-holder cannot re-prepare once a prepare has landed. The <b>make</b> chain (m) gates
        settlement, so nobody without m can take. Remove either chain and the property
        collapses: without p the note is mutable, without m the note is cashable by a thief.
      </p>
    ),
  },
  {
    n: "3",
    t: "Commit, then reveal",
    b: (
      <p>
        Prepare stores <code>keccak(to, amount)</code>. Make reveals <code>(to, amount)</code>{" "}
        and checks it. Between the two the payload is frozen — the make is untouchable. A
        poisoned prepare makes the make revert; it never pays the wrong party.
      </p>
    ),
  },
  {
    n: "4",
    t: "Why a non-owner cannot prepare",
    b: (
      <p>
        <code>preparePayment</code> requires <code>msg.sender == owner</code> or a signature. 
        A copied p element is useless to an observer: the call reverts before the chain is 
        touched. Only a key-holder can submit a prepare, and only with the current p element 
        — which it can copy out of calldata, giving the one-step race on point 6.
      </p>
    ),
  },
  {
    n: "5",
    t: "Gasless prepare",
    b: (
      <>
        <p>
          The owner path assumes the key-holder also holds gas. A sweep can leave the key intact
          and the account empty, so <code>preparePaymentWithSig</code> lets the owner sign an
          EIP-712 <code>PreparePaymentWithSig(payloadHash, w)</code> and anyone carry it. The hash
          check runs first, so the signer still needs the secret p element — the signature replaces
          only <code>msg.sender == owner</code>, never the chain.
        </p>
      </>
    ),
  },
  {
    n: "6",
    t: "The race, and its one exception",
    b: (
      <>
        <p>
          A prepare element is visible in mempool calldata before it is mined. Copy it, resubmit
          with the same element against an attacker address, land first: the note is poisoned
          and the owner's transaction reverts. One attack costs one p element. The attacker
          cannot cash it, because cashing needs the next m element and no make is in flight.
        </p>
        <p>
          The exception is a prepare and a make submitted together. Both secrets are then in
          calldata and both can be copied, which converts grief into theft. Mitigation: let the
          prepare confirm before making, or submit the pair through a private relay.
        </p>
      </>
    ),
  },
  {
    n: "7",
    t: "Broken key = grief, not theft",
    b: (
      <p>
        A key-holder can poison prepares but lacks m, so it cannot settle. You notice the
        mismatch and re-prepare. A key break costs a prepare race and a burned p element, never
        the funds.
      </p>
    ),
  },
  {
    n: "8",
    t: "Generations and keyless re-arm",
    b: (
      <>
        <p>
          Chains are finite. When they run low, <code>rearm</code> rolls the vault to a fresh
          generation with new chains. Re-arm is authorised by a separate <b>R</b> chain, not the
          owner key, so it survives a broken key.
        </p>
        <p>
          The R link commits the <em>next</em> generation's gates, so a mempool front-runner
          who copies the R secret must carry the same gates or revert. That closes gate
          substitution; only an identical replay is possible, which is harmless.
        </p>
      </>
    ),
  },
  {
    n: "9",
    t: "Seeds → tails → gates",
    b: (
      <p>
        One 96-byte master is split into three seeds (p, m, r). Each generation's tail is{" "}
        <code>H(seed, tag, generation)</code>, so generations differ but all derive from the one
        secret. Chains are built backward:{" "}
        <code>e[i-1] = H(domain, tag, generation, i-1, e[i])</code>. Only <code>e[0]</code> (the
        gate) is stored; each secret publishes the next, and the seed stays secret until
        exhaustion.
      </p>
    ),
  },
  {
    n: "10",
    t: "Domain separation",
    b: (
      <p>
        <code>domain = keccak(chainid, address, tag)</code> is baked into every link, so an
        element from another chain or another copy of the vault cannot replay.{" "}
        <code>generation</code> is also in the P/M links, so an old generation cannot be reused
        against a new one.
      </p>
    ),
  },
  {
    n: "11",
    t: "Maxima and exhaustion",
    b: (
      <p>
        <code>prepMax</code>, <code>makeMax</code>, <code>rearmMax</code> are onchain so you
        can see how close to its end a chain is. The contract floors them at 15, 5 and 5.
        Size p at 2–3× the payment count to absorb grief, m at the payment count, and re-arms 
        to how many times you are willing to roll before migrating.
        On the last generation every make must take the whole balance, so it becomes an exit
        ramp; funding is frozen there.
      </p>
    ),
  },
  {
    n: "12",
    t: "Adversary matrix",
    b: (
      <>
        <table>
          <caption className="caption"><b>Table 1.</b> Capability per adversary class. Grief is recoverable; theft is not.</caption>
          <thead>
            <tr><th>Adversary</th><th>Prepare</th><th>Settle</th><th>Redirect</th><th>Outcome</th></tr>
          </thead>
          <tbody>
            <tr><td>Observer, no key</td><td>no</td><td>no</td><td>no</td><td>inert</td></tr>
            <tr><td>Key-holder</td><td>yes</td><td>no</td><td>no</td><td>grief</td></tr>
            <tr><td>Quantum (Shor)</td><td>yes</td><td>no</td><td>no</td><td>grief</td></tr>
          </tbody>
        </table>
      </>
    ),
  },
  {
    n: "13",
    t: "Quantum note",
    b: (
      <p>
        Shor breaks ECDSA outright, so the owner gate falls — but that only buys grief, per the
        matrix. The settlement path is Grover-bounded to about 2<sup>128</sup>, matching
        standardised post-quantum levels. A recipient EOA is still Shor-breakable; a hash-gated
        account (e.g. ERC-4337) removes the last ECDSA from the money path.
      </p>
    ),
  },
  {
    n: "14",
    t: "Prior art, and what is new here",
    b: (
      <p>
        Hash chains for payment are PayWord; one-time chain verification is S/KEY. Both
        authenticate with a chain but bind no per-link payload. Lamport binds a digest but at
        512 elements per signature. HTLCs gate on preimage but bind the payee structurally.
        This vault binds the payload in a separate commitment, splits authority across two
        chains, and is permissionless on settlement — a composition, not a new primitive.
      </p>
    ),
  },
  {
    n: "15",
    t: "Limits",
    b: (
      <p>
        Unaudited; not for real savings. Deploy and arm are the only ECDSA moments, and both are
        one-time. A stolen device holding the master yields every generation at once. Chains are
        finite and must be re-armed or migrated. Always verify the commitment matches intent
        before making.
      </p>
    ),
  },
  {
    n: "16",
    t: "Exercises",
    b: (
      <ul>
        {/*<li>Press <b>Prepare as attacker</b> — it reverts on <code>msg.sender</code>.</li>*/}
        <li>Deploy, arm, fund, prepare and make. Complete the full payment flow.</li>
        <li>Prepare gasless and make.</li>
        <li>Prepare, change the recipient box, press Make — it reverts; the note is frozen.</li>
        {/*<li>Prepare as attacker with a valid p element and watch the commitment flag flip to mismatch.</li>*/}
        <li>Prepare twice in a row — the second overwrites the first. That is recovery, not a bug.</li>
        <li>Re-arm and confirm the gates change while the master stays the same.</li>
        <li>Re-arm, then make with an element from the previous generation — it fails.</li>
      </ul>
    ),
  },
];

export function LearnPanel() {
  const [payments, setPayments] = useState(10);
  return (
    <aside className="learn" aria-labelledby="learn-title">
      <h2 id="learn-title">Learning material</h2>
      <p className="mono" style={{ fontSize: ".7rem", letterSpacing: ".1em", color: "var(--ink-3)", margin: ".15rem 0 .7rem" }}>
        READ BEFORE YOU TRUST IT
      </p>

      <p className="abstract">
        The vault separates writing, cashing and reloading into three capabilities held by
        different secrets. Everything below explains why each is gated where it is, and what an
        adversary can still do.
      </p>

      <p className="notation">
        <b>p</b> prepare element · <b>m</b> make element · <b>R</b> re-arm element ·{" "}
        <b>g</b> generation · <b>e[i]</b> chain link · <b>gate</b> stored e[0]
      </p>

      {SECTIONS.map(({ n, t, b }) => (
        <details key={t}>
          <summary>{n}. {t}</summary>
          <div className="body">{b}</div>
        </details>
      ))}

      <div className="calc">
        <h3>Sizing helper</h3>
        <div className="field">
          <label htmlFor="payments">payments</label>
          <input id="payments" type="number" min={5} value={payments}
            onChange={(e) => setPayments(Math.max(5, Number(e.target.value)))} />
        </div>
        <div className="row"><span>prepare chain</span><span>{payments * 3}</span></div>
        <div className="row"><span>make chain</span><span>{payments}</span></div>
        <div className="row"><span>re-arms</span><span>5</span></div>
        <p className="caption">p is 3× to absorb poisoning; m is 1× because it settles exactly.</p>
      </div>

      <details>
        <summary>A. Contract surface</summary>
        <div className="body">
          <table>
            <thead><tr><th>Function</th><th>Gate</th><th>Effect</th></tr></thead>
            <tbody>
              <tr><td><code>arm</code></td><td>owner · once</td><td>installs gen 1 gates + maxima</td></tr>
              <tr><td><code>preparePayment</code></td><td>owner + p</td><td>commits H(to,amount), advances p</td></tr>
              <tr><td><code>preparePaymentWithSig</code></td><td>owner sig + p</td><td>commits H(to,amount), advances p</td></tr>
              <tr><td><code>makePayment</code></td><td>anyone + m</td><td>verifies payload, advances m, pays</td></tr>
              <tr><td><code>rearm</code></td><td>permissionles, checks R</td><td>installs next gen, resets indices</td></tr>
              <tr><td><code>fund</code> / <code>receive</code></td><td>anyone</td><td>deposit; frozen on final gen</td></tr>
            </tbody>
          </table>
          <p className="caption">Errors: <code>NotOwner</code>, <code>AlreadyArmed</code>, <code>NotArmed</code>, <code>NoPending</code>, <code>BadHash</code>, <code>BadPayload</code>, <code>ChainTooShort</code>, <code>ChainExhausted</code>, <code>LastGeneration</code>, <code>TransferFailed</code>.</p>
        </div>
      </details>

      <details>
        <summary>B. References</summary>
        <div className="body">
          <ol className="refs">
            <li>R. Rivest, A. Shamir, “PayWord and MicroMint,” 1996.</li>
            <li>N. Haller et al., <a href="https://www.rfc-editor.org/rfc/rfc2289" target="_blank" rel="noreferrer">RFC 2289 (S/KEY)</a>.</li>
            <li>L. Lamport, “Constructing digital signatures from a one-way function,” 1979.</li>
            <li>V. Shoup, “Lower bounds for discrete logarithms,” EUROCRYPT 1997.</li>
            <li>J. M. Pollard, “Monte Carlo methods for index computation,” 1978.</li>
            <li>P. Shor, “Algorithms for quantum computation,” FOCS 1994.</li>
            <li>L. Grover, “A fast quantum mechanical algorithm for database search,” STOC 1996.</li>
            <li><a href="https://eips.ethereum.org/EIPS/eip-3009" target="_blank" rel="noreferrer">EIP-3009</a> · <a href="https://github.com/Uniswap/permit2" target="_blank" rel="noreferrer">Permit2</a> · <a href="https://eips.ethereum.org/EIPS/eip-4337" target="_blank" rel="noreferrer">EIP-4337</a> · <a href="https://protect.flashbots.net" target="_blank" rel="noreferrer">Flashbots Protect</a>.</li>
          </ol>
        </div>
      </details>

      <p className="caption" style={{ marginTop: ".9rem" }}>
        Pollard rho · Shoup √r · PayWord (1996) · S/KEY RFC 2289 · Permit2 nonces
      </p>
    </aside>
  );
}
