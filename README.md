<p align="center">
  <img src="docs/logo.svg" width="72" alt="Haven Ledger logo" />
</p>
<h1 align="center">Haven Ledger</h1>
<p align="center"><strong>One hybrid-signed QoreChain transaction runs Native → EVM → Native: the payout, its Native receipt and a bank send in the same transaction all land, or none of them do.</strong></p>
<p align="center">
  <a href="https://build.qorechain.io/p/haven-ledger"><img src="https://build.qorechain.io/badge/haven-ledger.svg" alt="Built on QoreChain" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache--2.0-blue" alt="Licence: Apache-2.0" /></a>
  <a href="https://github.com/datharnu/haven-ledger/actions/workflows/test.yml"><img src="https://github.com/datharnu/haven-ledger/actions/workflows/test.yml/badge.svg" alt="CI" /></a>
  <img src="https://img.shields.io/badge/network-qorechain--diana%20testnet-6fa8dc" alt="Network: qorechain-diana testnet" />
</p>
<p align="center"><a href="https://drive.google.com/file/d/12xlVsZfchazik2ovnh4zzk7lRcSDbljT/view">Demo video (2:56)</a> · <a href="https://haven-ledger-nine.vercel.app">Live demo</a> · <a href="https://haven-ledger-nine.vercel.app/verify">Verify everything (no wallet)</a> · <a href="https://haven-ledger-nine.vercel.app/verify#steal">Try to steal it</a> · <a href="#judge-it-in-5-minutes">Check it in 2 minutes</a> · <a href="#proof-table">Proof table</a></p>

<p align="center">
  <a href="https://drive.google.com/file/d/12xlVsZfchazik2ovnh4zzk7lRcSDbljT/view"><img src="docs/video-cover.jpg" width="880" alt="Watch the Haven Ledger demo" /></a>
  <br />
  <sub><a href="https://drive.google.com/file/d/12xlVsZfchazik2ovnh4zzk7lRcSDbljT/view">▶ Watch demo (2:56)</a></sub>
</p>

