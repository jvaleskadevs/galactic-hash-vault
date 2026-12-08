# Hash-Chain Authorisation for Ethereum Vaults: A Three-Chain Construction with Committed Rotation Against Classical and Quantum Attacks on ECDLP

*Technical note — prototype cryptography. Unaudited.*

## Abstract

Ethereum authorisation is overwhelmingly built on the elliptic-curve discrete logarithm problem (ECDLP) over secp256k1, whose generic security is $\approx 2^{128}$. A recent, still-unconfirmed claim of a subexponential classical ECDLP advance would reduce that to $\approx 2^{85}$. We describe a vault whose *settlement* path is authorised by hash preimage rather than ECDLP, using independent one-time hash chains, a commit–reveal payload, and a third chain that rotates the first two. We analyse the construction against a classical adversary (including the $2^{85}$ scenario) and a quantum adversary (Shor, Grover). The settlement path retains $\approx 2^{256}$ classical and $\approx 2^{128}$ quantum preimage security; the residual ECDSA dependency is confined to the *prepare* and, on compromise, degrades to denial of service rather than theft. The rotation chain extends the lifetime without the deployer key: its links commit, in advance, to the successor generation's heads, so a key-holder can consume a rotation but cannot choose where the next generation points. All chains derive from one master secret, which makes the rotation schedule computable before deployment.

## 1. Introduction

Public-key authorisation on Ethereum rests on a single hardness assumption. ECDSA over secp256k1 [1,2] binds every transaction, every owner check, and every account to ECDLP. The generic complexity of ECDLP in a group of order $n$ is $O(\sqrt{n})$ by Pollard's rho [3], and Shoup's bound [4] establishes $\Omega(\sqrt{n})$ for generic algorithms, giving $\approx 2^{128}$ for 256-bit curves.

Two pressures act on this assumption. First, a claimed classical advance (Section 3.2). Second, quantum: Shor's algorithm [5] solves ECDLP in polynomial time. Neither is mitigated by key rotation or larger curves at fixed family; both require changing the assumption.

Hash functions supply the natural alternative. Their security against preimage is $O(2^{b})$ for $b$-bit output, with no known subexponential classical algorithm, and Grover's algorithm [6] yields only $O(2^{b/2})$ — the same quadratic degradation as symmetric ciphers, which post-quantum standards accept [7,8].

This note specifies a construction whose authorisation is hash preimage, analyses its security, and delimits exactly where ECDSA survives and what a compromise of it costs.

Because a hash chain is finite and a live head admits no cheap continuation, extension is a first-class problem rather than an operational afterthought. Section 4.2 introduces the derivation that makes rotation possible and Section 4.3 the rotation protocol itself.

## 2. Contribution

A vault in which:

- the *authorisation to settle* is a hash-chain preimage;
- the *payload* (recipient, amount) is bound by commitment before settlement;
- the *authority to prepare* is split between an ECDSA owner gate and a second hash chain, so that compromise of the ECDSA key yields grief only;
- the *authority to prepare with signature* allows an owner whose account has been swept to still call prepare;
- the *authority to rotate* is split between the ECDSA gate and a third chain whose links pre-commit the successor heads, so a key-holder can burn a rotation but cannot aim it.

## 3. Background

### 3.1 Generic ECDLP and the $2^{128}$ level

Pollard's rho [3] finds a discrete logarithm in $O(\sqrt{n})$ group operations; Shoup [4] proves the matching lower bound for generic groups. For secp256k1, $n \approx 2^{256}$, hence $\approx 2^{128}$. This is the definition of the curve's security level and the basis of NIST's ECC-to-symmetric pairing [9].

### 3.2 The $2^{85}$ claim

A December 2026 claim attributes to a frontier model an improved *classical* ECDLP attack, with a speculative security drop from 128 to 85 bits [10], i.e. a factor $2^{43} \approx 8.8\times 10^{12}$. Independent subexponential ECDLP preprints exist [11] but show no crossover at 256-bit parameters, and cryptographers describe the evidence as thin [10]. We treat $2^{85}$ as the pessimistic classical bound and note that any scheme not depending on ECDLP is unaffected by the claim's truth value.

### 3.3 Quantum

Shor [5] solves ECDLP in polynomial time; an ECDSA key is broken outright. Grover [6] gives a quadratic speedup for unstructured search, so preimage falls from $2^{256}$ to $2^{128}$. Practical Grover cost is far above the nominal exponent owing to coherence and depth [12].

### 3.4 Hash preimage

