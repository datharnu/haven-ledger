# Haven Ledger — evidence

The long evidence behind the [README](../README.md): the full judging path, every recorded testnet hash, the native `MsgCrossVMCall` details, the Foundry test lists, and the design and cost notes. The headings match the sections that used to sit in the README. `npm run evidence` re-checks every hash below on `qorechain-diana` (EVM chain ID `9800`) with no keys (51 passed, 0 failed on 1 December 2026). Addresses: [README › Testnet addresses](../README.md#evidence-testnet-addresses); the main hashes with explorer links: [README › Proof table](../README.md#proof-table).

## Contents

1. [Full judging path](#full-judging-path)
2. [Where each attack or failure stops](#where-each-attack-or-failure-stops)
3. [Rollback proven live, in both directions](#rollback-proven-live-in-both-directions)
4. [Native → EVM → Native: the payer's own `MsgCrossVMCall`](#native--evm--native-the-payers-own-msgcrossvmcall)
5. [What the Native side gets](#what-the-native-side-gets)
6. [Evidence: fUSD ledger deploy, fund, and scenes (22 November 2026)](#evidence-fusd-ledger-deploy-fund-and-scenes-22-november-2026)
7. [Evidence: QOR ledger (23 November 2026)](#evidence-qor-ledger-23-november-2026)
8. [Evidence: Foundry tests, fuzzing, and invariants](#evidence-foundry-tests-fuzzing-and-invariants)
9. [Evidence: design decisions and cost breakdown](#evidence-design-decisions-and-cost-breakdown)

---

## Full judging path

Everything below runs on QoreChain Diana (`qorechain-diana`, EVM chain ID `9800`) using test fUSD and QOR. If the live testnet RPC is unreachable, `/verify` reports `"Could not reach the testnet"` rather than a false pass.

1. **Browser, no wallet.** Open [haven-ledger-nine.vercel.app/verify](https://haven-ledger-nine.vercel.app/verify) and press **Verify everything** to run all 23 checks live: 7 fUSD scenes across EVM and Native CosmWasm, 6 QOR scenes including each payout's Native bank balance change, the payer's 4 native calls, 5 steal attempts, and the spoofed receipt. Each tab keeps its own button (**Verify both lanes**, **Verify the QOR ledger**, **Verify the native calls**).

   *What it can't show:* Scene 7 (an unlisted bridge target) was refused in preflight, so it has no hash to read (the page reports "1 has no hash"); the page re-checks recorded transactions and does not send a new payout; and a third-party reader that skips the receipt's sender check is still exposed.
2. **Try to steal it (live).** On [/verify#steal](https://haven-ledger-nine.vercel.app/verify#steal) each button sends `eth_call` to the public EVM RPC from an address with no key, so nothing is signed or sent, and shows the contract's own revert: a forged ML-DSA-87 signature, a replay of Scene 1's real signature, the same signature with a changed amount or memo, a signature moved between the fUSD and QOR ledgers, and a pay signature sent to `refund`. Each attempt reverts `SignatureInvalid()` (a replay today hits `Expired(deadline)` first). The signatures are read from the Scene 1 transactions on chain, and each attack also runs a control: the exact Scene 1 call, simulated one block before it was mined, succeeds, so the refusals are the contract working, not a dead node. No function takes a recipient: `pay` always pays `payee()` and `refund` always pays `payer()`. An unreachable testnet is reported as such, never as a pass.
3. **One-command hash check from a clone (no keys).**
   ```bash
   git clone --recurse-submodules https://github.com/datharnu/haven-ledger
   cd haven-ledger
   npm ci
   npm run evidence
   ```
   On 1 December 2026 it printed `51 passed, 0 failed` (fUSD ledger, QOR ledger including each QOR payout's Native bank balance change at its height, and the payer's four native `MsgCrossVMCall`s).
4. **Offline tests (no chain, no keys).**
   ```bash
   forge build && forge test
   npm run typecheck && npm run test:ts
   ```
   67 Foundry tests ([list](#evidence-foundry-tests-fuzzing-and-invariants)) and 28 TypeScript tests; `cd apps/web && npm ci && npm run test:unit` runs 57 more for the web verifier (all passed, 1 December 2026).
5. **The payer's native calls.** On `/verify`, open the **Native calls** tab ([/verify#native](https://haven-ledger-nine.vercel.app/verify#native)); **Verify the native calls** re-reads each of the four Native transactions from the browser (messages, hybrid signature, both Cross-VM hops, the payer's ML-DSA-87 signature against `pqcKeyStatus`, the stored payout, the receipt, and the bank balances across its block): 2 landed, 2 rolled back whole.
6. **Receipt ↔ payout reconciliation (no keys).** `npm run reconcile` lists every `qday-receipts` receipt, keeps only those from the ledger's `qor1` address, and matches them both ways against `payout(i)` and the `Moved` events (for a native `MsgCrossVMCall` payout, against its Native transaction). On 1 December 2026 the book held 84 receipts and it printed `2 matched, 0 mismatched, 82 receipts from other senders ignored` (fUSD ledger) and `4 matched, 0 mismatched, 80 receipts from other senders ignored` (QOR ledger; payouts 2 and 3 came from the payer's native calls). The ignored count grows as others use `qday-receipts`.

---

## Where each attack or failure stops

- Native contract rejects a note over 140 characters (Scene 2): `qday-receipts` refuses; the Cross-VM bridge reverts the EVM payout atomically.
- EVM transfer exceeds ledger balance (Scene 3): reverts `ERC20InsufficientBalance`; the Native receipt write rolls back with it.
- Junk signature (Scene 4): reverts `SignatureInvalid` before reaching the bridge.
- Replayed Scene 1 signature (Scene 5): reverts `SignatureInvalid` because the nonce has advanced.
- Unlisted Native bridge target (Scene 7): refused by the bridge in preflight; never broadcast, so no transaction hash exists.
- A native call whose note or balance fails (native calls 2 and 4): the chain refuses the whole Native transaction (code 14, `crossvm`), including a bank `MsgSend` in the same transaction.
- Spoofed receipt written directly to `qday-receipts` by someone else: rejected by checking `receipt.sender == qor1fdhya5x2lxyecp7fjgk7kzu95fgyu6gcs40yzu` in `verifyLedgerReceipt` (`src/ts/receipt.ts`, used by `/verify` and `npm run reconcile`). `/verify` shows the check on every agreed scene and rejects a labelled example (the preflight receipt, sender Spike, simulated and never written). An exact copy of the ledger's note from another sender is rejected the same way (tested).
- Tampered bridge JSON reply (changed byte, wrong sender, wrong note, unknown field): rejected by `NativeReceipt.sol` and fuzzed across 256 runs.
- `pay` signature reused on `refund`: refused because the signed action domain differs.

---

## Rollback proven live, in both directions

Atomicity is the whole point of this track, and it is only proven when a call actually fails on testnet. Both failure directions were broadcast on QoreChain Diana on 22 November 2026, not only simulated in Foundry:

| What could go wrong | Live on testnet? | Evidence |
| --- | --- | --- |
| Native contract refuses the receipt | Yes: whole EVM call reverted (`status 0x0`), signature nonce undone, no transfer, no receipt | Scene 2, `0xe30358d24980be8452ba43259b3427f31365fda9b3412d1fcba738aa98e5c0ed` |
| EVM transfer fails **after** the Native receipt was written (the ledger writes the receipt first, then transfers) | Yes: the Native write was undone with it (`status 0x0`, receipt count stayed 4) | Scene 3, `0x5fa5d1bcab4e0fc6282fd9b823eae62c66bd64782708ea06869d04b41d087d4f` |
| Bad or replayed ML-DSA-87 signature | Yes: reverted `SignatureInvalid`, no Native write | Scenes 4 and 5 |
| Successful pay and refund write exactly one receipt each | Yes: receipts #4 and #5, sender = ledger `qor1` | Scenes 1 and 6; `npm run reconcile` matches 2/2 |
| Bridge target not on the allowlist | Refused in preflight only (not broadcast, no hash) | Scene 7 |

The QOR ledger repeated both directions on 23 November 2026 ([QOR Scenes 2 and 3](#evidence-qor-ledger-23-november-2026)), and the native calls repeated them inside one Native transaction on 30 November 2026 ([native calls 2 and 4](#native--evm--native-the-payers-own-msgcrossvmcall)).

---

## Native → EVM → Native: the payer's own `MsgCrossVMCall`

The fUSD and QOR scenes enter through the EVM: Spike relays an EVM transaction inside a scoped window. The same ledger can also be driven from the Native side, by the payer alone. `npm run native` builds one Native transaction from `ledger-payer`, signed with its secp256k1 key **and** its registered ML-DSA-87 key (`PQCHybridSignature`), carrying a `MsgCrossVMCall` with `target_vm = evm` into `HavenLedgerQor.pay`. `x/crossvm` runs `pay` on the EVM as the payer's own `0x` address; inside it the ledger checks the payer's ML-DSA-87 payout signature (`pqcVerify`), calls the bridge `0x…0901`, and `qday-receipts` writes the receipt as the ledger's own `qor1`. One signed transaction, two Cross-VM hops (Native → EVM → Native CosmWasm), the payout in the payee's bank balance. No relayer, no EVM window, no EVM transaction. Because the call runs inside a Native transaction, a bank `MsgSend` can ride in the same transaction, and if the call fails the send is undone with it.

Credit: Mentari, another Cross-VM entry, showed this direction first (its case H is a Native → EVM call that itself reaches `0x…0901`, and it also combined a bank send with a call in one Native transaction). Haven Ledger uses it to drive its unchanged production `pay`.

| Native call (30 November 2026) | What it must show | Native hash |
| --- | --- | --- |
| 1. `MsgCrossVMCall` pay 0.1 QOR | Code 0 at block 11028651; receipt #82 from `qor1ppccpw…ecw3`; payee bank 1,000,000 → 1,100,000 uqor, ledger 2,000,000 → 1,900,000; nonce 2 → 3; 1,381,910 gas, fee 355,909 uqor | `341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE` ([explorer](https://explore.qore.network/tx/341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE)) |
| 2. `MsgCrossVMCall` with a 60-character memo | The book refused the note (`the note must be 1 to 140 characters`); block 11028668 refused the whole transaction (code 14, `crossvm`); nonce stayed 3, receipt count stayed 82, payee and ledger bank +0; the payer paid only the 390,000 uqor fee | `845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19` ([explorer](https://explore.qore.network/tx/845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19)) |
| 3. `MsgSend` 0.5 QOR → ledger + `MsgCrossVMCall` pay 0.2 QOR | Both kept at block 11028678: receipt #83, payout 3, ledger bank 1,900,000 → 2,200,000 uqor, payee 1,100,000 → 1,300,000; nonce 3 → 4; 1,403,518 gas, fee 360,138 uqor | `39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D` ([explorer](https://explore.qore.network/tx/39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D)) |
| 4. `MsgSend` 0.5 QOR → ledger + `MsgCrossVMCall` pay 10 QOR | `InsufficientBalance` **after** the receipt was written; block 11028689 refused the whole transaction (code 14, `crossvm`): receipt, payout **and the 500,000 uqor bank send** undone; ledger stayed 2,200,000 uqor, payee 1,300,000, nonce 4, receipt count 83; fee 390,000 uqor | `7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629` ([explorer](https://explore.qore.network/tx/7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629)) |

What we checked before building it (30 November 2026, read-only):

- The chain supports it. `/qorechain/crossvm/v1/params` has `enabled: true`; Diana carries many native `MsgCrossVMCall`s into EVM contracts (e.g. `2DD33D1F…D624`, an fUSD transfer), and Mentari's case H showed a Native → EVM call that itself reaches `0x…0901`. Its events list two `crossvm_request`s: `native → evm` (sender the account) and `evm → cosmwasm` (sender the contract's `qor1`).
- Our own call works. Before broadcasting, all four transactions were signed in memory and run through the chain's `/cosmos/tx/v1beta1/simulate` (nothing was broadcast): calls 1 and 3 simulated with code 0, about 1,825,000 and 1,847,000 gas, and a `qday-receipts` `record` event whose sender was `qor1ppccpw…ecw3`. Calls 2 and 4 failed at their `MsgCrossVMCall` (`message index: 0` and `message index: 1`), and `eth_call` from the payer's `0x` address gave the reasons `the note must be 1 to 140 characters` and `InsufficientBalance(2000000000000000000, 10000000000000000000)`.
- `source_vm` must be set. The chain ignores it, but `ValidateBasic` refuses `source_vm == target_vm`; the client sends `cosmwasm`, the chain's own placeholder for an EVM target (`PlaceholderSourceVM` in qorechain-core).
- Finding: a Native → EVM call leaves **no Ethereum transaction and no EVM log**. `eth_getLogs` and `eth_getBlockByNumber` return nothing for Mentari's case H block, so a reader that only scans `Moved` events would miss these payouts. `npm run reconcile` and `npm run evidence` therefore read the Native transaction itself for them: its messages, its hybrid-signature extension, both Cross-VM hops and the receipt event, then recompute the commitment from the calldata the payer signed and check it against `payout(i)`, the receipt note and the bank balances across the block.

The pay call needs no change to the contract: `pay` and `refund` never trusted `msg.sender`, so the payer calling directly is just one more submitter.

---

## What the Native side gets

The Native write is the part a Native-side reader relies on. What that reader gains, concretely:

- Both directions, enforced by the chain. Every `pay` or `refund` that moved funds has exactly one receipt from the ledger's `qor1` sender, and every receipt from that sender belongs to a payout that moved funds. Two separate transactions can promise at most one of these, and only with an off-chain retrier. Here a missing receipt and a receipt for a reverted payout are both impossible, because they are one call (Scenes 2 and 3 show the rollback live).
- Authorship nobody can fake. The receipt's `sender` is the ledger's own address in Bech32 (`Bech32.qor(address(this))`). It belongs to contract code, not to a key, so the payer, the payee, and the relayer (Spike) cannot write as it. The ledger writes as it only inside `pay` or `refund`, after the payer's ML-DSA-87 signature checks, and `NativeReceipt.sol` rejects any bridge reply that names another sender.
- Cross-references both ways. The Native note carries the payout number and a commitment over chain, ledger, action, recipient, token, amount, nonce, and signature hash. The EVM payout stores the Native receipt id and height. Either side can be checked from the other; `npm run reconcile` does that for every payout and every receipt.
- No EVM needed to read it. An indexer or another CosmWasm contract can query `qday-receipts` (`count`, `receipt`) and keep the rows whose `sender` is the ledger's `qor1` address. That filtered list is the payout list.

Honest limit: in the fUSD ledger, value moves on the EVM lane only (the ERC-20 transfer); the Native lane carries a record that cannot disagree with the payout. `HavenLedgerQor` closes part of that gap: QOR is the chain's bank coin, so its payout lands in the payee's Native x/bank balance in the same transaction as the receipt. It is still sent by an EVM contract (a value call), not by a Native contract. We checked what else is possible on Diana (23 November 2026, read-only): the bridge allowlist has four Native targets, and the only one that holds value is the `WDT` CW20 (`qor14hj2…93uuqt`), whose entire supply (1,000 WDT) sits in its creator's wallet; neither the community nor the organisers could provide any. The EVM exposes no bank or ERC-20-conversion precompile (only `0x…0901`, `0x…0C01`, `0x…0a01`, `0x…0a02`). So no contract can pay through a Native CosmWasm token transfer on this testnet today; paying in the bank coin itself is the closest available.

---

## Evidence: fUSD ledger deploy, fund, and scenes (22 November 2026)

Of the 7 recorded scenes, 6 were broadcast; Scene 7 was refused in preflight (no hash); Scene 8 was skipped by design (a window hiding the bridge cannot be previewed with `eth_call`, and a live broadcast would have executed a valid payout).

Scene 1 moved 100,000 fUSD base units to the payee and wrote Native receipt #4 (`haven-ledger v1 n=0`) at height 10543960. Scenes 2, 3, 4, and 5 each moved 0 fUSD base units and left the Native receipt count at 4. Scene 6 refunded 200,000 fUSD base units to the payer and wrote Native receipt #5 (`haven-ledger v1 n=1`) at height 10544236. Final state after the scenes: `nonce() == 2`, `payoutCount() == 2`, receipt count 5, balances 700,000 (ledger), 200,000 (payer), and 100,000 (payee).

### Deploy and fund

| Step | Hash | Gas | Fee |
| --- | --- | ---: | ---: |
| Open deploy window | `02DC8C4BEE87B449588CE57684AF72C2D45CEEF4C40B25D713B3B25C371DBD5C` | 187,340 | 180,000 uqor |
| Deploy `HavenLedger` | `0xe13ba27c1ef83f18c1e1afb237447d2075d2c23bf666022c31463ecd261edac4` | 1,988,176 | 223,670 uqor |
| Close deploy window | `7D932A024B35D3376F4414A74A9721CBCFA5A2F8AA4E846455BD96289197A3C8` | 170,532 | 180,000 uqor |
| Fund ledger (1,000,000 via `MsgConvertCoin`) | `9ECA49BBD47467966800637D55BD35440B4095292566B551BF13F78F7A33925F` | — | — |

Payer setup: funded 3,000,000 uqor (`871100955616776AB80EE1E7D8749F1E9C36A530A962237464E1DB76CA081617`), enrolled ML-DSA-87 with proof of possession (`E8B758F28878BDC0CEE735B8685F8115D3FFBF8D4EF7BAE20D9830FEAA88EA33`). Payee needed no QOR and no key enrollment.

### Scenes

| Scene | Outcome | EVM Hash | Gas / Fee |
| --- | --- | --- | --- |
| 1 | Pay 100,000 to payee; receipt #4 at height 10543960 (`count 3 → 4`); ledger 900,000, payee 100,000 | `0x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3` | 889,125 / 100,027 uqor |
| 2 | Reverted (`the note must be 1 to 140 characters`); receipt count stayed 4 | `0xe30358d24980be8452ba43259b3427f31365fda9b3412d1fcba738aa98e5c0ed` | 1,000,000 / 112,500 uqor |
| 3 | Reverted `ERC20InsufficientBalance` (5,000,000 vs. 900,000); receipt count stayed 4 | `0x5fa5d1bcab4e0fc6282fd9b823eae62c66bd64782708ea06869d04b41d087d4f` | 1,000,000 / 112,500 uqor |
| 4 | Reverted `SignatureInvalid`; receipt count stayed 4 | `0x5db0afa49e3ec28c2359ca3c1a40b0ec5538ecdd54894f82b8f0c15cbd0fbfad` | 1,000,000 / 112,500 uqor |
| 5 | Replayed Scene 1 signature; reverted `SignatureInvalid`; receipt count stayed 4 | `0xc78e0efe3806c3d032fda2374551359246d0f1dadd936d0107a5f63dca2a4677` | 1,000,000 / 112,500 uqor |
| 6 | Refund 200,000 to payer; receipt #5 at height 10544236 (`n=1`, `count 4 → 5`); ledger 700,000, payer 200,000, nonce 2 | `0x78a95df330323747e9def24189446977a70869af091545ca6f4c420d34ec490d` | 846,143 / 95,192 uqor |
| 7 | Unlisted bridge target refused in preflight; not broadcast | *(none)* | — |

### Window open and close hashes

| Scene | Open (`pqc`) | Close (`pqc`) |
| --- | --- | --- |
| 1 | `49702ECCEB160FC853B3A4670AD21A163AD5EFB38ABC9D48DDD819EF4BFFE88E` | `A507C54EA1333CF855CFF9C60904243BD2C44DD8B41A333801DC3C15416F8367` |
| 2 | `7ADC75F8D9679A1A15AF8E5E7418054E568DE533A37F3A2B480092EBF22397CC` | `CA2C9E56C6039E6043714C2345D27575F53622043E69FD27E39520007144CED6` |
| 3 | `270504DFFAFC14A9917FA43801A0B52368AAE5E68138134F2888C1A479449660` | `0AFC86419EA91A8904FDD505424DACD7E1F091144875DCF64FEB935B1AE0C896` |
| 4 | `3A576F94BE9118313367EA4AF27CFC192B45028284BCF8713CE77C91C85A1276` | `5E1C7179296D3BCEC267599E5E1D7C17FCAC215C2372DE4614D3EADFBF97D8B4` |
| 5 | `184EB0A55C657A5E70582EFF3F64F447FB3E37B47331EE7325755171ADBF28E6` | `DE59EFD85A564EF8F245081EFB0ADD3B0FC49146C81BB0AB6C4566EF2AAD0F19` |
| 6 | `CCBD041F1E83328F8D36D4D7BB24DFDA0C5190D9F133B4B3383E9A002D06DB9F` | `111AEA9F850A1B5A0DE4F0A61791458F059CE867AD5AFEEBFB7FD818E5829BF8` |

---

## Evidence: QOR ledger (23 November 2026)

`HavenLedgerQor` (`src/HavenLedgerQor.sol`) has the same two fixed names, payer ML-DSA-87 signature, and atomic `qday-receipts` write as `HavenLedger`, with its own signed actions (`haven-ledger.qor.pay` / `.refund`, token `address(0)`) so a signature for one ledger cannot be replayed on the other. Amounts must be whole uqor (multiples of 1e12 wei), so the bank balance moves by exactly the payout. Order inside the call: signature → Native receipt → store payout → send QOR; a short balance or a payee that refuses QOR undoes the receipt. The note adds ` a=<N>uqor` so a Native reader sees the amount.

### Deploy and fund

| Step | Hash | Gas | Fee |
| --- | --- | ---: | ---: |
| Open deploy window | `424B52E2AE3282130CBC2B95DC619A27D13149964B3DBE2DEA55E223C0F05AF1` | 187,401 | 180,000 uqor |
| Deploy `HavenLedgerQor` | `0xf26aac931240f1b1d2890bf19e33fcd5f37f26c4778294fc515204dc27bbcffe` | 2,001,374 | 225,155 uqor |
| Close deploy window | `7B82EF7607CF7D182B2029E432F67F92C63D7C23DC98327F718ED4581697EF0E` | 170,593 | 180,000 uqor |
| Fund 5 QOR (bank `MsgSend` from payer to the ledger's `qor1`) | `E6FC9770ED1B5EDC8345DAE292815C4BB4D3CD2390CB09F8CCB8B4B8BCC1A9D8` | — | 180,000 uqor |

After funding, the ledger's bank balance was 5,000,000 uqor and its EVM balance 5×10¹⁸ wei: one balance, two views.

### Six scenes

| Scene | Outcome | Native bank (account, height: before → after) | EVM hash |
| --- | --- | --- | --- |
| 1 | Pay 1 QOR to payee; receipt #11 (`count 10 → 11`) | payee, 10611180: 0 → **1,000,000 uqor** | `0xc41d45e30ce0cd081351aaefe6b50a494c40fd1b2a38b7cc44cbf88c0af0aa3e` |
| 2 | Note too long for `qday-receipts`; Native refusal reverted the whole call; count stayed 11 | payee, 10611209: unchanged | `0x78d7e94ca52f2bdbb647907f3e31699bd79426dd8c37bea2f3b83b372c52d5ec` |
| 3 | Pay 10 QOR while the ledger held 4: `InsufficientBalance` **after** the Native receipt was written; the receipt was undone; count stayed 11 | payee, 10611229: unchanged | `0x73bc77241f860c4d809f9318085a756b181108b8f06b530a3070951fb23c2532` |
| 4 | Junk signature: `SignatureInvalid`; count stayed 11 | payee, 10611243: unchanged | `0xaadc1aa080648f969b263917449727d75b4c3d633e76d0b55cff12bc0fe132f9` |
| 5 | Replay of scene 1's signature: `SignatureInvalid`; count stayed 11 | payee, 10611257: unchanged | `0xb2b5fb42b3401c58f698d109eb4b01ccffe5d83790be9a7933144efcda360a77` |
| 6 | Refund 2 QOR to payer; receipt #12 (`count 11 → 12`) | payer, 10611272: 82,370,000 → **84,370,000 uqor** | `0xfaf94ebef57f91fda050b954c6437739e344696167b7cc5c68dd6c18554e7433` |

`npm run reconcile` matches the QOR ledger's four payouts to receipts #11, #12, #82 and #83 and to their bank changes (payouts 2 and 3 came from the payer's native `MsgCrossVMCall`s `341B2B16…30BE` and `39368BFD…E75D`; 4 matched, 0 mismatched on 1 December 2026). The bank check compares the balance after block H−1 with after block H, so it equals the payout only if nothing else touched that account in the same block; the payee holds nothing else, and the scripts report "offline" rather than pass if a node has pruned the height.

---

## Evidence: Foundry tests, fuzzing, and invariants

`forge test` prints 67 passed, 0 failed, across 7 suites (rerun 1 December 2026). Forge counts each invariant suite as one test; each suite checks two invariants, all listed as `[PASS]`. The `.gas-snapshot` of 22 November recorded the first 32, before the `HavenLedgerQor` suites were added.

`HavenLedger` (32):

- 26 unit tests (`test/HavenLedger.t.sol`): Bech32 derivation, constructor guards, atomic pay/refund, Native refusal rollback, EVM transfer refusal rollback, strict reply validation, replay/wrong-signer/expired-deadline refusals; plus 1 byte-vector test (`VectorsTest`).
- 4 fuzz tests (256 runs each): `testFuzz_pay_aNoteOverTheNativeLimitMovesNothing`, `testFuzz_pay_anyFundedAmountWritesOneReceiptAndPaysThePayee`, `testFuzz_pay_anyOtherSignatureIsRefused`, `testFuzz_reply_rejectsAnyChangedByte`.
- 1 invariant suite with 2 invariants (64 runs, 2,560 calls each, 0 reverts): `invariant_fundsGoOnlyToPayerOrPayee`, `invariant_onePayoutPerNativeReceipt`.

`HavenLedgerQor` (35, added 23 November):

- 30 unit tests (`test/HavenLedgerQor.t.sol`).
- 4 fuzz tests (256 runs each): `testFuzz_pay_aNoteOverTheNativeLimitMovesNothing`, `testFuzz_pay_anAmountThatIsNotWholeUqorIsRefused`, `testFuzz_pay_anyOtherSignatureIsRefused`, `testFuzz_pay_anyWholeUqorAmountWritesOneReceiptAndPaysThePayeeExactly`.
- 1 invariant suite with 2 invariants: `invariant_qorGoesOnlyToPayerOrPayee`, `invariant_onePayoutPerNativeReceipt`.

---

## Evidence: design decisions and cost breakdown

| Decision | Why |
| --- | --- |
| Use governance-approved `qday-receipts` | New Native contracts require governance; `qday-receipts` is live on Diana today |
| Keep 140-char check on Native side only | Lets Scene 2 prove live on testnet that a Native refusal rolls back the EVM payout |
| Verify `receipt.sender == ledger qor1` | Prevents spoofing by anyone writing directly to `qday-receipts` |
| Zero-authority relayer | Spike submits payer-signed calls without being payer or payee |
| `pay` never trusts `msg.sender` | The payer's own native `MsgCrossVMCall` works with no contract change |

Measured costs on `qorechain-diana` (protocol fee: 0):

- Deploy `HavenLedger`: 1,988,176 gas (223,670 uqor) + 360,000 uqor window open/close.
- Atomic `pay` (Scene 1): 889,125 gas (100,027 uqor) + 360,000 uqor window open/close.
- Atomic `refund` (Scene 6): 846,143 gas (95,192 uqor) + 360,000 uqor window open/close.
- Reverted calls (Scenes 2–5): 1,000,000 gas (112,500 uqor) + 360,000 uqor window open/close.
- Native `MsgCrossVMCall` pay (native call 1): 1,381,910 gas, fee 355,909 uqor, no window.

Roadmap: an external audit of `HavenLedger.sol`, `HavenLedgerQor.sol`, `NativeReceipt.sol` and `Bech32.sol` before real-value use; mainnet once the Cross-VM bridge `0x…0901` and a governance-approved receipt contract are live there.
