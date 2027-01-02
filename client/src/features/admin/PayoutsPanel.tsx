import { useState } from "react";
import { StateBlock } from "../../components/StateBlock";
import { postJson } from "../../shared/api";
import { formatOrderDateTime } from "../../shared/orderStatus";
import { useApiResource } from "../../shared/useApiResource";
import { formatMnt, payoutStatusLabels } from "../../shared/wallet";

type Payout = {
  id: string;
  kind: "courier" | "store";
  status: "requested" | "paid" | "rejected";
  requestedAt: string;
  reviewedAt: string | null;
  amountMnt: number;
  bankName: string;
  accountNo: string;
  accountName: string;
  name: string;
  phone: string | null;
  reason: string;
};

type Share = { totalMnt: number; paidOutMnt: number };

type Payouts = { open: Payout[]; done: Payout[]; stores: Share; couriers: Share; platformMnt: number };

const kindLabels = { courier: "Хүргэлтийн ажилтан", store: "Дэлгүүр" };

function CopyButton({ value, label }: { value: string; label: string }) {
  const [result, setResult] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setResult("Хуулсан");
    } catch {
      setResult("Болсонгүй");
    }
    window.setTimeout(() => setResult(""), 1500);
  }

  return <button aria-label={label} className="payout-copy" onClick={copy} type="button">{result || "Хуулах"}</button>;
}

// Withdrawals of couriers and stores. QPay cannot send money, so the admin makes
// the transfer in the bank's own app and marks it here.
export function PayoutsPanel({ onNotice }: { onNotice: (notice: string) => void }) {
  const payouts = useApiResource<Payouts>("/payouts", 20_000);
  const [savingId, setSavingId] = useState("");

  async function finish(payout: Payout, paid: boolean) {
    const reason = paid ? "" : window.prompt(`${payout.name}: татгалзах шалтгаанаа бичнэ үү. Хүсэлт гаргагчид харагдана.`)?.trim();
    if (!paid && !reason) return;
    const question = `${formatMnt(payout.amountMnt)}\n${payout.bankName} · ${payout.accountNo}\n${payout.accountName}\n\nБанкаар шилжүүлсэн үү?`;
    if (paid && !window.confirm(question)) return;

    setSavingId(payout.id);
    try {
      await postJson(`/payouts/${payout.id}`, { paid, reason });
      onNotice(paid ? "Шилжүүлсэн гэж тэмдэглэлээ." : "Татгалзлаа. Мөнгө хэтэвчинд нь буцаж орлоо.");
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Алдаа гарлаа. Дахин оролдоно уу.");
    } finally {
      await payouts.refetch({ silent: true });
      setSavingId("");
    }
  }

  function renderPayout(payout: Payout) {
    return (
      <li key={payout.id}>
        <div>
          <strong>{payout.name}</strong>
          <small>{[kindLabels[payout.kind], payout.phone, formatOrderDateTime(payout.requestedAt)].filter(Boolean).join(" · ")}</small>
        </div>
        <div>
          <strong>{formatMnt(payout.amountMnt)}</strong>
          {payout.status === "requested" && <CopyButton label="Дүн хуулах" value={String(payout.amountMnt)} />}
        </div>
        <div>
          <span>{payout.bankName} · {payout.accountNo}</span>
          {payout.status === "requested" && <CopyButton label="Дансны дугаар хуулах" value={payout.accountNo} />}
          <small>{payout.accountName}</small>
        </div>
        {payout.status === "requested" ? (
          <div className="payout-actions">
            <button disabled={savingId === payout.id} onClick={() => finish(payout, true)} type="button">Шилжүүлсэн</button>
            <button disabled={savingId === payout.id} onClick={() => finish(payout, false)} type="button">Татгалзах</button>
          </div>
        ) : (
          <div>
            <span className={`admin-pill ${payout.status === "paid" ? "success" : "danger"}`}>{payoutStatusLabels[payout.status]}</span>
            <small>{[formatOrderDateTime(payout.reviewedAt), payout.reason].filter(Boolean).join(" · ")}</small>
          </div>
        )}
      </li>
    );
  }

  function renderShare(label: string, { totalMnt, paidOutMnt }: Share) {
    return (
      <article className="platform-kpi">
        <span>{label}</span>
        <strong>{formatMnt(totalMnt - paidOutMnt)}</strong>
        <em>Нийт {formatMnt(totalMnt)} · шилжүүлсэн {formatMnt(paidOutMnt)}</em>
      </article>
    );
  }

  return (
    <StateBlock loading={payouts.loading} error={payouts.error} empty={!payouts.data}>
      {payouts.data && (
        <section className="dashboard-overview">
          <div className="dashboard-stats payout-shares" aria-label="Хэрэглэгчдийн төлсөн мөнгөний хуваарилалт">
            {renderShare("Дэлгүүрүүдэд өгөх", payouts.data.stores)}
            {renderShare("Хүргэлтийн ажилчдад өгөх", payouts.data.couriers)}
            <article className="platform-kpi">
              <span>AmarGo-гийн орлого</span>
              <strong>{formatMnt(payouts.data.platformMnt)}</strong>
              <em>Захиалга бүрийн үйлчилгээний хөлс</em>
            </article>
          </div>
          <article className="platform-card">
            <div className="platform-card-head">
              <h2>Шилжүүлэх хүсэлт</h2>
              <span>{payouts.data.open.length}</span>
            </div>
            <ul className="payout-list">
              {payouts.data.open.map(renderPayout)}
              {!payouts.data.open.length && <li>Хүлээгдэж буй хүсэлт алга.</li>}
            </ul>
          </article>
          {payouts.data.done.length > 0 && (
            <article className="platform-card">
              <div className="platform-card-head">
                <h2>Дууссан</h2>
                <span>{payouts.data.done.length}</span>
              </div>
              <ul className="payout-list">{payouts.data.done.map(renderPayout)}</ul>
            </article>
          )}
        </section>
      )}
    </StateBlock>
  );
}