For a random oracle with $b$-bit output, preimage resistance is $\Theta(2^{b})$ classically and $\Theta(2^{b/2})$ under Grover. Hash-based signatures rest on this [13] and are standardised for post-quantum use [8].

## 4. Construction

### 4.1 Notation

$H = \texttt{keccak256}$. Domain $D = H(\text{chainid} \,\|\, \text{address} \,\|\, \text{"HashVault0"})$. Master secret $S$ uniform over $\{0,1\}^{256}$, fixed at build time. Generation counter $g$, zero before arming.

For generation $g$ a seed $s_g = H(S,\text{"seed"},g)$ derives two chains $P_g = (p_0,\dots,p_N)$ and $M_g = (m_0,\dots,m_N)$ with

$$p_{i-1} = H(D,\text{"P"},g,i-1,p_i), \qquad m_{i-1} = H(D,\text{"M"},g,i-1,m_i)$$

and uniform tails $p_N, m_N$. A third chain $R = (r_0,\dots,r_K)$ enumerates generations, with uniform tail $r_K$ and

$$r_j = H(D,\text{"R"},j,P_{j+2,0},M_{j+2,0},N_P,N_M,r_{j+1})$$

so link $r_j$ commits the heads and the declared lengths of generation $j+2$, the generation a rotation at counter $j$ installs.

State: heads $\gamma_P,\gamma_M,\gamma_R$, indices $i_P,i_M,j$, generation $g$, commitment $c = H(t,a)$. The amount is not stored; it is re-supplied at settlement and re-hashed. Chains are built tail-to-head: to fix $p_{i-1}$ one needs $p_i$, so a chain is fully computed before use. Each element is single-use.

### 4.2 Derivation from a master secret

Earlier variants treated each chain as a standalone list, so its length was fixed at build time and any extension needed the deployer. Deriving everything from $S$ changes three things.

First, any generation's chains can be recomputed from $S$ on demand, so a vault does not carry every element it will ever use. Second, the heads of every future generation are computable before the current one is armed — which is precisely what lets an earlier link commit to a later head. Third, the schedule becomes a single artefact: fixing $S$ fixes every element of every generation, past and future.

The cost is concentration. $S$ is a single point: whoever holds it holds all $K \cdot (N_P + N_M)$ elements, and a leak of $S$ alone yields settlement (Section 5.3). Nothing derives from the rotation chain; $R$ is a schedule of generations, not a source of material, and $s_g$ depends on $S$ and $g$ only.

### 4.3 Protocol

**Arm.** Owner sets $\gamma_P = p_0$, $\gamma_M = m_0$, $\gamma_R = r_0$, $g = 1$.

**Prepare** (owner only, $\mathrm{msg.sender} = \text{owner}$): check $H(D,\text{"P"},g,i_P,w) = \gamma_P$; set $\gamma_P \leftarrow w$, $i_P \leftarrow i_P+1$, $c \leftarrow H(t,a)$. The signed form (§4.5) performs the same checks with any caller

**Make** (permissionless): check $H(t,a) = c$ and $H(D,\text{"M"},g,i_M,w) = \gamma_M$; pay $a$ to $t$; set $\gamma_M \leftarrow w$, $i_M \leftarrow i_M+1$.

**Rearm** (permissionless): check $H(D,\text{"R"},j,\gamma_P',\gamma_M',w) = \gamma_R$; set $g \leftarrow g+1$, $\gamma_P \leftarrow \gamma_P'$, $\gamma_M \leftarrow \gamma_M'$, $\gamma_R \leftarrow w$, $i_P \leftarrow 0$, $i_M \leftarrow 0$, $j \leftarrow j+1$.

### 4.4 Rationale

The payload is deliberately *not* in the $P$-link hash, so recipient and amount are chosen at prepare time. The $P$ chain advances on every prepare, so once a prepare lands no party lacking $p_{i_P+1}$ can re-prepare; $c$ is therefore frozen and the make is untouchable. The $M$ chain gates settlement with a secret no ECDSA compromise yields.

Rotation splits its gate the same way. `msg.sender` keeps strangers from consuming a link; the $R$-link check keeps a key-holder from choosing the successor heads, because $\gamma_P'$ and $\gamma_M'$ and the two lengths sit inside the hash. A key-holder must therefore accept the committed pair, and cannot substitute a pair it controls. The generation counter in the $P$ and $M$ recurrences binds each element to its generation, so an element from a retired generation does not verify afterwards and cannot shorten the successor chains to wedge them or stretch them to outrun the schedule. Rotation carries no ECDSA gate at all, so it survives a
key break by construction.

