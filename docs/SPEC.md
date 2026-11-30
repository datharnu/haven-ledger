# Haven Ledger specification

## The rule

fUSD leaves the ledger only for the payee or the payer named at creation. It leaves only with a fresh ML-DSA-87 signature from the payer. In the same transaction, the ledger writes a receipt into `qday-receipts`, a Native (CosmWasm) contract that governance put on the CrossVM allowlist. The Native receipt carries the payout's commitment. The EVM payout stores the Native receipt id. If either lane refuses, neither lane changes.

## Deployed

On 22 November 2026 the ledger on `qorechain-diana` (EVM chain id 9800) is `0x4B6E4ed0Caf9899c07c9922DEb0b85A2504E6918`. Its Native name is `qor1fdhya5x2lxyecp7fjgk7kzu95fgyu6gcs40yzu`. Scene 1, transaction `0x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3`, wrote receipt 4. The sender on that receipt is the same `qor1`. The Native sender of a contract call is the contract's own `qor1`.

## Parts

| Part | Where | Who controls it |
| --- | --- | --- |
| `HavenLedger` | EVM, `src/HavenLedger.sol` | Nobody after deployment. No owner, no upgrade. |
| CrossVM bridge | precompile `0x…0901` | The chain. It calls only allowlisted Native contracts. |
| `qday-receipts` | Native, `qor1xjayq5ev55tkzpml9klxwyshr7gdrha0nurha9jhm0f0gdckksgs3gltw8`, code 865 | Governance proposal 40. It has no admin. |
| PQC precompiles | `0x…0a01` verify, `0x…0a02` key status | The chain. |

## State fixed at creation

- `payer`, `payee`, `token`. Zero addresses and `payer == payee` are refused.
- `receipts`, the Native target. It must start with `qor1`. The bridge checks the allowlist on every call.
- `ledgerAccount`, the ledger's own `qor1` name. It is the bech32 of the contract's 20 bytes, computed in the constructor by `Bech32.qor`.
- The payer's ML-DSA-87 key must already be registered and possession-proven, or the constructor reverts `KeyNotRegistered`.

## `pay` and `refund`

`pay(amount, memo, deadline, signature)` sends to `payee`. `refund(...)` sends to `payer`. Anyone may submit either call. The submitter has no authority.

In order:

