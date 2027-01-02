import { type ReactNode, useState } from "react";
import { StateBlock } from "../../components/StateBlock";
import { WalletHistory, WalletPayout } from "../../components/WalletPanels";
import { useApiResource } from "../../shared/useApiResource";
import { formatMnt, type Wallet } from "../../shared/wallet";

// The delivery fees a courier earned. The children are shown above the history.
export function CourierWallet({ children }: { children: ReactNode }) {
  const wallet = useApiResource<Wallet>("/wallet", 30_000);
  const [helpOpen, setHelpOpen] = useState(false);

  return (
    <>
      <header className="employee-wallet-header">
        <h2>Миний түрийвч</h2>
        <button aria-expanded={helpOpen} aria-label="Тусламж" onClick={() => setHelpOpen(!helpOpen)} type="button">?</button>
      </header>
      {helpOpen && (
        <p className="wallet-note">
          Захиалга хүргэгдмэгц хүргэлтийн хөлс нь энд орно. «Данс руу татах» дарж хүсэлт илгээхэд админ таны данс руу
          шилжүүлж, танд мэдэгдэл ирнэ.
        </p>
      )}
      <StateBlock loading={wallet.loading} error={wallet.error} empty={!wallet.data}>
        {wallet.data && (
          <>
            <section className="employee-wallet-balance-card" aria-label="Татах боломжтой">
              <div>
                <span>Татах боломжтой</span>
                <strong>{formatMnt(wallet.data.balanceMnt)}</strong>
              </div>
              <i aria-hidden="true">₮</i>
            </section>
            <section className="employee-wallet-breakdown" aria-label="Орлогын задаргаа">
              <article>
                <span>Нийт орлого</span>
                <strong>{formatMnt(wallet.data.earnedMnt)}</strong>
              </article>
              <article>
                <span>Хүргэж байгаа</span>
                <strong>{formatMnt(wallet.data.pendingMnt)}</strong>
              </article>
            </section>
            <WalletPayout onSent={() => wallet.refetch({ silent: true })} wallet={wallet.data} />
            {children}
            <WalletHistory wallet={wallet.data} />
          </>
        )}
      </StateBlock>
    </>
  );
}
