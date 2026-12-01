# Shot list

The film is recorded: [demo video (2:56)](https://drive.google.com/file/d/12xlVsZfchazik2ovnh4zzk7lRcSDbljT/view), a motion-graphics explainer built from the recorded evidence plus an unedited recording of the live `/verify` and `/verify#steal` pages (30 November 2026 cut). What follows is the original shot list (planned at 3 minutes, written before filming, when `/verify` had only the **Verify both lanes** button; it now opens with **Verify everything**); the final cut differs.

Say the words as written. Do not add a wallet, a new transaction, or a third name. The hashes are already on testnet. Opening one does not send a transaction.

| Time | Shot | Where | Say this |
| --- | --- | --- | --- |
| 0:00–0:20 | The one rule | The README, first line | "fUSD leaves only for the two names on the line. It needs a fresh ML-DSA-87 signature from the payer, and a receipt in qday-receipts. If either lane refuses, neither changes." |
| 0:20–1:10 | Scene 1, both lanes | The EVM transaction `0x915c5f80901db1c4097ca1d766a07e86876dd41bf9050a4b37f4a50593e468a3` beside receipt 4 | "This pay already happened on 22 November 2026. The EVM transaction and receipt 4 are the same payout. The sender is the ledger's own qor1. The note begins haven-ledger v1 n=0. Both lanes moved. The payee received 100000. The ledger kept 900000." |
| 1:10–1:55 | Scene 3, the centre | The reverted transaction `0x5fa5d1bcab4e0fc6282fd9b823eae62c66bd64782708ea06869d04b41d087d4f` | "This is the one that has to fail together. The pay asked for 5000000. The ledger held 900000. The transaction reverted. The Native count stayed 4. Neither lane changed." |
| 1:55–2:25 | Scenes 4 and 5 | `0x5db0afa49e3ec28c2359ca3c1a40b0ec5538ecdd54894f82b8f0c15cbd0fbfad` and `0xc78e0efe3806c3d032fda2374551359246d0f1dadd936d0107a5f63dca2a4677` | "A junk signature is SignatureInvalid. The scene 1 signature, sent again, is SignatureInvalid. The count stayed 4." |
| 2:25–2:40 | Scene 7 | `deployments/scene-7.json` | "Refused before broadcast; there is no hash." |
| 2:40–2:50 | Verify both lanes | `/verify` | "Verify both lanes reads the testnet. It does not trust this page's list. Scene 1 agrees on both lanes. Receipt 4 names the ledger. Scene 3 reverted and wrote no payout." |
| 2:50–3:00 | The repository | https://github.com/datharnu/haven-ledger | "The hashes are in the repository. npm run evidence re-checks both lanes. It needs no key. The film is not a transaction." |

Verify both lanes reads the testnet from `/verify`. It does not trust the list on the page. Scene 1 agrees on both lanes. Scene 3 reverted and wrote no payout.

