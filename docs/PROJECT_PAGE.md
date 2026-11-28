# Haven Ledger: project page (build.qorechain.io)

Form-ready text for the project page, in the order of the form. Every address, hash and count below is copied from `README.md`, `docs/kits.md` and `deployments/*.json` (checked 24 November 2026). Track: **Cross-VM**.

## 1. Project name and tagline

**Project name:** Haven Ledger

**Tagline:** Every EVM payout writes its Native receipt in the same transaction, or neither lane changes.

## 2. Description

A payer pays a contractor in fUSD or QOR on QoreChain's EVM side, and an auditor or Cosmos-side app reads the payment trail on the Native side. Done as two transactions, the lanes can drift: money leaves without a receipt, or a receipt exists for a payout that reverted. Haven Ledger makes them one call. Each payout needs a fresh ML-DSA-87 signature from the payer, can go only to the payee or payer fixed at creation, and writes its receipt into the governance-approved Native contract `qday-receipts` through the Cross-VM bridge precompile `0x…0901`. If either lane refuses, neither changes; rollback was broadcast live on Diana in both directions. A second contract, HavenLedgerQor, pays native QOR, so the payee's Native bank balance and the receipt change in one transaction. The payout key is post-quantum, so a stolen secp256k1 key cannot move funds. Try it with no wallet: https://haven-ledger-nine.vercel.app/verify, click **Verify both lanes**.

## 3. How it's made

**Contracts.** `HavenLedger` (fUSD) and `HavenLedgerQor` (native QOR) are immutable Solidity 0.8.28 contracts with no owner, no upgrade and no recipient argument. Inside `pay`/`refund` they check the payer's ML-DSA-87 signature, call `qday-receipts` (code 865) through bridge `0x…0901`, and parse its JSON reply strictly (`NativeReceipt.sol`). The receipt's sender is the ledger's own `qor1` address, derived on chain (`Bech32.sol`), so no key can write as it.

**Post-quantum.** Every payout calls `pqcVerify` (`0x…0a01`), and the payer's key status (`pqcKeyStatus`, `0x…0a02`: registered, ML-DSA-87, possession proven) is checked at creation and on every call, through `PqAuth` from haven-pq-kit. Signatures bind chain, contract, action, nonce, deadline, amount and memo; junk and replayed signatures reverted live.

**QoreChain pieces.** Windows scoped to `[ledger, 0x…0901]`, opened by hybrid ML-DSA-87 transactions; payer key registered with proof of possession; fUSD via `MsgConvertCoin`; `@qorechain/sdk`, `@qorechain/evm` and `@qorechain/pqc`.

**Web.** Next.js `/verify` reads EVM, Native CosmWasm and Native bank live and rejects a labelled spoofed receipt.

**Testing.** 67 Foundry tests (fuzz, invariants), 18 TypeScript, 30 web; `npm run evidence` 47 passed, 0 failed; `npm run reconcile` 2 matched, 0 mismatched per ledger.

**Limits.** Testnet only, no external audit. Anyone can write to `qday-receipts`, so a reader must check the receipt sender, as `/verify` and `reconcile` do.

README: "Judge it in 5 minutes", "Where the PQC checks are (for jurors)", "Credits".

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
| Approved Native contracts | ✅ | Declared, **checked by hand** (auto-verify only covers codes 859–863; `qday-receipts` is code 865) | `qday-receipts` `qor1xjayq5…gltw8` is in `bridge_allowed_targets`, pinned to code 865 (`/qorechain/crossvm/v1/params`); unlisted target refused, Scene 7 (`deployments/preflight.json`) |
| EVM window (incl. scoped) | ✅ | Auto | Scoped `[ledger, 0x…0901]` (`scripts/scenes.ts:291`); Scene 1 open `49702ECC…E88E` |
| Hybrid ML-DSA-87 transactions | ✅ | Auto | Every window open/close (`pqc` tier), README "Window open and close hashes" |
| PQC key registration with proof of possession | ✅ | Auto | Payer enrolment `E8B758F2…EA33` (README "Evidence: testnet addresses") |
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

