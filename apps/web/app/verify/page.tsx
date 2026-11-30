import { NativePanel } from "@/components/native-panel";
import { SpoofCard } from "@/components/spoof-card";
import { StealPanel } from "@/components/steal-panel";
import { VerifyBoard, type SectionInfo } from "@/components/verify-board";
import { VerifyDesk } from "@/components/verify-desk";
import scenes from "@/lib/fixtures/scenes.json";
import { hasNativeCalls, nativeCalls } from "@/lib/native-calls";
import { hasQorScenes, qorScenes } from "@/lib/qor-scenes";
import { verifyLedgerReceipt } from "@/lib/receipt";
import { PREFLIGHT_RECEIPT } from "@/lib/spoof";
import { ATTACKS } from "@/lib/steal";

const H2 = "max-w-[28ch] text-[26px] leading-[1.1] font-medium tracking-[-0.03em] sm:text-[32px]";

export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ check?: string }> }) {
  const params = await searchParams;
  // The spoofed receipt needs no read: the same sender check the scenes use, run on a receipt the ledger did not write.
  const spoof = verifyLedgerReceipt(PREFLIGHT_RECEIPT, scenes.ledgerAccount);

  const sections: SectionInfo[] = [
    {
      key: "fusd",
      label: "fUSD ledger",
      unit: "scenes",
      total: scenes.scenes.length,
      proves: "Each fUSD payout and its Native receipt land in one transaction, and every bad call is refused whole.",
      panel: (
        <section id="fusd" aria-labelledby="fusd-heading" className="scroll-mt-20">
          <h2 id="fusd-heading" className={H2}>
            The fUSD ledger. <span className="serif text-muted">Seven recorded scenes.</span>
          </h2>
          <p className="mt-4 max-w-[62ch] text-[16px] leading-[1.6] text-muted">
            Each scene is read from the testnet. The page decodes the call, checks the payer&apos;s ML-DSA-87 signature, and
            reads the Native receipt through this site. A receipt counts only when its sender is the ledger&apos;s own qor1 address
            (<span className="num text-[14px] break-all text-ink">{scenes.ledgerAccount}</span>). A failure to reach the testnet is not a pass. Nothing is sent.
          </p>
          <div className="mt-6">
            <VerifyDesk autostart={params.check === "1"} />
          </div>
        </section>
      ),
    },
    ...(hasQorScenes()
      ? [
          {
            key: "qor" as const,
            label: "QOR ledger",
            unit: "scenes",
            total: qorScenes.scenes.length,
            proves: "Native QOR payouts land in the payee's bank balance, by exactly the amount the receipt names.",
            panel: (
              <section id="qor" aria-labelledby="qor-ledger" className="scroll-mt-20">
                <h2 id="qor-ledger" className={H2}>
                  Native QOR. <span className="serif text-muted">The payout is a bank balance.</span>
                </h2>
                <p className="mt-4 max-w-[62ch] text-[16px] leading-[1.6] text-muted">
                  A second ledger pays native QOR instead of fUSD. The EVM denom on this chain is uqor, so the payout lands in the
                  recipient&apos;s x/bank balance in the same transaction as the receipt. Each payout is also checked on the bank lane:
                  the recipient&apos;s uqor balance across that block must change by exactly the payout. Ledger{" "}
                  <span className="num text-[14px] break-all text-ink">{qorScenes.ledgerAccount}</span>
                  {qorScenes.recordedOn ? `, recorded ${qorScenes.recordedOn}` : ""}.
                </p>
                <div className="mt-6">
                  <VerifyDesk autostart={false} asset="qor" />
                </div>
              </section>
            ),
          },
        ]
      : []),
    {
      key: "native",
      label: "Native calls",
      unit: hasNativeCalls() ? "calls" : "planned",
      total: nativeCalls.calls.length,
      proves: "The payer alone signs one Native transaction that pays through the EVM and back; a failing one rolls back whole.",
      panel: <NativePanel />,
    },
    {
      key: "steal",
      label: "Try to steal it",
      unit: "attacks",
      total: ATTACKS.length,
      proves: "Forged, replayed and redirected payouts, simulated live against the deployed contracts, are refused.",
      panel: <StealPanel />,
    },
    {
      key: "spoof",
      label: "Spoofed receipt",
      unit: "example",
      total: 1,
      proves: "A receipt written by anyone but the ledger does not count, even with the ledger's exact note.",
      initial: {
        state: "done",
        total: 1,
        checked: 1,
        matched: spoof.ok ? 0 : 1,
        mismatched: spoof.ok ? 1 : 0,
        offline: 0,
        text: spoof.ok ? "Accepted: this example should have been rejected" : "Rejected: its sender is not the ledger",
      },
      panel: <SpoofCard />,
    },
  ];

  return (
    <main className="mx-auto max-w-[1080px] px-5 pt-8 pb-28 sm:pt-10">
      <p className="num text-[12px] tracking-[0.14em] text-muted uppercase">
        {scenes.network} · EVM chain {scenes.chainId}
      </p>
      <h1 className="mt-3 max-w-[18ch] text-[34px] leading-[1.08] font-medium tracking-[-0.03em] sm:text-[44px]">
        Verify <span className="serif text-muted">both lanes.</span>
      </h1>
      <VerifyBoard
        sections={sections}
        intro={
          <p className="max-w-[72ch] text-[16px] leading-[1.6] text-muted">
            Every check below reads the QoreChain testnet from your browser: the EVM transaction, the payer&apos;s ML-DSA-87
            signature, and the Native receipt or bank balance it must name. Nothing is signed or sent, and a failure to reach the
            testnet is never shown as a pass. The scenes were recorded; to trigger something yourself,{" "}
            <a href="#steal" className="text-ink underline underline-offset-4">
              try to steal it
            </a>
            .
          </p>
        }
      />
    </main>
  );
}