**One Native transaction, two Cross-VM hops, one outcome.** The payer signs a single Native transaction with its secp256k1 key **and** its registered ML-DSA-87 key (`PQCHybridSignature`). Its `MsgCrossVMCall` runs `HavenLedgerQor.pay` on the EVM (hop 1, Native → EVM); inside, the ledger checks the payer's ML-DSA-87 payout signature (`pqcVerify`), writes a receipt into the governance-approved Native CosmWasm contract `qday-receipts` through the bridge precompile `0x…0901` (hop 2, EVM → Native), and pays QOR into the payee's Native bank balance. No relayer, no EVM window, no EVM transaction. A bank `MsgSend` can ride in the same transaction, and the chain undoes it when the call fails: native call 3 ([`39368BFD…`](#proof-table)) kept a 0.5 QOR send and a 0.2 QOR payout together, while native call 4 ([`7030605B…`](#proof-table)) hit `InsufficientBalance` *after* its receipt was written, and the chain undid the receipt, the payout **and** the 0.5 QOR send.

Credit where due: Mentari, another Cross-VM entry, found the Native → EVM direction first (a native call that reaches `0x…0901`, and a bank send plus call in one Native transaction). Haven Ledger drives its unchanged production `pay` this way; `pay` never trusted `msg.sender`, so no contract change was needed.

The same ledgers also show:

- **Receipts no key can forge.** Every receipt is authored by the ledger's own `qor1` address, derived on chain from its EVM address (`Bech32.sol`). It belongs to contract code, so the payer, the payee and the relayer cannot write as it; a reader keeps only receipts with that `sender`, and that list *is* the payout list.
- **The EVM-originated path, with rollback proven both ways.** A relayed EVM `pay` writes the receipt in the same call; a Native refusal reverted the whole EVM payout, and an EVM failure undid a receipt that had already been written. Both are natural failures of the production contract, broadcast live, not mocks.
- **QOR payouts move the Native bank balance.** `HavenLedgerQor` pays QOR, the chain's bank coin, so one transaction changes two Native facts: the payee's x/bank balance and the receipt.

### What one QoreChain transaction can do here

| One transaction | What happened on `qorechain-diana` | Hash ([Proof table](#proof-table)) |
| --- | --- | --- |
| Native 2-hop pay (native call 1) | Landed: payee bank +100,000 uqor and receipt #82 by the ledger's `qor1`, block 11028651 | [`341B2B16…`](#proof-table) |
| Same call, a note `qday-receipts` refuses (native call 2) | Whole Native transaction refused (code 14): no receipt, balances +0, nonce unchanged; only the fee paid | [`845938AA…`](#proof-table) |
| Bank `MsgSend` 0.5 QOR + pay 0.2 QOR (native call 3) | Both kept: receipt #83, ledger bank +300,000 uqor, payee +200,000, block 11028678 | [`39368BFD…`](#proof-table) |
| Bank `MsgSend` 0.5 QOR + over-balance pay 10 QOR (native call 4) | Receipt written, then `InsufficientBalance`: receipt, payout **and** bank send all undone, block 11028689 | [`7030605B…`](#proof-table) |
| EVM-originated pay + receipt (fUSD and QOR Scene 1) | 0.1 fUSD with receipt #4; 1 QOR (payee bank +1,000,000 uqor) with receipt #11 | [`0x915c5f80…`](#proof-table), [`0xc41d45e3…`](#proof-table) |
| Native refusal undoes the EVM payout (Scene 2) | `qday-receipts` refused a >140-character note; whole EVM call reverted, 0 fUSD moved, count stayed 4 | [`0xe30358d2…`](#proof-table) |
| EVM failure undoes a written receipt (fUSD and QOR Scene 3) | Short balance after the receipt was written; the receipt was undone, counts stayed 4 and 11 | [`0x5fa5d1bc…`](#proof-table), [`0x73bc7724…`](#proof-table) |

**Who it's for.** A payer paying a contractor or grantee, and an auditor or Cosmos-side app that reads the payment trail on the Native side without trusting the payer, the relayer or an indexer. Funds leave a ledger only for the payee or the payer named at creation, only with a fresh ML-DSA-87 signature from the payer.

<a id="shared-deployer"></a>**Shared deployer.** `spike` (`qor143f0…du9fl`) deploys and relays for all four Haven entries (Courier, Haven Escrow, Haven Ledger, Steward), so project-page badges proven by its transactions do not by themselves mean this project uses that feature; the native calls above are signed by the payer's own account (`qor1fw43…z4q`), not by `spike`.

<a id="judge-it-in-5-minutes"></a>

## Check it in 2 minutes

> 1. **Browser, no wallet:** open [haven-ledger-nine.vercel.app/verify](https://haven-ledger-nine.vercel.app/verify) and press **Verify everything** (23 live checks: 7 fUSD scenes, 6 QOR scenes, the 4 native calls, 5 steal attempts, the spoofed receipt). Then attack it on [/verify#steal](https://haven-ledger-nine.vercel.app/verify#steal): forged, replayed and re-targeted ML-DSA-87 signatures, simulated with `eth_call` from a keyless address, each refused by the contract next to a control that succeeds.
> 2. **From a clone, no keys:** `npm ci && npm run evidence` prints **51 passed, 0 failed**; `npm run reconcile` prints **2 matched** (fUSD) and **4 matched** (QOR), **0 mismatched** (both 1 December 2026; [Run locally](#run-locally)).
> 3. **By hand:** open any row of the [Proof table](#proof-table) in the explorer or as JSON.
>
> The longer path (offline tests, the Native calls tab, reconciliation details): [docs/EVIDENCE.md › Full judging path](docs/EVIDENCE.md#full-judging-path).

<a id="cross-vm-evidence-for-the-manual-check"></a>

## Proof table

The fest's automatic checker marks Cross-VM only for a native `MsgCrossVMCall` signed by a listed address. The four **Native → EVM → Native** rows are exactly that, signed by the listed payer `qor1fw43…z4q` itself ([how it works](#how-it-works)); the EVM → Native rows (an EVM contract calling the bridge precompile `0x…0901`) are checked by hand. Everything is on `qorechain-diana` (EVM chain ID 9800); every other hash is in [docs/EVIDENCE.md](docs/EVIDENCE.md).

**How to open these.** The explorer starts on mainnet: if a link says "Transaction not found", press **Testnet** once in its header. **JSON** links read the Diana REST API directly. An EVM (`0x…`) transaction's **explorer** link opens its Cosmos carrier (a different hash holding one `MsgEthereumTx`). A reverted EVM call still shows "success" there because its fee was paid; the refusal is `"ethereumTxFailed": "execution reverted"` in the JSON (status `0x0` in `npm run evidence`). In a successful payout's JSON the Native write is the `wasm` event (`action: record`, receipt `id`, `sender` = the ledger's `qor1`) beside `crossvm_request` / `crossvm_response`.

| What it proves | Full hash or address | Open |
| --- | --- | --- |
| `HavenLedger` (fUSD) deployed; its Native name `qor1fdhya5x2lxyecp7fjgk7kzu95fgyu6gcs40yzu` is the only receipt `sender` a reader accepts | address `0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918`<br>deploy `0xe13ba27c1ef83f18c1e1afb237447d2075d2c23bf666022c31463ecd261edac4` | address [explorer](https://explore.qore.network/address/0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918) · [JSON](https://api-testnet.qore.host/cosmos/evm/vm/v1/account/0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918)<br>deploy [explorer](https://explore.qore.network/tx/C5D4DA48F498F816D44E7D2604CB46C23F447AEB1573DF1B1B0D6C61948A418D) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xe13ba27c1ef83f18c1e1afb237447d2075d2c23bf666022c31463ecd261edac4%27) |
| `HavenLedgerQor` (native QOR) deployed; Native name `qor1ppccpwq0x442ldmjkzgl5l89cqm8tyvm3recw3` | address `0x087180B80f356AAFB772b091fa7CE5C03675919b`<br>deploy `0xf26aac931240f1b1d2890bf19e33fcd5f37f26c4778294fc515204dc27bbcffe` | address [explorer](https://explore.qore.network/address/0x087180B80f356AAFB772b091fa7CE5C03675919b) · [JSON](https://api-testnet.qore.host/cosmos/evm/vm/v1/account/0x087180B80f356AAFB772b091fa7CE5C03675919b)<br>deploy [explorer](https://explore.qore.network/tx/DEE8B79E44C9A091A77612F2FDF30395FC0CFE519CA9715D389511D67E135DBB) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xf26aac931240f1b1d2890bf19e33fcd5f37f26c4778294fc515204dc27bbcffe%27) |
| Governance-approved `qday-receipts`: code id 865, label `qday-receipts-w3`, in `bridge_allowed_targets` | `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` | [contract JSON](https://api-testnet.qore.host/cosmwasm/wasm/v1/contract/qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8) · [bridge allowlist JSON](https://api-testnet.qore.host/qorechain/crossvm/v1/params) |
| **Native → EVM → Native, landed (native call 1).** Payer's hybrid-signed `MsgCrossVMCall` → `HavenLedgerQor.pay` 0.1 QOR → receipt #82 via `0x…0901`; payee bank +100,000 uqor; block 11028651 | `341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE` | [explorer](https://explore.qore.network/tx/341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE) |
| **Native → EVM → Native, rolled back (native call 2).** 60-character memo refused by `qday-receipts`; block 11028668 refused the whole transaction (code 14); nonce stayed 3, no receipt, bank +0; only the 390,000 uqor fee paid | `845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19` | [explorer](https://explore.qore.network/tx/845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19) |
| **Bank send + call, landed (native call 3).** `MsgSend` 0.5 QOR → ledger and pay 0.2 QOR, both kept in block 11028678: receipt #83, ledger bank +300,000 uqor, payee +200,000 | `39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D` | [explorer](https://explore.qore.network/tx/39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D) |
| **Bank send + call, rolled back (native call 4).** `MsgSend` 0.5 QOR + pay 10 QOR: `InsufficientBalance` after the receipt was written; block 11028689 refused it (code 14): receipt **and bank send** undone, nonce stayed 4 | `7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629` | [explorer](https://explore.qore.network/tx/7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629) |
| **EVM → Native, landed (fUSD Scene 1).** 0.1 fUSD paid and receipt #4 by the ledger's `qor1`, same tx, block 10543960 | `0x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3` | [explorer](https://explore.qore.network/tx/F83F252249DEF6743815A166B93CF433A5A90AFFA63EDD15604AAC669C196747) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3%27) |
| **EVM → Native, landed (QOR Scene 1).** 1 QOR paid (payee bank +1,000,000 uqor) and receipt #11, same tx, block 10611180 | `0xc41d45e30ce0cd081351aaefe6b50a494c40fd1b2a38b7cc44cbf88c0af0aa3e` | [explorer](https://explore.qore.network/tx/B8921C4CACD2292C6CAABEF86606F41EC706FB30AA292017850929579EDA1C97) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xc41d45e30ce0cd081351aaefe6b50a494c40fd1b2a38b7cc44cbf88c0af0aa3e%27) |
| **Native refusal undoes EVM (Scene 2).** Note over 140 characters refused by `qday-receipts`; whole EVM call reverted, 0 fUSD moved, count stayed 4 | `0xe30358d24980be8452ba43259b3427f31365fda9b3412d1fcba738aa98e5c0ed` | [explorer](https://explore.qore.network/tx/9611A13923174574889B4A92E1A09322E66670D1D47F4448313FE8834558F175) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xe30358d24980be8452ba43259b3427f31365fda9b3412d1fcba738aa98e5c0ed%27) |
| **EVM failure undoes the receipt (Scene 3).** `ERC20InsufficientBalance` (5,000,000 vs 900,000) after the receipt was written; count stayed 4 | `0x5fa5d1bcab4e0fc6282fd9b823eae62c66bd64782708ea06869d04b41d087d4f` | [explorer](https://explore.qore.network/tx/11E068A87683C83BC445D7A09265D99AE7007A102362EAD4FC4117A057B6854D) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270x5fa5d1bcab4e0fc6282fd9b823eae62c66bd64782708ea06869d04b41d087d4f%27) |
| **EVM failure undoes the receipt (QOR Scene 3).** `InsufficientBalance` (10 QOR vs 4); receipt undone, count stayed 11, payee bank unchanged | `0x73bc77241f860c4d809f9318085a756b181108b8f06b530a3070951fb23c2532` | [explorer](https://explore.qore.network/tx/2CBFF6C5C5C913A187AF266F16ACAFC90ACE797D61615309DCC25440FF728468) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270x73bc77241f860c4d809f9318085a756b181108b8f06b530a3070951fb23c2532%27) |

Junk-signature, replay and refund transactions (fUSD and QOR Scenes 4–6), deploy windows and gas: [docs/EVIDENCE.md](docs/EVIDENCE.md#evidence-fusd-ledger-deploy-fund-and-scenes-22-november-2026).

---

## Contents

[Why Cross-VM](#why-cross-vm-not-a-log) · [How it works](#how-it-works) · [Hardest decision](#hardest-technical-decision) · [Rubric and track](#rubric-and-track-mapping) · [What works today](#what-works-today) · [Known limits](#known-limits) · [Run locally](#run-locally) · [Repository map](#repository-map) · [Testnet addresses](#testnet-addresses) · [Credits](#credits) · [AI disclosure](#ai-disclosure) · [Built during the hackathon](#built-during-the-hackathon) · Long evidence (judging path, every scene and window hash, native call details, test lists, costs): [docs/EVIDENCE.md](docs/EVIDENCE.md)

---

## Why Cross-VM, not a log

Two separate transactions can split: money leaves without a receipt if the second one fails, or a receipt is written for a payout that reverted. Here the payout and the `qday-receipts` write are one call through `0x…0901` (and, on the native path, one Native transaction), so the chain itself enforces both directions: every payout has exactly one receipt from the ledger's `qor1`, and every such receipt is a real payout. Both failure directions were broadcast live ([Rollback proven live](docs/EVIDENCE.md#rollback-proven-live-in-both-directions)).

What a Native-side reader gains: that two-way guarantee; authorship nobody can fake (only the ledger's bytecode writes as its `qor1`, and only inside a signed payout); cross-references both ways (the note carries the payout number and a commitment, the EVM payout stores the receipt id and height); and no EVM needed to read it ([What the Native side gets](docs/EVIDENCE.md#what-the-native-side-gets)).

Honest limit: in the fUSD ledger value moves on the EVM lane and the Native lane carries the record; in the QOR ledger the payee's Native bank balance moves too, but it is still sent by an EVM contract. The only value-holding Native target on the bridge allowlist (the `WDT` CW20) has its whole supply in its creator's wallet, so paying in the bank coin is the closest a contract can get on this testnet.

---

## How it works

```mermaid
flowchart LR
    N[Payer's hybrid-signed Native tx<br/>MsgCrossVMCall] -->|hop 1: Native → EVM| L
    P[Payer ML-DSA-87 sig<br/>relayed by Spike] -->|EVM tx| L[HavenLedger / HavenLedgerQor]
    L -->|pqcVerify 0x...0a01| PQC[QoreChain PQC precompile]
    L -->|hop 2: bridge 0x...0901| NR[qday-receipts Native CosmWasm]
    NR -->|reply: sender == ledger qor1| L
    L -->|fUSD transfer or QOR to bank| TO[Fixed payee or payer]
```

- **Two fixed names, no admin.** The constructor fixes `payer`, `payee`, the token, `qday-receipts`, and the ledger's own Bech32 `qor1` address (`src/Bech32.sol`). No owner, no upgrade, no function that takes a recipient.
- **ML-DSA-87 authorization.** `pay` and `refund` ignore `msg.sender` and verify the payer's fresh ML-DSA-87 signature over chain, contract, signer, action, nonce, deadline, amount and memo via `PqAuth` (`haven-pq-kit`). So the same `pay` works whether Spike relays it or the payer sends a native `MsgCrossVMCall`.
- **Atomic Cross-VM call.** In one call the ledger writes the receipt through `0x…0901`, validates the strict JSON reply (`src/NativeReceipt.sol` refuses a wrong sender, wrong note or unknown field), then moves fUSD or QOR. Any failure undoes all of it; on the native path, the whole Native transaction.
- **Two ledgers.** `HavenLedger` pays fUSD (ERC-20); `HavenLedgerQor` pays QOR in whole uqor, so the payee's bank balance moves by exactly the payout. Separate signed action domains stop cross-ledger replay.

Native call details and pre-broadcast checks: [docs/EVIDENCE.md › Native → EVM → Native](docs/EVIDENCE.md#native--evm--native-the-payers-own-msgcrossvmcall).

---

## Hardest technical decision

Leaving the 140-character note limit exclusively on the Native side instead of duplicating it in Solidity.

Adding a `memo.length <= 140` check in Solidity would have caught long notes before reaching the Cross-VM bridge, hiding whether a Native CosmWasm refusal actually rolls back an EVM token transfer. Letting `qday-receipts` enforce its own 140-character limit lets Scene 2 prove live on testnet that a Native-lane rejection atomically undoes the EVM payout and leaves the receipt count unchanged. The same choice is what makes native call 2 a real Native refusal of a whole Native transaction.

---

## Rubric and track mapping

### Judging rubric (official weights)

The [builder FAQ](https://build.qorechain.io/faq) scores every track on the same five criteria; jurors check the [track requirements](#track-requirements) under them.

| Criterion (weight) | Where to check it | Honest limit |
| --- | --- | --- |
| **Works as described (25%)** | [/verify](https://haven-ledger-nine.vercel.app/verify) → **Verify everything** (23 checks, no wallet) and [/verify#steal](https://haven-ledger-nine.vercel.app/verify#steal). `npm run evidence` **51 passed, 0 failed**; `npm run reconcile` **2 + 4 matched, 0 mismatched**; `forge test` 67, `npm run test:ts` 28, web Vitest 57 passing. [Check it in 2 minutes](#judge-it-in-5-minutes). | Testnet only; the page re-checks recorded transactions rather than sending new ones. 6 of 7 fUSD scenes broadcast; Scene 7 refused in preflight (no hash); Scene 8 skipped by design. |
| **QoreChain tech usage (25%)** | The payer's hybrid-signed `MsgCrossVMCall` into `HavenLedgerQor`, which calls `0x…0901` (two hops, one transaction), with a bank `MsgSend` alongside. EVM bridge calls to `qday-receipts` (on `bridge_allowed_targets`, code 865); QOR payouts move x/bank; `pqcVerify` / `pqcKeyStatus`; hybrid-signed scoped windows; payer key registered with proof of possession (`E8B758F2…`); fUSD via `MsgConvertCoin` (`9ECA49BB…`). | `spike` is shared by all four Haven entries ([Shared deployer](#shared-deployer)). No AMM pools, QoreSeal, smart accounts, MCP or QoreScan (`docs/kits.md`). |
| **PQ correctness (20%)** | Fresh payer ML-DSA-87 signature on every `pay` / `refund` (`PqAuth.authorize` → `pqcVerify`), key status at creation and every call; junk and replayed signatures reverted live (Scenes 4, 5) and on `/verify#steal`; reply checks fuzzed. [`THREAT_MODEL.md`](THREAT_MODEL.md), [call sites](#where-the-pqc-checks-are-for-jurors). | No external audit or QCAI report; Foundry tests mock the precompiles (live behaviour proven on testnet). |
| **Originality (15%)** | One hybrid-signed Native transaction spanning Native → EVM → Native in the production payout path, with a bank send undone by a natural failure after the receipt was written (native call 4); EVM-path rollback proven both ways; receipts authored by a contract-derived `qor1`. | Mentari found the Native → EVM direction first; the target is the shared `qday-receipts`; the EVM call shape follows `workshop-3/02-cross-vm` ([Credits](#credits)). |
| **Clarity, UX, docs (15%)** | [Demo video (2:56)](https://drive.google.com/file/d/12xlVsZfchazik2ovnh4zzk7lRcSDbljT/view) with an unedited live `/verify#steal` recording; [Check it in 2 minutes](#judge-it-in-5-minutes); [docs/EVIDENCE.md](docs/EVIDENCE.md); `docs/SPEC.md`; [Known limits](#known-limits). | Synthetic narration; no explorer source verification. |

### Track requirements

Built for Build Before Q-Day (`https://build.qorechain.io/`), category bounty Cross-VM ("Build an application where an EVM contract atomically calls an approved Native contract"). Deadline: 2 December 2026 at 23:59 UTC.

| Requirement | Where Haven Ledger proves it | Honest limit |
| --- | --- | --- |
| A working EVM-to-Native call to an approved Native contract | Both ledgers call governance-approved `qday-receipts` via `0x…0901` and check the ledger's own `qor1` sender in the reply ([addresses](#evidence-testnet-addresses)). | Existing `qday-receipts`, not a new Native contract (that needs governance). |
| Atomic execution shown on testnet | fUSD Scenes 1 and 6 land; Scenes 2 and 3 roll back from Native and EVM refusals; QOR scenes repeat it with bank balances; native calls 2 and 4 roll back a whole Native transaction ([evidence](docs/EVIDENCE.md#evidence-fusd-ledger-deploy-fund-and-scenes-22-november-2026)). | 6 of 7 fUSD scenes broadcast; Scene 7 refused in preflight (no hash); Scene 8 skipped by design. |
| Public repo, MIT or Apache-2.0 | `https://github.com/datharnu/haven-ledger`, Apache-2.0 (`LICENSE`). | — |
| README, testnet addresses, video (≤ 3 min) | This README ([addresses](#evidence-testnet-addresses), [Proof table](#proof-table)) and [docs/EVIDENCE.md](docs/EVIDENCE.md); [video](https://drive.google.com/file/d/12xlVsZfchazik2ovnh4zzk7lRcSDbljT/view) (2:56). | — |
| Built during the event | First commit `62e1293`, 22 November 2026; how it was written: [`AI_USAGE.md`](AI_USAGE.md), [AI disclosure](#ai-disclosure); libraries in [Credits](#credits). | Reuses the author's own `haven-pq-kit` (credited). |

### Where the PQC checks are (for jurors)

The two Solidity PQC items (`pqcVerify`, `pqcKeyStatus`) are checked by hand, so here is every call site.

| Contract | What the ML-DSA-87 check protects | Call site |
| --- | --- | --- |
| `HavenLedger` (fUSD) | Payer's key status at creation; every `pay`/`refund` needs the payer's fresh signature | [`src/HavenLedger.sol` L83](src/HavenLedger.sol#L83) → `PqAuth.init`; [L148](src/HavenLedger.sol#L148) → `PqAuth.authorize` |
| `HavenLedgerQor` (QOR) | Same, with its own signed actions | [`src/HavenLedgerQor.sol` L93](src/HavenLedgerQor.sol#L93); [L184](src/HavenLedgerQor.sol#L184) |

All ML-DSA-87 checks go through the vendored kit `haven-pq-kit` (git submodule `lib/haven-pq-kit`, pinned at `9fe7ac2`; GitHub shows submodules only as a link, so the lines are linked here):

- Precompile addresses: [`PqAuth.sol` L8–9](https://github.com/datharnu/haven-pq-kit/blob/9fe7ac289f512e39bce6a2d5e31baeb98195519c/src/PqAuth.sol#L8-L9) — `pqcVerify` `0x…0a01`, `pqcKeyStatus` `0x…0a02`.
- `pqcVerify` call: [`PqAuth.verify`, L75–84](https://github.com/datharnu/haven-pq-kit/blob/9fe7ac289f512e39bce6a2d5e31baeb98195519c/src/PqAuth.sol#L75-L84); `pqcKeyStatus` call: [`PqAuth._status`, L95–105](https://github.com/datharnu/haven-pq-kit/blob/9fe7ac289f512e39bce6a2d5e31baeb98195519c/src/PqAuth.sol#L95-L105), used by [`_loadKey`, L86](https://github.com/datharnu/haven-pq-kit/blob/9fe7ac289f512e39bce6a2d5e31baeb98195519c/src/PqAuth.sol#L86) (registered, ML-DSA-87, possession proven, 2,592-byte key; fails closed).
- Single-signer authorization (nonce, deadline, domain-separated message): [`PqAuth.authorize`, L45](https://github.com/datharnu/haven-pq-kit/blob/9fe7ac289f512e39bce6a2d5e31baeb98195519c/src/PqAuth.sol#L45).


---

## What works today

### Observed

- Both ledgers deployed and funded on `qorechain-diana`: `HavenLedger` (fUSD) on 22 November 2026, `HavenLedgerQor` (QOR) on 23 November 2026.
- fUSD ledger: 6 of 7 scenes broadcast on 22 November 2026; Scene 7 refused in preflight (no hash); Scene 8 skipped by design. QOR ledger: 6 scenes on 23 November 2026. The payer's 4 native `MsgCrossVMCall`s on 30 November 2026 (2 landed, 2 rolled back whole).
- Re-checked on 1 December 2026: `npm run evidence` 51 passed, 0 failed; `npm run reconcile` 2 matched (fUSD) and 4 matched (QOR), 0 mismatched, with 84 receipts in the book; `forge test` 67, `npm run test:ts` 28 and the web Vitest 57, all passed.
- CI runs both jobs on every push: `test` (Foundry build and tests, typecheck, TypeScript tests) and `web` (typecheck, unit tests, Playwright smoke at 390px and 1440px). Latest run [`46550528515`](https://github.com/datharnu/haven-ledger/actions/runs/46550528515) (1 December 2026): both passed.
- `/verify` is live (checked 1 December 2026): **Verify everything** over five tabs (fUSD ledger, QOR ledger, Native calls, Try to steal it, Spoofed receipt); deep links such as `/verify#steal` open their tab.
- Changelog: `npm run evidence` grew from 25 checks (22 November 2026) to 47 (23 November, QOR ledger) to 51 (30 November, native calls).

### Deliberately absent

Scene 8 (a window hiding the bridge cannot be previewed, and a broadcast would have paid out for real); integration with Haven Escrow or Steward (standalone); a bytecode-vs-source check in the browser (covered locally by `forge test`).

---

## Known limits

- **Anyone can write to `qday-receipts`** (on 1 December 2026, 78 of its 84 receipts came from other senders). A reader must check `receipt.sender` is the ledger's `qor1`, or a fake receipt fools it. This repo's readers do (`verifyLedgerReceipt`, `src/ts/receipt.ts`; `/verify` shows a spoofed receipt rejected); a third-party reader must do the same.
- **Testnet only:** the bridge `0x…0901`, `qday-receipts` and fUSD exist on `qorechain-diana` only.
- **Value on the Native side:** fUSD moves on the EVM lane only; QOR is sent by an EVM contract ([Why Cross-VM](#why-cross-vm-not-a-log)).
- **Native-call payouts leave no EVM log:** Diana exposes no Ethereum transaction or log for a native `MsgCrossVMCall`, so a log-only indexer undercounts them; `npm run reconcile` reads `payout(i)` and the Native transaction instead.
- **Height equality is observed, not enforced** (EVM block and Native height matched on Scenes 1 and 6).
- `npm run reconcile` reads every receipt and scans `Moved` logs in 10,000-block steps, so it grows with the book and chain height.
- No external audit, no QCAI report, no explorer source verification (compiler settings in `foundry.toml`). Mainnet needs the bridge and a governance-approved receipt contract there.

---

## Run locally

Prerequisites: Node 22 and Foundry (`forge`).

```bash
git clone --recurse-submodules https://github.com/datharnu/haven-ledger
cd haven-ledger
npm ci
forge build && forge test
npm run typecheck && npm run test:ts
npm run evidence      # re-checks all 51 recorded checks: fUSD and QOR ledgers and the native calls (no keys)
npm run reconcile     # matches every receipt to a payout both ways, plus QOR bank changes (no keys)
```

Web app (`http://localhost:3000`):

```bash
cd apps/web
npm ci
npm run dev           # / is the record, /verify runs Verify everything
```

Do not re-run `npm run deploy`, `npm run fund-account`, `npm run fund-ledger`, or `npm run scenes` (finished reports throw `already ran`). `npm run native -- <1-4>` prints its plan and reads the chain only; it signs nothing without `--simulate` or `--broadcast`.

---

## Repository map

| Path | Responsibility |
| --- | --- |
| `src/HavenLedger.sol`, `src/HavenLedgerQor.sol` | Immutable two-name ledgers (fUSD, QOR) calling `PqAuth` (`0x…0a01`) and the bridge (`0x…0901`) atomically |
| `src/NativeReceipt.sol`, `src/Bech32.sol` | Strict `qday-receipts` reply validator; on-chain derivation of the ledger's own `qor1` |
| `src/ts/` | ML-DSA-87 signer, shared vectors, `receipt.ts` (`verifyLedgerReceipt`, `reconcile`), `native-call.ts` (reads and checks a Native `MsgCrossVMCall`) |
| `apps/web/` | Next.js app: `/` record, `/verify` live verifier ([haven-ledger-nine.vercel.app](https://haven-ledger-nine.vercel.app)) |
| `scripts/` | Deploy, fund and scene scripts for both ledgers; `native-calls.ts` (plan by default, `--simulate`, `--broadcast`); `evidence.ts` (51 checks); `reconcile.ts` |
| `deployments/` | Recorded testnet JSON (scenes, native calls, preflight `eth_call`) |
| `test/` | 67 Foundry unit, fuzz, invariant and vector tests |
| `docs/` | [`EVIDENCE.md`](docs/EVIDENCE.md), `SPEC.md`, `kits.md`, `DEMO.md`, `PROJECT_PAGE.md` |

---

<a id="evidence-testnet-addresses"></a>

## Testnet addresses

Network: `qorechain-diana` (EVM chain ID `9800`). Explorer: `https://explore.qore.network`.

| Role / Contract | Address |
| --- | --- |
| `HavenLedger` (fUSD) | `0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918` / `qor1fdhya5x2lxyecp7fjgk7kzu95fgyu6gcs40yzu` |
| `HavenLedgerQor` (native QOR) | `0x087180B80f356AAFB772b091fa7CE5C03675919b` / `qor1ppccpwq0x442ldmjkzgl5l89cqm8tyvm3recw3` |
| Payer | `qor1fw43p6292ljewm7l2hxtu47jd8v66hmkyajz4q` / `0x4bAb10E94557E5976FDf55cCbe57D269d9Ad5f76` |
| Payee | `qor1yfs8uxwhq9ammnu5eeafk3r0387k94fs82n86g` / `0x22607e19d7017bBdCf94Ce7a9B446F89fD62d530` |
| fUSD (ERC-20, 6 decimals) | `0x97143B771D34ddb9130b807b135Ae675A5a963CA` |
| `qday-receipts` (Native CosmWasm, code 865) | `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` |
| Spike (deployer & relayer, not a party) | `qor143f0ghn8slqguwez73087dvq8lqnuuukqdu9fl` / `0xaC52f45E6787c08E3B22f45e7f35803Fc13e7396` |

Payer setup (funding, ML-DSA-87 enrolment with proof of possession) and every deploy, window and scene hash: [docs/EVIDENCE.md](docs/EVIDENCE.md#evidence-fusd-ledger-deploy-fund-and-scenes-22-november-2026).

---

## Credits

From `package.json`, `apps/web/package.json` (versions as resolved in each `package-lock.json`) and `git submodule status`; licences from each package's own `package.json`; transitive dependencies not listed.

- **QoreChain packages:** `@qorechain/sdk` 0.14.0, `@qorechain/evm` 0.14.0, `@qorechain/pqc` 0.2.3 (Apache-2.0); viem 2.47.6 (MIT); `@cosmjs/stargate` 0.39.0 (Apache-2.0).
- **Post-quantum:** `haven-pq-kit` v0.1.0 (Apache-2.0), submodule `lib/haven-pq-kit` at `9fe7ac289f512e39bce6a2d5e31baeb98195519c` and npm `github:datharnu/haven-pq-kit#v0.1.0` ([repository](https://github.com/datharnu/haven-pq-kit)); its `PqAuth` interface follows the public design of [`qore-pq-kit`](https://github.com/Adityaakr/qore-pq-kit) by Adityaakr (Apache-2.0).
- **Contracts:** Foundry, Solidity 0.8.28 (`foundry.toml`: optimizer 200 runs, `via_ir`); `forge-std` v1.17.0 (MIT OR Apache-2.0), submodule at `f3dae6e6ee381f25eb6a246f7da9b85c91a68219` ([repository](https://github.com/foundry-rs/forge-std)).
- **Web app:** Next.js 16.4.6, React and React DOM 19.1.1, Tailwind CSS and `@tailwindcss/postcss` 4.1.17 (MIT); `@fontsource/familjen-grotesk`, `@fontsource/fragment-mono`, `@fontsource/newsreader` 5.3.0 (OFL-1.1).
- **Testing and tooling:** TypeScript 5.6.3 (Apache-2.0), `tsx` 4.19.4, `@types/node` 22.19.1, Vitest 3.2.4 (MIT); in `apps/web`, `@playwright/test` 1.65.1 (Apache-2.0), `@types/react` 19.1.16 and `@types/react-dom` 19.1.9 (MIT).
- **Design references:** the EVM Cross-VM call shape follows QoreChain's [`workshop-3/02-cross-vm`](https://github.com/qorechain/build-before-qday/tree/main/workshop-3/02-cross-vm); the Native target `qday-receipts` is QoreChain's existing governance-approved contract (this repository deploys no Native contract). Mentari, another Cross-VM entry, showed the Native → EVM `MsgCrossVMCall` direction first.
- **Demo video** (not in this repository): Remotion; ElevenLabs synthetic narration; background track "Vastness" from Mixkit ([AI disclosure](#ai-disclosure)).

---

## AI disclosure

The first five commits (`62e1293` to `1773ea3`, 22 November 2026) and the initial docs were written in Cursor with Grok 4.7 under human direction; later README restructuring used Antigravity. From 23 November 2026, Claude Code (Claude Opus) under human direction added the use-case opening, the Native-reader section, `verifyLedgerReceipt`, the spoofed-receipt example, `npm run reconcile` and their tests, and this README's 1 December 2026 restructuring into `docs/EVIDENCE.md`. Human decisions: the single atomic two-name rule, targeting governance-approved `qday-receipts`, keeping the 140-character limit on the Native side, Spike as a zero-authority relayer, no Pool 2 swap, and skipping Scene 8. Commit-by-commit account: [`AI_USAGE.md`](AI_USAGE.md).

The demo video was built in Remotion with Claude Code (Claude Opus 5.5) from the recorded evidence; the human reviewed and approved every script. Narration is a synthetic ElevenLabs voice; the background track is Mixkit's "Vastness". The 30 November 2026 cut adds an unedited, labelled recording of the live `/verify#steal`.

---

## Built during the hackathon

Built during Build Before Q-Day (November 2026; deadline 2 December 2026 at 23:59 UTC). First commit: `62e1293` on 22 November 2026 (`Add the Apache-2.0 license.`). Licence: Apache-2.0 (`LICENSE`). How it was written: [`AI_USAGE.md`](AI_USAGE.md). Open-source libraries, kits and the workshop template are credited in [Credits](#credits).
