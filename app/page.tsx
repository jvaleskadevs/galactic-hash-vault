"use client";
import { useEffect, useState } from "react";
import {
  createWalletClient, createPublicClient, custom, http,
  parseEther, formatEther,
} from "viem";
import { hardhat, sepolia } from "viem/chains";
import { privateKeyToAccount } from "viem/accounts";
import { type Hex } from "viem";
import artifact from "../artifacts/contracts/HashVault.sol/HashVault.json";
import { buildVault, hashPayload, randomAddress, randomMasterSeed, signPrepare, finalDrainPayload,
  MIN_CHAIN_STEPS, MIN_P_STEPS, type Generation } from "../lib/hash-chain";
import { Tip } from "./components/Tooltip";
import { LearnPanel } from "./components/LearnPanel";

const abi = artifact.abi as any;
const bytecode = artifact.bytecode as `0x${string}`;
const RPC = "http://127.0.0.1:8545";
// Hardhat account #1 (attacker). Account #0 is the deployer/owner.
const ATTACKER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const ACCOUNT1 = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const STORE = "hcv3.vault";

export default function Page() {
  const [wallet, setWallet] = useState<any>(null);
  const [pub, setPub] = useState<any>(null);
  const [account, setAccount] = useState<`0x${string}` | null>(null);
  const [chainId, setChainId] = useState(31337);
  const [addr, setAddr] = useState<`0x${string}` | "">();

  const [master, setMaster] = useState<Hex | "">("");
  const [generations, setGenerations] = useState<Generation[]>([]);
  const [admin, setAdmin] = useState<Hex[]>([]);

  const [generation, setGeneration] = useState(0);
  const [prepIdx, setPrepIdx] = useState(0);
  const [makeIdx, setMakeIdx] = useState(0);
  const [rearmIdx, setRearmIdx] = useState(0);
  const [prepMax, setPrepMax] = useState(0);
  const [makeMax, setMakeMax] = useState(0);
  const [rearmMax, setRearmMax] = useState(0);
  const [payloadHash, setPayloadHash] = useState<string>("");
  const [lastAmount, setLastAmount] = useState<bigint>(0n);
  const [bal, setBal] = useState<bigint>(0n);

  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("0.01");
  const [prepLen, setPrepLen] = useState(MIN_P_STEPS);
  const [makeLen, setMakeLen] = useState(MIN_CHAIN_STEPS);
  const [rearms, setRearms] = useState(MIN_CHAIN_STEPS);
  const [lastTo, setLastTo] = useState("");
  const [committed, setCommitted] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const chain = chainId === 11155111 ? sepolia : hardhat;
  const log = (s: string) => setLogs((l) => [`${new Date().toLocaleTimeString()}  ${s}`, ...l].slice(0, 60));
  const gen = generation >= 1 ? generations[generation - 1] : undefined;
  const finalGen = generation >= 1 && rearmIdx >= rearmMax;

  async function connect() {
    const eth = (window as any).ethereum;
    if (!eth) return log("no injected wallet");
    const w = createWalletClient({ transport: custom(eth) });
    const [a] = await w.requestAddresses();
    setWallet(w); setPub(createPublicClient({ transport: custom(eth) }));
    setAccount(a); setChainId(await w.getChainId()); log(`connected ${a}`);
  }

  async function refresh(a: string) {
    if (!pub || !a) return;
    try {
      const [g, pi, mi, ri, pm, mm, rm, nth, co, b] = await Promise.all([
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "generation" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "prepIdx" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "makeIdx" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "rearmIdx" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "prepMax" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "makeMax" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "rearmMax" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "nextPayloadHash" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "committed" }),
        pub.readContract({ address: a as `0x${string}`, abi, functionName: "vaultBalance" }),
        //pub.getBalance({ address: a as `0x${string}` }),
      ]);
      setGeneration(Number(g)); setPrepIdx(Number(pi)); setMakeIdx(Number(mi)); setRearmIdx(Number(ri));
      setPrepMax(Number(pm)); setMakeMax(Number(mm)); setRearmMax(Number(rm));
      setPayloadHash(nth); setCommitted(co); setBal(b);
    } catch (e: any) { log(`refresh: ${e.shortMessage ?? e.message}`); }
  }
  useEffect(() => { if (addr) refresh(addr); }, [addr, pub, logs.length]);

  useEffect(() => {
    const raw = localStorage.getItem(STORE);
    if (!raw) return;
    try {
      const v = JSON.parse(raw);
      if (v.addr) setAddr(v.addr);
      setMaster(v.master); setPrepLen(v.prepLen); setMakeLen(v.makeLen); setRearms(v.rearms);
      setGenerations(v.generations); setAdmin(v.admin);
    } catch { /* ignore */ }
  }, []);

  async function deploy() {
    if (!wallet || !account) return;
    setBusy(true);
    try {
      const h = await wallet.deployContract({ abi, bytecode, args: [], account, chain });
      const r = await pub.waitForTransactionReceipt({ hash: h });
      setAddr(r.contractAddress!);
      setMaster(""); setGenerations([]); setAdmin([]); localStorage.removeItem(STORE);
      log(`deployed ${r.contractAddress}`);
    } catch (e: any) { log(`deploy: ${e.shortMessage ?? e.message}`); }
    setBusy(false);
  }

  function makeChains() {
    if (!addr) return log("deploy first");
    const nP = Math.max(prepLen, MIN_P_STEPS);
    const nM = Math.max(makeLen, MIN_CHAIN_STEPS);
    const nR = Math.max(rearms, MIN_CHAIN_STEPS);
    const m = randomMasterSeed();
    const { generations: gens, admin: adm } = buildVault(m, BigInt(chainId), addr as `0x${string}`, {
      rearms: nR, nP, nM,
    });
    setMaster(m); 
    setGenerations(gens); 
    setAdmin(adm);
    localStorage.setItem(STORE, JSON.stringify({ addr, master: m, prepLen, makeLen, rearms, generations: gens, admin: adm }));
    log(`built ${rearms + 1} generations · ${prepLen}P/${makeLen}M each`);
  }

  async function arm() {
    if (!wallet || !generations[0] || !addr) return;
    setBusy(true);
    try {
      const h = await wallet.writeContract({
        address: addr as `0x${string}`, abi, functionName: "arm",
        args: [generations[0].gateP, generations[0].gateM, admin[0], prepLen, makeLen, rearms], account, chain,
      });
      await pub.waitForTransactionReceipt({ hash: h }); log("armed gen 1"); await refresh(addr);
    } catch (e: any) { log(`arm: ${e.shortMessage ?? e.message}`); }
    setBusy(false);
  }

  async function prepare(asAttacker = false) {
    if (!gen) return log("build chains first");
    const w = gen.P[prepIdx + 1];
    if (!w) return log("no prepare element left");
    let target = asAttacker ? randomAddress() : (to as `0x${string}`);
    let amt = asAttacker ? parseEther("999") : parseEther(amount);
    let currentPayloadHash = hashPayload(target, amt);
    setBusy(true);
    try {
      let h: `0x${string}` = '0x';
      if (asAttacker) {
        const acct = privateKeyToAccount(ATTACKER_KEY as `0x${string}`);
        const aw = createWalletClient({ account: acct, chain, transport: http(RPC) });
        h = await aw.writeContract({
          address: addr as `0x${string}`, abi, functionName: "preparePayment", args: [currentPayloadHash, w],
        });
      } else if (finalGen) {
        target = to as `0x${string}`; 
        amt = bal;
        currentPayloadHash = finalDrainPayload(bal, target, addr as `0x${string}`);
      } else {
        h = await wallet.writeContract({
          address: addr as `0x${string}`, abi, functionName: "preparePayment", args: [currentPayloadHash, w], account, chain,
        });
      }
      await pub.waitForTransactionReceipt({ hash: h });
      await refresh(addr!);
      if (!asAttacker) { setLastTo(target); setLastAmount(amt); log(`prepared -> ${target}`); }
      else log(`attacker prepare -> ${target}`);
    } catch (e: any) { log(`${asAttacker ? "attacker " : ""}prepare reverted: ${e.shortMessage ?? e.message}`); }
    setBusy(false);
  }
  
  async function prepareGasless() {
    if (!gen || !wallet || !addr) return;
    const w = gen.P[prepIdx + 1];
    if (!w) return log("no prepare element left");
    let target: `0x${string}`, amt: bigint, ph: Hex;
    try {
      target = to as `0x${string}`;
      if (finalGen) { amt = bal; ph = finalDrainPayload(bal, target, addr as `0x${string}`); }
      else { amt = parseEther(amount); ph = hashPayload(target, amt); }
    } catch (e: any) { return log(e.message); }
    setBusy(true);
    try {
      const sig = await signPrepare(wallet, account!, BigInt(chainId), addr as `0x${string}`, ph, w);
      const relayer = createWalletClient({
        account: privateKeyToAccount(ACCOUNT1 as `0x${string}`), chain, transport: http(RPC),
      });
      const h = await relayer.writeContract({
        address: addr as `0x${string}`, abi, functionName: "preparePaymentWithSig", args: [ph, w, sig],
      });
      await pub.waitForTransactionReceipt({ hash: h });
      await refresh(addr);
      setLastTo(target); setLastAmount(amt);
      log(`gasless prepare via relayer -> ${relayer.account.address}`);
    } catch (e: any) { log(`gasless prepare: ${e.shortMessage ?? e.message}`); }
    setBusy(false);
  }

  async function make() {
    if (!gen) return;
    const w = gen.M[makeIdx + 1];
    if (!w) return log("no make element left");
    setBusy(true);
    try {
      const h = await wallet.writeContract({
        address: addr as `0x${string}`, abi, functionName: "makePayment", args: [lastTo as `0x${string}`, lastAmount, w], account, chain,
      });
      await pub.waitForTransactionReceipt({ hash: h });
      log(`made -> ${lastTo} · ${lastAmount}`);
      await refresh(addr!);
      setLastTo(""); setLastAmount(0n);
    } catch (e: any) { log(`make reverted: ${e.shortMessage ?? e.message}`); }
    setBusy(false);
  }

  async function rearm() {
    const next = generations[generation];
    const w = admin[rearmIdx + 1];
    if (!next || !w) return log("no rearm left");
    setBusy(true);
    try {
      const h = await wallet.writeContract({
        address: addr as `0x${string}`, abi, functionName: "rearm",
        args: [next.gateP, next.gateM, prepLen, makeLen, w], account, chain,
      });
      await pub.waitForTransactionReceipt({ hash: h });
      log(`rearmed -> gen ${generation + 1}`); await refresh(addr!);
    } catch (e: any) { log(`rearm reverted: ${e.shortMessage ?? e.message}`); }
    setBusy(false);
  }

  const expectedHash = committed && lastTo && lastAmount > 0n
    ? hashPayload(lastTo as `0x${string}`, lastAmount)
    : "";
  const untouchable = !!expectedHash && !!payloadHash && expectedHash.toLowerCase() === payloadHash.toLowerCase();

  return (
    <div className="sheet">
      <header className="masthead">
        <p className="kicker">Working paper · prototype 3 · unaudited</p>
        <h1>Hash-Chain Vault</h1>
        <p className="lede">
          A vault whose money path is gated by one-time hash preimages rather than ECDSA
          recovery. Two independent chains per generation — one owner-gated prepare chain,
          one permissionless make chain — plus a separate re-arm chain that survives a broken
          key. A composition of PayWord, S/KEY and commit-reveal, built for study.
        </p>
        <dl className="meta">
          <div><dt>Settlement gate</dt><dd>hash preimage · 2²⁵⁶</dd></div>
          <div><dt>On money path</dt><dd>no ecrecover</dd></div>
          <div><dt>Network</dt><dd>hardhat 31337 / sepolia</dd></div>
          <div><dt>Status</dt><dd className="meta-warn">not audited</dd></div>
        </dl>
      </header>

      <div className="grid">
        <main className="col-work">
          <section className="step">
            <div className="step-head">
              <span className="step-num">01</span>
              <h2>Connect wallet</h2>
            </div>
            <p className="step-desc">
              Requests accounts from the injected provider and builds the viem wallet and
              public clients around it. The connected account is the one that deploys, so it
              becomes the immutable <code>owner</code> — <code>arm</code>,
              <code>preparePayment</code> and <code>rearm</code> all check{" "}
              <code>msg.sender == owner</code>.
            </p>
            <div className="panel">
              <button className="btn" onClick={connect} disabled={!!account}>
                {account ? "Connected" : "Connect — owner is the deployer"}
              </button>
              {account && <p className="addr">{account} · chain {chainId}</p>}
            </div>
          </section>

          <section className="step">
            <div className="step-head">
              <span className="step-num">02</span>
              <h2>Deploy, size, derive, arm</h2>
            </div>
            <p className="step-desc">
              <code>deploy</code> creates a fresh <code>HashVault</code>; its constructor
              immutably binds <code>owner</code> and a domain separator over chain id, address
              and tag. <code>makeChains</code> derives one master seed and builds every
              generation in the browser — the P, M and R chains, each hashed backward to a
              single gate. <code>arm</code> writes generation 1's gates and maxima on-chain
              exactly once. <code>fund</code> pushes ETH in; deposits are frozen on the final
              generation.
            </p>
            <div className="panel">
              <div className="btn-row">
                <button className="btn" onClick={deploy} disabled={!account || busy}>Deploy vault</button>
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setAddr(""); setMaster(""); setGenerations([]); setAdmin([]);
                    setLastTo(""); setLastAmount(0n); localStorage.removeItem(STORE);
                  }}
                  disabled={busy}
                >
                  Reset
                </button>
              </div>
              {addr && <p className="addr">vault {addr}</p>}

              <p className="rule-label" style={{ marginTop: "1.1rem" }}>Chain sizing</p>
              <div className="field-row">
                <div className="field">
                  <label htmlFor="prepLen">
                    <Tip text="Number of prepare elements. Size at 2–3× the payment count so a poisoning attempt burns a spare instead of wedging the vault.">
                      prepare length
                    </Tip>
                  </label>
                  <input id="prepLen" type="number" min={MIN_P_STEPS} value={prepLen}
                    onChange={(e) => setPrepLen(Number(e.target.value))} />
                </div>
                <div className="field">
                  <label htmlFor="makeLen">
                    <Tip text="Number of make elements. Exactly one per payment — the make chain settles precisely, so it is never over-provisioned.">
                      make length
                    </Tip>
                  </label>
                  <input id="makeLen" type="number" min={MIN_CHAIN_STEPS} value={makeLen}
                    onChange={(e) => setMakeLen(Number(e.target.value))} />
                </div>
                <div className="field">
                  <label htmlFor="rearms">
                    <Tip text="How many times the vault may roll to a fresh generation before it must be migrated. Fixed at deployment — the re-arm chain cannot be extended.">
                      re-arms
                    </Tip>
                  </label>
                  <input id="rearms" type="number" min={MIN_CHAIN_STEPS} value={rearms}
                    onChange={(e) => setRearms(Number(e.target.value))} />
                </div>
              </div>

              <div className="btn-row">
                <button className="btn btn-ghost" onClick={makeChains} disabled={!addr || busy}>Derive chains</button>
                <button className="btn" onClick={arm} disabled={!generations[0] || busy || generation !== 0}>Arm</button>
                <button
                  className="btn btn-ghost"
                  onClick={async () => {
                    if (!wallet) return;
                    setBusy(true);
                    try {
                      const h = await wallet.sendTransaction({ to: addr as `0x${string}`, value: parseEther("0.1"), account, chain });
                      await pub.waitForTransactionReceipt({ hash: h }); log("funded 0.1");
                    } catch (e: any) { log(e.shortMessage ?? e.message); }
                    setBusy(false);
                  }}
                  disabled={!addr || busy}
                >
                  Fund 0.1 ETH
                </button>
              </div>

              {master && (
                <p className="addr">
                  master {master.slice(0, 12)}…{master.slice(-8)}{" "}
                  <button
                    className="btn btn-ghost"
                    style={{ padding: ".2rem .5rem", fontSize: ".68rem" }}
                    onClick={() => { navigator.clipboard.writeText(master); log("master copied"); }}
                  >
                    copy
                  </button>
                </p>
              )}

              <p className="rule-label">Vault lifecycle</p>
              <div className="state">
                <div className="state-row"><span>generation</span><span>{generation}</span></div>
                <div className="state-row"><span>re-arms used</span><span>{rearmIdx} / {rearmMax}</span></div>
              </div>
              <button
                className="btn btn-ghost"
                onClick={rearm}
                disabled={busy || generation === 0 || rearmIdx >= rearmMax || !generations[generation]}
              >
                Re-arm to next generation
              </button>
              <p className="note">
                <b>rearm</b> is permissionless and checks the next R element. The next gates and limits
                are hashed <em>into</em> that check, so a front-runner replaying the secret must
                carry the same gates or revert. It also resets both indices and clears any
                pending note.
              </p>
            </div>
          </section>

          <section className="step">
            <div className="step-head">
              <span className="step-num">03</span>
              <h2>Prepare</h2>
            </div>
            <p className="step-desc">
              <code>preparePayment(payloadHash, w)</code> advances the prepare chain and stores{" "}
              <code>keccak(to, amount)</code> as <code>nextPayloadHash</code>. Overwriting a
              pending note is legal and is the recovery path: a poisoned commitment dies the
              moment the owner prepares again with the next p element.
            </p>
            <div className="panel">
              <div className="field">
                <label htmlFor="to">
                  <Tip text="Recipient. Hashed together with the amount into the commitment, so it cannot be swapped between prepare and make.">
                    to
                  </Tip>
                </label>
                <input id="to" value={to} onChange={(e) => setTo(e.target.value)}
                  placeholder="0x…" spellCheck={false} autoComplete="off" />
              </div>
              <div className="field">
                <label htmlFor="amount">
                  <Tip text="Amount in ETH, committed alongside the recipient. The make must reveal exactly this pair.">
                    amount (ETH)
                  </Tip>
                </label>
                <input id="amount" value={amount} onChange={(e) => setAmount(e.target.value)}
                  inputMode="decimal" spellCheck={false} autoComplete="off" />
              </div>
              <div className="btn-row">
                <button className="btn" onClick={() => prepare(false)} disabled={busy || !addr || !gen}>Prepare</button>
                <button className="btn btn-ghost" onClick={prepareGasless} disabled={busy || !addr || !gen}>
                  Prepare gasless (relayer)
                </button>
                {/*
                <button className="btn btn-ghost" onClick={() => prepare(true)} disabled={busy || !addr || !gen}>
                  Prepare as attacker (#1)
                </button>
                */}
              </div>
              {/*
              <p className="note">
                <b>Attacker path.</b> Submitted from Hardhat account #1 with a random
                recipient and 999 ETH. It reverts at the <code>msg.sender</code> check before
                the hash is even evaluated — a copied p element is inert from the wrong
                address.
              </p>
              */}
              <p className="note">
                <b>Relayer path.</b> Signed by owner and submitted from Hardhat account #2. 
                It helps vault owner to call <code>prepare</code> after an attacker
                sweep the ETH for the gas. It is as safe as calling prepare.
              </p>
            </div>
          </section>

          <section className="step">
            <div className="step-head">
              <span className="step-num">04</span>
              <h2>Make — permissionless</h2>
            </div>
            <p className="step-desc">
              <code>makePayment(to, amount, w)</code> is callable by anyone holding the next m
              element. It recomputes <code>keccak(to, amount)</code>, compares it to the stored
              commitment, advances the make chain, then transfers. Once a prepare has landed the
              gate has moved, so the payload is frozen for everyone except the owner.
            </p>
            <div className="panel">
              <div className="state">
                <div className="state-row"><span>balance</span><span>{formatEther(bal)} ETH</span></div>
                <div className="state-row"><span>prepare idx</span><span>{prepIdx} / {prepMax}</span></div>
                <div className="state-row"><span>make idx</span><span>{makeIdx} / {makeMax}</span></div>
                <div className="state-row">
                  <span>committed amount</span>
                  <span>{lastAmount > 0n ? `${formatEther(lastAmount)} ETH` : "—"}</span>
                </div>
                <div className="state-row">
                  <span>commitment</span>
                  <span>
                    {lastAmount === 0n ? (
                      <span className="badge badge-idle">none</span>
                    ) : untouchable ? (
                      <span className="badge badge-ok">matches intent</span>
                    ) : (
                      <span className="badge badge-err">mismatch — re-prepare</span>
                    )}
                  </span>
                </div>
              </div>
              <button className="btn" onClick={make} disabled={busy || !committed || !untouchable}>
                Make to last prepared
              </button>
              <p className="note">
                <b>Why untouchable.</b> A landed prepare has already advanced the prepare gate.
                Nobody without the next p element can replace <code>nextPayloadHash</code>, so
                the make pays exactly what was committed — or reverts.
              </p>
            </div>
          </section>

          <section className="step">
            <div className="step-head">
              <span className="step-num">05</span>
              <h2>Event log</h2>
            </div>
            <p className="step-desc">
              Newest first, capped at 60 lines. Every call, receipt, revert and copy action is
              recorded with a local timestamp.
            </p>
            <div className="panel">
              <div className="console" role="log" aria-live="polite" aria-label="Event log">
                {logs.map((l, i) => <div key={i}>{l}</div>)}
              </div>
            </div>
          </section>
        </main>

        <LearnPanel />
      </div>
    </div>
  );
}