### 4.5 Signed prepare

$\mathrm{msg.sender}$-gating presumes the owner holds gas. A sweep can take the balance and
leave the key, so a second entry point accepts an EIP-712 signature over $(c,w)$ from any
caller, verified against the owner through `SignatureChecker` (ERC-1271 aware). The signature is
checked *after* the $P$-link check, so the secret stays mandatory and a forged signature without
$w$ is inert. The digest binds $c$ and $w$ only: $g$ and $i_P$ are already inside the link, so
$w$ carries the step binding and no nonce or deadline is required. There is no cancellation
primitive — re-signing the same $w$ with a different $c$ is a race, and rotation is the
deterministic kill. The path adds no capability to any class: (A) still needs a copied element,
(B) can already sign, (C) can forge the signature, and all three still need $w$.

## 5. Security analysis

### 5.1 Threat model

Adversary classes: (A) no key, observes mempool; (B) holds owner key (compromise or $2^{85}$ break); (C) quantum, forges ECDSA.

### 5.2 Bounds

- **Redirect a settled payload:** requires $H(t',a') = c$. Preimage, $2^{256}$ classical, $2^{128}$ quantum. (A),(B),(C) cannot redirect.
- **Forge a make link:** requires preimage of $\gamma_M$ under $H(D,\text{"M"},g,i_M,\cdot)$. $2^{256}$ / $2^{128}$.
- **Forge a rearm link with chosen heads:** requires preimage of $\gamma_R$ under $H(D,\text{"R"},j,\cdot,\cdot,\cdot)$. $2^{256}$ / $2^{128}$; and the heads supplied must be the committed ones, since they are inside the hash.
- **Prepare as non-owner:** blocked by two independent conditions — the ECDSA `msg.sender` or a signature check and the $P$-link preimage. The first is $2^{128}$ classical and falls to (C) via Shor; the second is $2^{256}$ / $2^{128}$ and survives it, so a forged-key or forged-signature adversary must still supply a copied element and is restricted to the in-flight window of Section 5.3.
- **Rearm as non-owner:** the $R$ preimage alone, $2^{256}$/$2^{128}$. There is no ECDSA gate, so
  Shor does not reach rotation.
- **Settle without $m$:** blocked by the $M$ chain. $m$ is uniform, not derived from any key, so neither (B) nor (C) obtains it by key means. A key-holder acquires an $m$ element only by copying one out of a make transaction already in flight; if no make is in flight, it cannot settle at all, and the poisoned note is overwritten at the next prepare.
- **Replay:** single-use elements plus monotone indices; domain tag prevents cross-chain and cross-contract reuse; the generation counter prevents reuse across rotations.

### 5.3 Degradation

Class (A) is inert: cannot prepare, cannot settle, cannot rearm. Class (B) and (C) can prepare (poison $c$), so they force repeated re-prepares and burn $P$ elements. The failure is a *prepare-race denial of service*, winnable by gas bidding or private submission [14]; funds are never misdirected. The $2^{85}$ claim and Shor both land in this same cell.

Grief rather than theft turns on one fact: `gateMake` is public but it is the *hash* of the next $m$ element, and only a make reveals the element. A poisoned note therefore sits un-cashable while the owner overwrites it. The attacker is locked out after its own write, because the gate now holds the element it spent and the next preimage is unrevealed; symmetrically, once a prepare has landed it cannot be poisoned, since the same gate has advanced.

There is one exception, and it is a timing condition rather than a cryptographic one. If the owner has a make in flight at the same moment as a prepare — both broadcast, neither mined — then the $m$ element is in calldata as well. A (B) adversary copies both, bundles them, and settles its own poison ahead of the pair:

```
prepare(H(t_B,a_B), w_P)   // poison
make(t_B, a_B, w_M)        // settle it
```

The theft condition is thus *a make in flight*, not key possession. Mitigations are to let the prepare confirm before submitting the make, or to submit the pair through a private relay [14].

| Adversary | Redirect | Settle | Prepare | Rearm | Outcome |
|---|---|---|---|---|---|
| (A) observer | no | no | no | no | inert |
| (B) key holder | no | no | yes | no | grief |
| (B) + make in flight | no | copied | yes | no | grief, or theft if paired |
| (C) quantum | no | no | yes | no | grief |

The construction is thus *theft-resistant under key compromise and under Shor* provided the prepare/make pair is not in flight together, at the cost of availability.

## 6. Relation to prior art

