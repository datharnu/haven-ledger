# Haven Ledger: project page (build.qorechain.io)

Form-ready text for the project page, in the order of the form. Every address, hash and count below is copied from `README.md`, `docs/kits.md` and `deployments/*.json` (checked 1 December 2026). Track: **Cross-VM**.

## 1. Project name and tagline

**Project name:** Haven Ledger

**Tagline:** Every EVM payout writes its Native receipt in the same transaction, or neither lane changes.

## 2. Description

A payer pays a contractor in fUSD or QOR on QoreChain's EVM side, and an auditor or Cosmos-side app reads the payment trail on the Native side. Done as two transactions, the lanes can drift: money leaves without a receipt, or a receipt exists for a payout that reverted. Haven Ledger makes them one call. Each payout needs a fresh ML-DSA-87 signature from the payer, can go only to the payee or payer fixed at creation, and writes its receipt into the governance-approved Native contract `qday-receipts` through the Cross-VM bridge precompile `0x…0901`. If either lane refuses, neither changes; rollback was broadcast live on Diana in both directions. A second contract, HavenLedgerQor, pays native QOR, so the payee's Native bank balance and the receipt change in one transaction. The payout key is post-quantum, so a stolen secp256k1 key cannot move funds. Try it with no wallet: https://haven-ledger-nine.vercel.app/verify, click **Verify both lanes**.

## 3. How it's made

**Contracts.** `HavenLedger` (fUSD) and `HavenLedgerQor` (native QOR) are immutable Solidity 0.8.28 contracts with no owner, no upgrade and no recipient argument. Inside `pay`/`refund` they check the payer's ML-DSA-87 signature, call `qday-receipts` (code 865) through bridge `0x…0901`, and parse its JSON reply strictly (`NativeReceipt.sol`). The receipt's sender is the ledger's own `qor1` address, derived on chain (`Bech32.sol`), so no key can write as it.

**Post-quantum.** Every payout calls `pqcVerify` (`0x…0a01`), and the payer's key status (`pqcKeyStatus`, `0x…0a02`: registered, ML-DSA-87, possession proven) is checked at creation and on every call, through `PqAuth` from haven-pq-kit. Signatures bind chain, contract, action, nonce, deadline, amount and memo; junk and replayed signatures reverted live.

**QoreChain pieces.** Windows scoped to `[ledger, 0x…0901]`, opened by hybrid ML-DSA-87 transactions; payer key registered with proof of possession; fUSD via `MsgConvertCoin`; `@qorechain/sdk`, `@qorechain/evm` and `@qorechain/pqc`.

**Native path.** The payer can also pay from the Native side: one hybrid-signed `MsgCrossVMCall` from its own account runs `pay` on the EVM, and the ledger writes its receipt through the bridge, Native → EVM → Native in one transaction, with an optional bank `MsgSend` that is undone if the call fails. Recorded 30 November 2026: receipts #82 and #83 written by the ledger from the payer's own Native transactions, and two failing twins (code 14) that left nonce and balances unchanged, a 0.5 QOR bank send included.

**Web.** Next.js `/verify` reads EVM, Native CosmWasm and Native bank live and rejects a labelled spoofed receipt.

**Testing.** 67 Foundry tests (fuzz, invariants), 28 TypeScript, 57 web; `npm run evidence` 51 passed, 0 failed; `npm run reconcile` 2 matched (fUSD) and 4 matched (QOR, two from native `MsgCrossVMCall`), 0 mismatched.

**Limits.** Testnet only, no external audit. Anyone can write to `qday-receipts`, so a reader must check the receipt sender, as `/verify` and `reconcile` do.

README: "Check it in 2 minutes", "Proof table", "Where the PQC checks are (for jurors)", "Credits"; long evidence in `docs/EVIDENCE.md`.

## 4. Kits & SDKs to tick

Ticked (each is in a dependency file and imported):

- ✅ **QoreChain SDK**: `@qorechain/sdk` 0.14.0 in `scripts/lib/chain.ts` (`EthNativeSigner`, window messages), `scripts/deploy.ts` (`evmToQor`), `scripts/fund-ledger.ts` (`MsgConvertCoin`); `@qorechain/evm` 0.14.0 (`evmWindowCost`, `weiToUqorCeil`) in `scripts/scenes.ts`.
- ✅ **qorechain-pqc**: `@qorechain/pqc` 0.2.3 in `package.json` and `apps/web/package.json`; `mldsa87.verify` in `scripts/evidence.ts` and `apps/web/lib/check.ts`.

