function invalid(message) {
  return Object.assign(new Error(message), { statusCode: 400, code: "VALIDATION_ERROR" });
}

// The check digits of an IBAN give away a mistyped or swapped digit (ISO 13616).
function validIban(iban) {
  const digits = `${iban.slice(4)}${iban.slice(0, 4)}`.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  return BigInt(digits) % 97n === 1n;
}

// The bank account a withdrawal goes to. Transfers between two banks need the IBAN
// (MN and 18 digits); within one bank the account's own number is enough.
export function readBankAccount({ bankName, accountNo, accountName } = {}) {
  const account = {
    bankName: String(bankName ?? "").trim(),
    accountNo: String(accountNo ?? "").replace(/[\s-]/g, "").toUpperCase(),
    accountName: String(accountName ?? "").trim().replace(/\s+/g, " "),
  };

  if (!account.bankName || account.bankName.length > 60) throw invalid("Банкаа сонгоно уу.");
  if (!/^(\d{8,12}|MN\d{18})$/.test(account.accountNo)) {
    throw invalid("Дансны дугаараа шалгана уу: 8-12 орон, эсвэл MN-ээр эхэлсэн 20 тэмдэгттэй IBAN.");
  }
  if (account.accountNo.startsWith("MN") && !validIban(account.accountNo)) {
    throw invalid("IBAN дугаар буруу байна. Дахин шалгаж бичнэ үү.");
  }
  if (account.accountName.length < 2 || account.accountName.length > 80) {
    throw invalid("Данс эзэмшигчийн нэрийг бичнэ үү.");
  }
  return account;
}