| What | Hash |
| --- | --- |
| Deploy `HavenLedger` | `0xe13ba27c1ef83f18c1e1afb237447d2075d2c23bf666022c31463ecd261edac4` |
| Scene 1: pay 100,000 fUSD base units + Native receipt #4, one call (block 10543960) | `0x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3` |
| Scene 2: `qday-receipts` refused a note over 140 characters; EVM payout rolled back | `0xe30358d24980be8452ba43259b3427f31365fda9b3412d1fcba738aa98e5c0ed` |
| Scene 3: `ERC20InsufficientBalance` after the Native write; receipt undone | `0x5fa5d1bcab4e0fc6282fd9b823eae62c66bd64782708ea06869d04b41d087d4f` |
| Scene 6: refund 200,000 fUSD base units + Native receipt #5 | `0x78a95df330323747e9def24189446977a70869af091545ca6f4c420d34ec490d` |
| Deploy `HavenLedgerQor` | `0xf26aac931240f1b1d2890bf19e33fcd5f37f26c4778294fc515204dc27bbcffe` |
| QOR Scene 1: pay 1 QOR, payee bank +1,000,000 uqor + receipt #11 (block 10611180) | `0xc41d45e30ce0cd081351aaefe6b50a494c40fd1b2a38b7cc44cbf88c0af0aa3e` |
| QOR Scene 3: `InsufficientBalance` after the Native write; receipt undone, count stayed 11 | `0x73bc77241f860c4d809f9318085a756b181108b8f06b530a3070951fb23c2532` |
| QOR Scene 6: refund 2 QOR + receipt #12 | `0xfaf94ebef57f91fda050b954c6437739e344696167b7cc5c68dd6c18554e7433` |

All scenes, window hashes, gas and fees: README "Evidence: deploy, fund, and all seven scenes" and "Evidence: QOR ledger".

## 7. Links

- Repository (Apache-2.0): https://github.com/datharnu/haven-ledger
- Live demo: https://haven-ledger-nine.vercel.app (record) · https://haven-ledger-nine.vercel.app/verify (Verify both lanes, Verify the QOR ledger; no wallet)
- Video (2:46): https://drive.google.com/file/d/1YuR6Qxvw3hu0RyfVZHXfCtITZ4FG69k4/view
- For judges:
  - Judge it in 5 minutes: https://github.com/datharnu/haven-ledger#judge-it-in-5-minutes
  - Cross-VM evidence for the manual check: https://github.com/datharnu/haven-ledger#cross-vm-evidence-for-the-manual-check
  - Where the PQC checks are: https://github.com/datharnu/haven-ledger#where-the-pqc-checks-are-for-jurors
  - Judging rubric: https://github.com/datharnu/haven-ledger#judging-rubric-official-weights
  - Credits: https://github.com/datharnu/haven-ledger#credits
  - Testnet addresses: https://github.com/datharnu/haven-ledger#evidence-testnet-addresses

## 8. Discord summary

> **Haven Ledger** (Cross-VM): every EVM payout writes its Native receipt in the same transaction, or neither lane changes.
> `HavenLedger` (fUSD) and `HavenLedgerQor` (native QOR) call the approved `qday-receipts` contract (code 865) through bridge `0x…0901` inside `pay`/`refund`. Each payout needs the payer's fresh ML-DSA-87 signature (`pqcVerify`) and can only reach the payer or payee fixed at creation.
> Rollback proven live on Diana, both ways: a Native refusal reverted the EVM payout, and an EVM failure undid a receipt already written. A 1 QOR payout raised the payee's Native bank balance by 1,000,000 uqor with receipt #11 in one tx.
> Try it, no wallet: https://haven-ledger-nine.vercel.app/verify · `npm run evidence` 47/47, `npm run reconcile` 2 matched per ledger
> Repo: https://github.com/datharnu/haven-ledger · Video: https://drive.google.com/file/d/1YuR6Qxvw3hu0RyfVZHXfCtITZ4FG69k4/view