Unticked:

- ❌ **QoreSeal**: nothing is sealed; the receipt note is public (`docs/kits.md`).
- ❌ **QoreSign**: not imported by any ledger script (`docs/kits.md`).
- ❌ **MCP + qore CLI**: `scripts/evidence.ts` uses viem and REST, not MCP; no qore CLI.
- ❌ **QoreScan**: not in `package.json`; no CBOM is claimed.
- ❌ **QoreX integrations**, **Wallet adapter**: the page opens no wallet.
- ❌ **create-qorechain-dapp**: not used (and never auto-verifies).
- ❌ **Asset Kit**, **RDK**, **Chain bridge**, **Custody kit**, **Handles**, **PQ light client**: not referenced.

## 5. Network features to tick

| Feature | Tick | How it verifies | Evidence |
| --- | --- | --- | --- |
| Cross-VM, EVM to Native | ✅ | **Verified** (confirmed by the organisers) | `HavenLedger` calls `0x…0901` inside `pay`; Scene 1 `0x915c5f80…68a3` (Cosmos `F83F2522…6747`) wrote receipt #4; QOR Scene 1 `0xc41d45e3…aa3e` wrote #11. `src/HavenLedger.sol:17`, `src/HavenLedgerQor.sol:20` |
| Cross-VM, Native to EVM (`MsgCrossVMCall`) | ✅ | Auto: a native `MsgCrossVMCall` signed by a listed address. **List the payer `qor1fw43p6292ljewm7l2hxtu47jd8v66hmkyajz4q` on the page** (section 6) so the checker attributes these to the project, not to `spike` | Payer's hybrid-signed `MsgCrossVMCall` into `HavenLedgerQor.pay` `341B2B16…30BE` (receipt #82) and failing twin `845938AA…AB19`; bank `MsgSend` + call `39368BFD…E75D` (receipt #83) and failing twin `7030605B…C629` (`deployments/native/`) |
| Approved Native contracts | ✅ | Declared, **checked by hand** (auto-verify only covers codes 859–863; `qday-receipts` is code 865) | `qday-receipts` `qor1xjayq5…gltw8` is in `bridge_allowed_targets`, pinned to code 865 (`/qorechain/crossvm/v1/params`); unlisted target refused, Scene 7 (`deployments/preflight.json`) |
| EVM window (incl. scoped) | ✅ | Auto | Scoped `[ledger, 0x…0901]` (`scripts/scenes.ts:291`); Scene 1 open `49702ECC…E88E` |
| Hybrid ML-DSA-87 transactions | ✅ | Auto | Every window open/close (`pqc` tier), `docs/EVIDENCE.md` "Window open and close hashes"; the payer's 4 native `MsgCrossVMCall`s are hybrid-signed too |
| PQC key registration with proof of possession | ✅ | Auto | Payer enrolment `E8B758F2…EA33` (`docs/EVIDENCE.md`, payer setup under "Deploy and fund") |
| Test tokens fUSD/fETH/fBTC | ✅ | Auto (fUSD) | Payer `MsgConvertCoin` `9ECA49BB…925F` (`deployments/fund-ledger.json`); payouts Scenes 1/6 |
| Solidity PQC key status | ✅ | Declared, **checked by hand** | `payerAuth.init` `src/HavenLedger.sol:83`, `src/HavenLedgerQor.sol:93` → `PqAuth._loadKey` → `0x…0a02` |
| Solidity PQC signature check | ✅ | Declared, **checked by hand** | `payerAuth.authorize` `src/HavenLedger.sol:148`, `src/HavenLedgerQor.sol:184` → `0x…0a01`; Scenes 4/5 reverted `SignatureInvalid` (`0x5db0afa4…fad`, `0xc78e0efe…4677`) |
| AMM pools | ❌ | — | Not used; the project deliberately avoided a pool 2 swap |
| QoreSeal and the encryption key registry | ❌ | — | Not used (`docs/kits.md`) |
| Smart accounts and spending rules | ❌ | — | No smart-account code |
| Sign In With QoreChain | ❌ | — | Not used |
| MCP server or qore CLI, QoreScan | ❌ | — | Not used (`docs/kits.md`) |

**Shared deployer caveat.** `spike` (`qor143f0…u9fl`) deploys and relays for all four Haven entries, so the page may auto-show **AMM pools**, **QoreSeal and the encryption key registry** and **Smart accounts and spending rules** as Verified from Courier's and Steward's transactions. Leave them unticked/declared-off. Suggested line for the page: "Some badges show Verified because our shared deployer `spike` also serves our other Haven entries. Haven Ledger does not use AMM pools, QoreSeal or smart accounts."

