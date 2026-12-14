import {
  MAX_PAISE,
  formatPaise,
  isSettlementExpense,
  parseMoneyInput,
  splitEquallyInPaise,
} from "./money";

test("parseMoneyInput handles strict 2-decimal paise without floating-point drift", () => {
  expect(parseMoneyInput("19.99")).toEqual({ valid: true, paise: 1999, error: "" });
  expect(parseMoneyInput("100")).toEqual({ valid: true, paise: 10000, error: "" });
  expect(parseMoneyInput("0.01")).toEqual({ valid: true, paise: 1, error: "" });

  expect(parseMoneyInput("10.129").valid).toBe(false);
  expect(parseMoneyInput("0").valid).toBe(false);
  expect(parseMoneyInput("-5").valid).toBe(false);
  expect(parseMoneyInput(String(MAX_PAISE / 100 + 0.01)).valid).toBe(false);
});

test("splitEquallyInPaise distributes remainder paise exactly", () => {
  expect(splitEquallyInPaise(10000, 1)).toEqual([10000]);
  expect(splitEquallyInPaise(10000, 2)).toEqual([5000, 5000]);
  expect(splitEquallyInPaise(1000, 3)).toEqual([334, 333, 333]);
});

test("isSettlementExpense distinguishes new expenses titled SETTLEMENT from real settlements", () => {
  expect(isSettlementExpense({ kind: "settlement", title: "SETTLEMENT" })).toBe(true);
  expect(isSettlementExpense({ title: "SETTLEMENT" })).toBe(true);
  expect(isSettlementExpense({ kind: "expense", title: "SETTLEMENT" })).toBe(false);
});

test("formatPaise formats magnitudes cleanly without negative sign", () => {
  expect(formatPaise(-5000)).toBe("₹50.00");
  expect(formatPaise(5000)).toBe("₹50.00");
  expect(formatPaise(0)).toBe("₹0.00");
});