1. A reentrancy lock.
2. `amount` must be above zero and fit in 128 bits.
3. The memo may be empty. Otherwise it is printable ASCII, has no `"` and no `\`, has no space at either end, and is at most 256 bytes. These rules keep the memo inside the JSON string and stop the Native contract's trim from changing the echo. The Native 140-character note limit is not repeated. A note that is too long makes the Native lane refuse, and the payout reverts.
4. `PqAuth.authorize` checks the payer's signature over `keccak256("haven-pq-kit.PqAuth.v1")`, the chain id, the ledger, the payer, the action (`haven-ledger.pay` or `haven-ledger.refund`), the nonce, the deadline, and `argsHash = keccak256(abi.encode(to, token, amount, keccak256(memo)))`. The deadline may be at most one day ahead. The nonce goes up by one.
5. `commitment = keccak256(abi.encode(keccak256("haven-ledger.commitment.v1"), chainId, ledger, action, to, token, amount, nonce, keccak256(signature)))`.
6. The note is `haven-ledger v1 n=<nonce> c=0x<commitment>`, followed by ` m=<memo>` if there is a memo.
7. The ledger calls `executeCrossVMCall(1, receipts, {"record":{"note":"<note>"}})` with a plain `CALL`.
   - If the bridge reverts, the ledger reverts with the bridge's own reason.
   - If it returns no data, the ledger reverts `BridgeInactive`.
   - The reply may be ABI-encoded `bytes` or raw bytes. Both are accepted.
   - The reply must be exactly `{"id":<n>,"sender":"<ledgerAccount>","note":"<note>","height":<h>}`, or the ledger reverts `ReplyMismatch`.
8. The payout is stored: recipient, amount, Native receipt id, Native height, EVM block, commitment.
9. `token.transfer(to, amount)`. A false return reverts `TransferFailed`. A short balance reverts in the token. Either way, the Native receipt from step 7 is undone too.
10. `Moved(id, to, refund, amount, receiptId, nativeHeight, commitment)` is emitted.

## How a reader checks both lanes

From an EVM transaction alone:

1. Read the `Moved` event and the call's arguments, including the signature.
2. Recompute the commitment with `commitmentOf`.
3. Query `qday-receipts` for `{"receipt":{"id":<receiptId>}}`.
4. Check the sender is the ledger's `qor1` name, and the note contains `n=<id>` and the commitment.
5. Check the payer's signature against the key `pqcKeyStatus` reports.
6. Compare the Native height with the EVM block. The ledger stores both and does not require them to match. On 22 November 2026 the two successful contract calls stored the same number for both: receipt 4 at height 10543960, receipt 5 at height 10544236. An earlier `eth_call` from an account, in `deployments/preflight.json`, reported a height one above the block. That call did not write a receipt.

## Not in this contract

- A balance cap or a schedule. The payer signs each payout.
- A way to change payer, payee, token or target.
- Any call from Haven Escrow or Haven Steward. They do not use the ledger.

## HavenLedgerQor (native QOR)

`src/HavenLedgerQor.sol` follows the steps above with these differences. On 23 November 2026 it is deployed at `0x087180B80f356AAFB772b091fa7CE5C03675919b` (`qor1ppccpwq0x442ldmjkzgl5l89cqm8tyvm3recw3`).

- Asset: native QOR, the chain's bank coin. The EVM sees it in wei (18 decimals); x/bank sees `uqor` (6 decimals); 1 uqor = 1e12 wei. `amount` is in wei and must be a whole number of uqor, or the call reverts `NotWholeUqor`, so the bank balance moves by exactly `amount / 1e12` uqor.
- Actions: `haven-ledger.qor.pay` and `haven-ledger.qor.refund`. In `argsHash` and the commitment the token is `address(0)`. With the contract address also inside the signed message, a signature for the fUSD ledger cannot be used here and vice versa.
- Note: `haven-ledger v1 n=<nonce> c=0x<commitment> a=<N>uqor`, then ` m=<memo>` if there is a memo. With 1 uqor the note is 96 characters, so a memo can be at most 41 before the Native 140-character limit refuses it.
- Step 9 becomes: check `address(this).balance >= amount` (else `InsufficientBalance(held, needed)`), then `to.call{value: amount}("")` (else `TransferFailed`). Both come after the Native receipt is written and the payout is stored, so a short balance or a recipient that refuses QOR undoes the receipt too. The `lock` modifier stops a reentrant pay or refund.
- Funding: `receive()` is payable and emits `Funded`; a plain bank `MsgSend` to the contract's `qor1` address also works (recorded fund tx `E6FC9770…`).

## Native → EVM: the payer's own `MsgCrossVMCall` (QOR ledger)

The QOR ledger can also be driven from the Native side, with no change to the contract. `pay` and `refund` never read `msg.sender` for authority, so the payer calling directly is one more submitter.

- Transaction: one Native (Cosmos) transaction from the payer's account (`qor1fw43…z4q`), signed with its secp256k1 key and its registered ML-DSA-87 key (`/qorechain.pqc.v1.PQCHybridSignature` extension). It carries `/qorechain.crossvm.v1.MsgCrossVMCall` with `sender` = the payer, `target_vm = "evm"`, `target_contract` = the ledger, `payload` = the ABI calldata of `pay(amount, memo, deadline, signature)`, no funds, `async = false`. `source_vm` is ignored by the chain but must differ from `target_vm` in `ValidateBasic`; the client sends `"cosmwasm"`. Optionally a bank `MsgSend` from the payer to the ledger's `qor1` comes first in the same transaction.
- Execution: `x/crossvm` runs the call on the EVM as the payer's `0x` address, inside the transaction, with no EVM window (the hybrid-signed Native transaction authorises it). Steps 1–10 of `pay` run unchanged: the ML-DSA-87 payout signature is checked by `pqcVerify`, the bridge `0x…0901` writes the receipt as the ledger's `qor1`, and QOR moves to the payee. The block's events show two `crossvm_request`s with the same `msg_index`: `native → evm` (sender the payer, target the ledger) and `evm → cosmwasm` (sender the ledger's `qor1`, target `qday-receipts`), plus the `wasm` `record` event.
- Failure: if any step reverts (a note the book refuses, a short balance after the receipt was written), the message fails, so the whole Native transaction fails in its block with a non-zero code (`crossvm`): the receipt, the payout, the nonce and any bank `MsgSend` before it are all undone. Only the fee is charged.
- What a reader checks, since no Ethereum transaction or log exists for such a call: the Native transaction's messages and hybrid extension, both Cross-VM hops and the receipt event (`src/ts/native-call.ts`), the payer's signature over the ledger's nonce at height − 1 (`eth_call` at that block), the nonce at height (+1 for a payout, unchanged for a failure), `payout(nonce)` (commitment recomputed from the calldata, `receiptId` = the receipt event, `evmBlock` = the transaction height), the receipt's sender and note, and the x/bank `uqor` balances of the payee and the ledger across the block.
- Recorded on 30 November 2026 (`deployments/native/native-<n>.json`; payer nonce at the ledger 2 → 4):
  1. `341B2B16C58686556006F6728C7D3F851E83048D484DFD06A19415056DA830BE`, block 11028651, code 0: payout 2, 100,000 uqor to the payee, receipt 82 (sender `qor1ppccpwq0x442ldmjkzgl5l89cqm8tyvm3recw3`, height 11028651, `evmBlock` 11028651). Payee bank +100,000, ledger −100,000.
  2. `845938AA411F76A9A9ED0C47D31B1D50019E476888DC71999CA96A66CF66AB19`, block 11028668, code 14 (`crossvm`): a 60-character memo, refused by `qday-receipts` (`the note must be 1 to 140 characters`). Nonce stayed 3; payee and ledger bank +0.
  3. `39368BFD7C82EE398A28D564F36A7F0A0E10096CE4570ECBD396876D32AEE75D`, block 11028678, code 0: `MsgSend` 500,000 uqor to the ledger, then payout 3, 200,000 uqor, receipt 83. Ledger bank +300,000, payee +200,000.
  4. `7030605BBC82210C533E9F60C81C0D8B54E78CF5DF8316DAFF46B074533BC629`, block 11028689, code 14 (`crossvm`): `MsgSend` 500,000 uqor, then pay 10 QOR → `InsufficientBalance` after the receipt was written. Nonce stayed 4; ledger and payee bank +0, so the send was undone.