## 6. Addresses to list on the page

Network `qorechain-diana`, EVM chain ID 9800. List the two contract `qor1` names: they are the Native-side sender of every receipt.

| Role | qor1 | 0x |
| --- | --- | --- |
| `HavenLedger` (fUSD) | `qor1fdhya5x2lxyecp7fjgk7kzu95fgyu6gcs40yzu` | `0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918` |
| `HavenLedgerQor` (native QOR) | `qor1ppccpwq0x442ldmjkzgl5l89cqm8tyvm3recw3` | `0x087180B80f356AAFB772b091fa7CE5C03675919b` |
| Payer | `qor1fw43p6292ljewm7l2hxtu47jd8v66hmkyajz4q` | `0x4bAb10E94557E5976FDf55cCbe57D269d9Ad5f76` |
| Payee | `qor1yfs8uxwhq9ammnu5eeafk3r0387k94fs82n86g` | `0x22607e19d7017bBdCf94Ce7a9B446F89fD62d530` |
| Spike (deployer & relayer, not a party) | `qor143f0ghn8slqguwez73087dvq8lqnuuukqdu9fl` | `0xaC52f45E6787c08E3B22f45e7f35803Fc13e7396` |
| `qday-receipts` (Native CosmWasm, code 865, not ours) | `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` | — |
| fUSD (ERC-20, 6 decimals) | — | `0x97143B771D34ddb9130b807b135Ae675A5a963CA` |

### Key transactions

