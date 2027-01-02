export type WalletEntry = {
  id: string;
  type: "income" | "payout";
  title: string;
  amountMnt: number;
  at: string;
  status?: "requested" | "paid" | "rejected";
  reason?: string;
};

// What the platform owes a courier or a store.
export type Wallet = {
  balanceMnt: number;
  pendingMnt: number;
  requestedMnt: number;
  paidOutMnt: number;
  earnedMnt: number;
  account: { bankName: string; accountNo: string; accountName: string } | null;
  history: WalletEntry[];
};

export const payoutStatusLabels = {
  requested: "Хүлээгдэж буй",
  paid: "Шилжүүлсэн",
  rejected: "Татгалзсан",
};

export const bankNames = [
  "Хаан банк",
  "Голомт банк",
  "Худалдаа хөгжлийн банк",
  "Хас банк",
  "Төрийн банк",
  "М банк",
  "Капитрон банк",
  "Богд банк",
  "Ариг банк",
  "Тээвэр хөгжлийн банк",
  "Үндэсний хөрөнгө оруулалтын банк",
  "Чингис хаан банк",
  "Кредит банк",
  "Бусад банк",
];

export function formatMnt(amountMnt: number | string) {
  return `₮${Number(amountMnt || 0).toLocaleString("mn-MN")}`;
}
