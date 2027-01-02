import { type FormEvent, useState } from "react";
import { postJson } from "../shared/api";
import { formatOrderDateTime } from "../shared/orderStatus";
import { bankNames, formatMnt, payoutStatusLabels, type Wallet } from "../shared/wallet";

// Asks the admin to transfer money from the wallet to a bank account.
export function WalletPayout({ wallet, onSent }: { wallet: Wallet; onSent: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");

  function openForm() {
    setAmount(String(wallet.balanceMnt));
    setError("");
    setOpen(true);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const account = Object.fromEntries(new FormData(event.currentTarget));
    const question = `${formatMnt(amount)}\n${account.bankName} · ${account.accountNo}\n${account.accountName}\n\nЭнэ данс руу татах хүсэлт илгээх үү?`;
    if (!window.confirm(question)) return;

    setSending(true);
    setError("");
    try {
      await postJson("/wallet/payouts", { ...account, amountMnt: Number(amount) });
      await onSent();
      setOpen(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Хүсэлт илгээгдсэнгүй. Дахин оролдоно уу.");
    } finally {
      setSending(false);
    }
  }

  if (wallet.requestedMnt) {
    return (
      <p className="wallet-note" role="status">
        <b>{formatMnt(wallet.requestedMnt)}</b> татах хүсэлт илгээсэн. Админ данс руу чинь шилжүүлмэгц мэдэгдэл ирнэ.
      </p>
    );
  }

  if (!open) {
    return (
      <button className="wallet-withdraw" disabled={wallet.balanceMnt <= 0} onClick={openForm} type="button">
        Данс руу татах
      </button>
    );
  }

  return (
    <form className="wallet-form" onSubmit={send}>
      <label>
        Татах дүн (дээд тал нь {formatMnt(wallet.balanceMnt)})
        <input
          autoComplete="off"
          inputMode="numeric"
          onChange={(event) => setAmount(event.target.value.replace(/\D/g, ""))}
          required
          value={amount}
        />
      </label>
      <label>
        Банк
        <select defaultValue={wallet.account?.bankName ?? ""} name="bankName" required>
          <option disabled value="">Банкаа сонгоно уу</option>
          {bankNames.map((name) => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label>
        Дансны дугаар эсвэл IBAN
        <input
          autoCapitalize="characters"
          autoComplete="off"
          defaultValue={wallet.account?.accountNo ?? ""}
          maxLength={30}
          name="accountNo"
          placeholder="MN..."
          required
        />
      </label>
      <label>
        Данс эзэмшигчийн нэр
        <input autoComplete="name" defaultValue={wallet.account?.accountName ?? ""} maxLength={80} name="accountName" required />
      </label>
      {error && <p className="wallet-error" role="alert">{error}</p>}
      <button className="wallet-withdraw" disabled={sending} type="submit">{sending ? "Илгээж байна..." : "Хүсэлт илгээх"}</button>
      <button className="wallet-cancel" disabled={sending} onClick={() => setOpen(false)} type="button">Болих</button>
    </form>
  );
}

// Money that came in from orders and went out to the bank, newest first.
export function WalletHistory({ wallet }: { wallet: Wallet }) {
  const [showAll, setShowAll] = useState(false);
  const shortLength = 4;

  return (
    <section className="wallet-history" aria-label="Гүйлгээний түүх">
      <header>
        <h3>Гүйлгээний түүх</h3>
        {wallet.history.length > shortLength && (
          <button onClick={() => setShowAll(!showAll)} type="button">{showAll ? "Хураах" : "Бүгдийг харах"}</button>
        )}
      </header>
      {wallet.history.slice(0, showAll ? undefined : shortLength).map((entry) => (
        <article className={`is-${entry.status ?? "income"}`} key={entry.id}>
          <div>
            <strong>{entry.title}</strong>
            <small>{formatOrderDateTime(entry.at)}</small>
            {entry.reason && <small>{entry.reason}</small>}
          </div>
          <div>
            <b>{entry.type === "income" ? "+" : "−"}{formatMnt(entry.amountMnt)}</b>
            <small>{entry.status ? payoutStatusLabels[entry.status] : "Орлого"}</small>
          </div>
        </article>
      ))}
      {!wallet.history.length && <p>Одоогоор гүйлгээ алга.</p>}
    </section>
  );
}