The README [Proof table](https://github.com/datharnu/haven-ledger#proof-table) rows, plus the junk-signature and refund rows (full list in [`docs/EVIDENCE.md`](https://github.com/datharnu/haven-ledger/blob/main/docs/EVIDENCE.md)).

**How to open these.** The explorer starts on mainnet: if a link says "Transaction not found", press **Testnet** once in its header (it reloads the same page and remembers the choice). Each **JSON** link reads the same record straight from the Diana REST API and needs no switch. EVM (`0x…`) transactions travel inside a Cosmos transaction and the explorer indexes only that carrier, so their **explorer** link opens the carrier (a different hash, holding one `MsgEthereumTx`), while the **JSON** link finds it by the `0x` hash. A refused (reverted) EVM call still shows "success" on the explorer because its fee was paid: the refusal is `"ethereumTxFailed": "execution reverted"` in the JSON, and receipt status `0x0` in `npm run evidence` and on https://haven-ledger-nine.vercel.app/verify.

| What it proves | Full hash or address | Open |
| --- | --- | --- |
| `HavenLedger` (fUSD) deployed; Native name `qor1fdhya5x2lxyecp7fjgk7kzu95fgyu6gcs40yzu`, the only `sender` a reader accepts on its receipts | address `0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918`<br>deploy `0xe13ba27c1ef83f18c1e1afb237447d2075d2c23bf666022c31463ecd261edac4` | address [explorer](https://explore.qore.network/address/0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918) · [JSON](https://api-testnet.qore.host/cosmos/evm/vm/v1/account/0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918)<br>deploy [explorer](https://explore.qore.network/tx/C5D4DA48F498F816D44E7D2604CB46C23F447AEB1573DF1B1B0D6C61948A418D) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xe13ba27c1ef83f18c1e1afb237447d2075d2c23bf666022c31463ecd261edac4%27) |
| `HavenLedgerQor` (native QOR) deployed; Native name `qor1ppccpwq0x442ldmjkzgl5l89cqm8tyvm3recw3` | address `0x087180B80f356AAFB772b091fa7CE5C03675919b`<br>deploy `0xf26aac931240f1b1d2890bf19e33fcd5f37f26c4778294fc515204dc27bbcffe` | address [explorer](https://explore.qore.network/address/0x087180B80f356AAFB772b091fa7CE5C03675919b) · [JSON](https://api-testnet.qore.host/cosmos/evm/vm/v1/account/0x087180B80f356AAFB772b091fa7CE5C03675919b)<br>deploy [explorer](https://explore.qore.network/tx/DEE8B79E44C9A091A77612F2FDF30395FC0CFE519CA9715D389511D67E135DBB) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xf26aac931240f1b1d2890bf19e33fcd5f37f26c4778294fc515204dc27bbcffe%27) |
| Governance-approved Native contract `qday-receipts`: **code id 865**, label `qday-receipts-w3`, listed in `bridge_allowed_targets` | `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8` | [contract JSON](https://api-testnet.qore.host/cosmwasm/wasm/v1/contract/qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8) · [bridge allowlist JSON](https://api-testnet.qore.host/qorechain/crossvm/v1/params) |
| **Success, EVM → Native (fUSD).** 0.1 fUSD paid and Native receipt #4 written by the ledger's own `qor1`, same tx, block 10543960 | `0x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3` | [explorer](https://explore.qore.network/tx/F83F252249DEF6743815A166B93CF433A5A90AFFA63EDD15604AAC669C196747) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3%27) |
| **Success, EVM → Native (QOR).** 1 QOR paid (payee Native bank +1,000,000 uqor) and receipt #11, same tx, block 10611180 | `0xc41d45e30ce0cd081351aaefe6b50a494c40fd1b2a38b7cc44cbf88c0af0aa3e` | [explorer](https://explore.qore.network/tx/B8921C4CACD2292C6CAABEF86606F41EC706FB30AA292017850929579EDA1C97) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xc41d45e30ce0cd081351aaefe6b50a494c40fd1b2a38b7cc44cbf88c0af0aa3e%27) |
| **Rolled back, Native refused.** `qday-receipts` refused a note over 140 characters; the whole EVM call reverted, 0 fUSD moved, receipt count stayed 4 | `0xe30358d24980be8452ba43259b3427f31365fda9b3412d1fcba738aa98e5c0ed` | [explorer](https://explore.qore.network/tx/9611A13923174574889B4A92E1A09322E66670D1D47F4448313FE8834558F175) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xe30358d24980be8452ba43259b3427f31365fda9b3412d1fcba738aa98e5c0ed%27) |
| **Rolled back, EVM refused after the Native write (fUSD).** `ERC20InsufficientBalance` (5,000,000 vs 900,000); the receipt already written was undone, count stayed 4 | `0x5fa5d1bcab4e0fc6282fd9b823eae62c66bd64782708ea06869d04b41d087d4f` | [explorer](https://explore.qore.network/tx/11E068A87683C83BC445D7A09265D99AE7007A102362EAD4FC4117A057B6854D) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270x5fa5d1bcab4e0fc6282fd9b823eae62c66bd64782708ea06869d04b41d087d4f%27) |
| **Rolled back, EVM refused after the Native write (QOR).** `InsufficientBalance` (10 QOR vs 4); the receipt was undone, count stayed 11, payee bank unchanged | `0x73bc77241f860c4d809f9318085a756b181108b8f06b530a3070951fb23c2532` | [explorer](https://explore.qore.network/tx/2CBFF6C5C5C913A187AF266F16ACAFC90ACE797D61615309DCC25440FF728468) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270x73bc77241f860c4d809f9318085a756b181108b8f06b530a3070951fb23c2532%27) |
| **Refused.** Junk ML-DSA-87 signature: `SignatureInvalid`, 0 fUSD moved, count stayed 4 | `0x5db0afa49e3ec28c2359ca3c1a40b0ec5538ecdd54894f82b8f0c15cbd0fbfad` | [explorer](https://explore.qore.network/tx/49FD7426E13375D24B2EF25493847484159CED3EE6A9D74E85D44B55E10AE4B4) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270x5db0afa49e3ec28c2359ca3c1a40b0ec5538ecdd54894f82b8f0c15cbd0fbfad%27) |
| **Success (refund).** fUSD ledger refunds 200,000 base units to the payer with receipt #5 | `0x78a95df330323747e9def24189446977a70869af091545ca6f4c420d34ec490d` | [explorer](https://explore.qore.network/tx/49D61F13109838179256FB120D1377ECF4F0CCCB3FFF560D41AA6612A9C5B98C) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270x78a95df330323747e9def24189446977a70869af091545ca6f4c420d34ec490d%27) |
| **Success (QOR refund).** 2 QOR back to the payer (Native bank 82,370,000 → 84,370,000 uqor) with receipt #12 | `0xfaf94ebef57f91fda050b954c6437739e344696167b7cc5c68dd6c18554e7433` | [explorer](https://explore.qore.network/tx/9D9029B0C0B49545DAD57C3FB020C0BCB2EF2C7FC5A92A03F83E86B0C0405A24) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs?query=ethereum_tx.ethereumTxHash%3D%270xfaf94ebef57f91fda050b954c6437739e344696167b7cc5c68dd6c18554e7433%27) |
| **Native → EVM → Native.** The payer's own hybrid-signed `MsgCrossVMCall` runs `HavenLedgerQor.pay` (0.1 QOR, payee bank +100,000 uqor); the ledger writes receipt #82 through `0x…0901`, one Native tx, block 11028651 | `341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE` | [explorer](https://explore.qore.network/tx/341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE) |
| **Rolled back, Native → EVM → Native.** Same call, note refused by `qday-receipts`: whole Native tx refused in block 11028668 (code 14), nonce stayed 3, balances +0 | `845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19` | [explorer](https://explore.qore.network/tx/845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19) |
| **Bank send + call, one Native tx.** `MsgSend` 0.5 QOR to the ledger + `MsgCrossVMCall` pay 0.2 QOR, both kept in block 11028678: receipt #83, ledger bank +300,000 uqor, payee +200,000 | `39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D` | [explorer](https://explore.qore.network/tx/39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D) |
| **Rolled back across both messages.** `MsgSend` 0.5 QOR + `MsgCrossVMCall` pay 10 QOR: `InsufficientBalance` after the receipt; block 11028689 refused it (code 14), receipt and bank send both undone (ledger and payee +0, nonce stayed 4) | `7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629` | [explorer](https://explore.qore.network/tx/7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629) · [JSON](https://api-testnet.qore.host/cosmos/tx/v1beta1/txs/7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629) |

All scenes, window hashes, gas and fees: [fUSD ledger](https://github.com/datharnu/haven-ledger/blob/main/docs/EVIDENCE.md#evidence-fusd-ledger-deploy-fund-and-scenes-22-november-2026) (6 of 7 scenes broadcast; Scene 7 refused in preflight, no hash; Scene 8 skipped by design), [QOR ledger](https://github.com/datharnu/haven-ledger/blob/main/docs/EVIDENCE.md#evidence-qor-ledger-23-november-2026) and [native calls](https://github.com/datharnu/haven-ledger/blob/main/docs/EVIDENCE.md#native--evm--native-the-payers-own-msgcrossvmcall) in `docs/EVIDENCE.md`.

## 7. Links

- Repository (Apache-2.0): https://github.com/datharnu/haven-ledger
- Live demo: https://haven-ledger-nine.vercel.app (record) · https://haven-ledger-nine.vercel.app/verify (Verify everything: fUSD ledger, QOR ledger, native calls, steal attempts and spoofed receipt in one click; no wallet) · https://haven-ledger-nine.vercel.app/verify#steal (try to steal it)
- Video (2:56): https://drive.google.com/file/d/12xlVsZfchazik2ovnh4zzk7lRcSDbljT/view
- For judges:
  - Check it in 2 minutes: https://github.com/datharnu/haven-ledger#judge-it-in-5-minutes
  - Full judging path and all evidence: https://github.com/datharnu/haven-ledger/blob/main/docs/EVIDENCE.md
  - Proof table (Cross-VM evidence for the manual check, full hashes and links): https://github.com/datharnu/haven-ledger#proof-table
  - Where the PQC checks are: https://github.com/datharnu/haven-ledger#where-the-pqc-checks-are-for-jurors
  - Judging rubric: https://github.com/datharnu/haven-ledger#judging-rubric-official-weights
  - Credits: https://github.com/datharnu/haven-ledger#credits
  - Testnet addresses: https://github.com/datharnu/haven-ledger#evidence-testnet-addresses

## 8. Discord summary

> **Haven Ledger** (Cross-VM): every EVM payout writes its Native receipt in the same transaction, or neither lane changes.
> `HavenLedger` (fUSD) and `HavenLedgerQor` (native QOR) call the approved `qday-receipts` contract (code 865) through bridge `0x…0901` inside `pay`/`refund`. Each payout needs the payer's fresh ML-DSA-87 signature (`pqcVerify`) and can only reach the payer or payee fixed at creation.
> Rollback proven live on Diana, both ways: a Native refusal reverted the EVM payout, and an EVM failure undid a receipt already written. A 1 QOR payout raised the payee's Native bank balance by 1,000,000 uqor with receipt #11 in one tx.
> Try it, no wallet: https://haven-ledger-nine.vercel.app/verify · `npm run evidence` 51/51, `npm run reconcile` 2 + 4 matched, 0 mismatched
> Repo: https://github.com/datharnu/haven-ledger · Video: https://drive.google.com/file/d/12xlVsZfchazik2ovnh4zzk7lRcSDbljT/view
