export const MAX_PAISE = 100000000;

export function parseMoneyInput(rawValue) {
  const str = String(rawValue ?? "").trim();
  if (!str) return { valid: false, paise: 0, error: "" };

  if (!/^\d+(\.\d*)?$/.test(str)) {
    return { valid: false, paise: 0, error: "Enter a valid positive amount." };
  }

  const [whole, fraction = ""] = str.split(".");
  if (fraction.length > 2) {
    return { valid: false, paise: 0, error: "Use at most 2 decimal places (paise)." };
  }

  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise) || paise <= 0) {
    return { valid: false, paise: 0, error: "Amount must be greater than ₹0.00." };
  }

  if (paise > MAX_PAISE) {
    return { valid: false, paise: 0, error: "Amount cannot exceed ₹10,00,000.00." };
  }

  return { valid: true, paise, error: "" };
}

export function formatPaise(paise) {
  const value = Number(paise || 0);
  return `₹${(Math.abs(value) / 100).toFixed(2)}`;
}

export function paiseToInput(paise) {
  return (Number(paise || 0) / 100).toFixed(2);
}

export function splitEquallyInPaise(totalPaise, participantCount) {
  if (totalPaise <= 0 || participantCount <= 0) return [];
  const baseShare = Math.floor(totalPaise / participantCount);
  let remainder = totalPaise % participantCount;
  const shares = [];
  for (let i = 0; i < participantCount; i++) {
    shares.push(baseShare + (remainder-- > 0 ? 1 : 0));
  }
  return shares;
}

export function isSettlementExpense(expense) {
  if (!expense) return false;
  return expense.kind === "settlement" || (!expense.kind && expense.title === "SETTLEMENT");
}

export function createIdempotencyKey() {
  if (typeof window !== "undefined" && window.crypto?.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
}