Hash chains for payment are PayWord [15]; one-time chain verification is S/KEY [16]. Both authenticate with a chain but bind no per-link payload, relying on a signed certificate or vendor identity. Lamport [13] binds a digest but at 512 elements per signature and without a settlement split. HTLCs [17] gate on preimage but bind the payee structurally and require liveness and timelocks. Rotation by a chained commitment is closest to forward-secure signature schemes [19], where key evolution is itself driven by one-way chains; here the technique is applied to authorisation state rather than to signing keys, and the successor state is committed in the link that authorises the transition. This construction binds the payload in a separate commitment, splits authority across three chains, is permissionless on settlement, and pre-commits rotation targets — a composition, not a new primitive.

## 7. Quantum analysis

The settlement path is hash preimage: Shor-invariant, Grover-limited to $2^{128}$, which matches the standardised post-quantum level [7,8]. Rotation is preimage-gated too, so a quantum adversary with ECDSA forgery can consume a link but cannot aim it. The residual Shor exposure is the ECDSA owner gate on prepare and, separately, any EOA recipient. Full post-quantum status requires replacing both with hash-authenticated accounts (e.g. ERC-4337 [18] with a hash verifier) — then no ECDSA remains on the money path.

## 8. Limitations

No formal proof; prototype, unaudited. Chains are finite and cannot be extended in place (a live head admits no cheap continuation), so lifetime rests on the rotation chain: $K$ generations, after which the vault is stuck. Declared lengths are floored at 15/5/5 and read by the exhaustion guards, but an exhausted
prepare head — one with no preimage — is still indistinguishable from a live one until a write is
attempted. Rotation clears any pending commitment, so a pre-rotation payload is dropped rather
than settling at $i_M = 0$. Because all chains derive from $S$, a compromise of $S$ reaches every generation at once rather than the current segment. Elements are revealed in calldata and public, which is what permits the in-flight theft of Section 5.3. The commitment hides the payload only between prepare and make. Recipient EOAs remain Shor-breakable. Deployment and arming are one-time ECDSA events.

## 9. Conclusion

Authorising settlement by hash preimage, with a commit–reveal payload and a split prepare authority, removes ECDLP from the money path. The construction holds $\approx 2^{256}$ classical and $\approx 2^{128}$ quantum against redirection, degrades under key compromise or Shor only to denial of service, and removes the deployer key from the lifetime path by committing rotation targets in advance. The $2^{85}$ claim is neutralised by construction: the vault's guarantees do not depend on its truth.

## References

[1] Certicom Research, *SEC 2: Recommended Elliptic Curve Domain Parameters*, 2010.
[2] G. Wood et al., *Ethereum Yellow Paper*, 2014–.
[3] J. M. Pollard, "Monte Carlo methods for index computation (mod p)," *Math. Comp.* 32(143), 1978.
[4] V. Shoup, "Lower bounds for discrete logarithms and related problems," *EUROCRYPT* 1997.
[5] P. W. Shor, "Algorithms for quantum computation: discrete logarithms and factoring," *FOCS* 1994.
[6] L. K. Grover, "A fast quantum mechanical algorithm for database search," *STOC* 1996.
[7] D. J. Bernstein, T. Lange, "Post-quantum cryptography," *Nature* 549, 2017.
[8] NIST, *FIPS 205: Stateless Hash-Based Digital Signature Standard (SLH-DSA)*, 2024.
[9] NIST, *SP 800-57 Part 1 Rev. 5*, 2020.
[10] J. Drake, public claim of an improved classical ECDLP attack and 128→85-bit estimate, Dec. 2026; secondary reporting, *AnyCoin*, 5 Dec. 2026.
[11] S. Liu, B. Zhang, K. Ren, subexponential-time ECDLP preprint, IACR ePrint, Nov. 2026.
[12] D. J. Bernstein, T. Lange, "Grover vs. McEliece," *PQCrypto* 2010.
[13] L. Lamport, "Constructing digital signatures from a one-way function," SRI TR CSL-98, 1979.
[14] Flashbots, *Protect* / MEV-Blocker private transaction relays, 2021–.
[15] R. L. Rivest, A. Shamir, "PayWord and MicroMint: two simple micropayment schemes," *Security Protocols Workshop* 1996.
[16] N. Haller, C. Metz, P. Nesser, M. Straw, *A One-Time Password System*, RFC 2289, 1998.
[17] J. Poon, T. Dryja, *The Bitcoin Lightning Network*, 2016.
[18] EIP-4337, *Account Abstraction Using Alt Mempool*, 2021–.
[19] M. Bellare, S. Miner, "A forward-secure digital signature scheme," *CRYPTO* 1999.
