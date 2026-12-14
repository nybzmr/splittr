const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createLedgerState,
  applyEntryToState,
  finalizeLedgerState,
  computeOptimisedDebts,
} = require("../controllers/helpers");

function runLedger(entries, members = ["alice", "bob", "charlie", "dave"]) {
  const state = createLedgerState([], [], members);
  for (const entry of entries) {
    applyEntryToState(state, entry);
  }
  return finalizeLedgerState("group1", state, members);
}

test("paying for someone else only assigns 100% debt to the borrower and 0 share to lender", () => {
  const result = runLedger(
    [{ lender: "alice", borrowers: [["bob", 10000]], amount: 10000, kind: "expense" }],
    ["alice", "bob"],
  );

  assert.deepEqual(
    result.directDebts.map(({ from, to, amount }) => ({ from, to, amount })),
    [{ from: "bob", to: "alice", amount: 10000 }],
  );
  assert.deepEqual(
    result.userDebts.map(({ username, netDebt }) => ({ username, netDebt })),
    [
      { username: "alice", netDebt: -10000 },
      { username: "bob", netDebt: 10000 },
    ],
  );
});

test("paying for multiple others only splits 100% across borrowers", () => {
  const result = runLedger(
    [
      {
        lender: "alice",
        borrowers: [
          ["bob", 5000],
          ["charlie", 5000],
        ],
        amount: 10000,
        kind: "expense",
      },
    ],
    ["alice", "bob", "charlie"],
  );

  assert.deepEqual(
    result.directDebts.map(({ from, to, amount }) => ({ from, to, amount })),
    [
      { from: "bob", to: "alice", amount: 5000 },
      { from: "charlie", to: "alice", amount: 5000 },
    ],
  );
  const aliceDebt = result.userDebts.find((u) => u.username === "alice");
  assert.equal(aliceDebt.netDebt, -10000);
});

test("circular 3-way debts cancel out completely", () => {
  const result = runLedger(
    [
      { lender: "alice", borrowers: [["bob", 10000]], amount: 10000 },
      { lender: "bob", borrowers: [["charlie", 10000]], amount: 10000 },
      { lender: "charlie", borrowers: [["alice", 10000]], amount: 10000 },
    ],
    ["alice", "bob", "charlie"],
  );

  assert.equal(result.directDebts.length, 0);
  assert.equal(result.optimisedDebts.length, 0);
  assert.deepEqual(
    result.userDebts.map(({ username, netDebt }) => ({ username, netDebt })),
    [
      { username: "alice", netDebt: 0 },
      { username: "bob", netDebt: 0 },
      { username: "charlie", netDebt: 0 },
    ],
  );
});

test("Smart Split settlement (partial and full) resolves chain debts without leaving ghost cycles", () => {
  const initial = runLedger(
    [
      { lender: "alice", borrowers: [["bob", 10000]], amount: 10000, kind: "expense" },
      { lender: "bob", borrowers: [["charlie", 10000]], amount: 10000, kind: "expense" },
    ],
    ["alice", "bob", "charlie"],
  );

  assert.deepEqual(
    initial.optimisedDebts.map(({ from, to, amount }) => ({ from, to, amount })),
    [{ from: "charlie", to: "alice", amount: 10000 }],
  );

  // Partial Smart Split settlement: charlie pays alice 4000
  const partial = runLedger(
    [
      { lender: "alice", borrowers: [["bob", 10000]], amount: 10000, kind: "expense" },
      { lender: "bob", borrowers: [["charlie", 10000]], amount: 10000, kind: "expense" },
      { lender: "charlie", borrowers: [["alice", 4000]], amount: 4000, kind: "settlement" },
    ],
    ["alice", "bob", "charlie"],
  );

  assert.deepEqual(
    partial.directDebts.map(({ from, to, amount }) => ({ from, to, amount })),
    [
      { from: "bob", to: "alice", amount: 6000 },
      { from: "charlie", to: "bob", amount: 6000 },
    ],
  );
  assert.deepEqual(
    partial.optimisedDebts.map(({ from, to, amount }) => ({ from, to, amount })),
    [{ from: "charlie", to: "alice", amount: 6000 }],
  );

  // Remaining Smart Split settlement: charlie pays alice 6000
  const settled = runLedger(
    [
      { lender: "alice", borrowers: [["bob", 10000]], amount: 10000, kind: "expense" },
      { lender: "bob", borrowers: [["charlie", 10000]], amount: 10000, kind: "expense" },
      { lender: "charlie", borrowers: [["alice", 4000]], amount: 4000, kind: "settlement" },
      { lender: "charlie", borrowers: [["alice", 6000]], amount: 6000, kind: "settlement" },
    ],
    ["alice", "bob", "charlie"],
  );

  assert.equal(settled.directDebts.length, 0);
  assert.equal(settled.optimisedDebts.length, 0);
  assert.ok(settled.userDebts.every((u) => u.netDebt === 0));
});

test("clearing a debt via settlement entry stays cleared after editing/rebuilding earlier expenses", () => {
  const afterClearAndEdit = runLedger(
    [
      { lender: "alice", borrowers: [["bob", 5000]], amount: 10000, kind: "expense" },
      // Clear debt recorded as a settlement: bob pays alice 5000
      { lender: "bob", borrowers: [["alice", 5000]], amount: 5000, kind: "settlement" },
      // Another expense later edited from 2000 to 3000
      { lender: "charlie", borrowers: [["alice", 3000]], amount: 3000, kind: "expense" },
    ],
    ["alice", "bob", "charlie"],
  );

  assert.deepEqual(
    afterClearAndEdit.directDebts.map(({ from, to, amount }) => ({ from, to, amount })),
    [{ from: "alice", to: "charlie", amount: 3000 }],
  );
  const bob = afterClearAndEdit.userDebts.find((u) => u.username === "bob");
  assert.equal(bob.netDebt, 0);
});

test("computeOptimisedDebts never increases transfer count beyond direct debts (fixes min-heap counterexample)", () => {
  // Direct debts: b->c: 10, a->d: 5, e->d: 15 (3 transfers)
  const netDebts = new Map([
    ["a", 500],
    ["b", 1000],
    ["e", 1500],
    ["c", -1000],
    ["d", -2000],
  ]);
  const directDebts = [
    { from: "a", to: "d", amount: 500 },
    { from: "b", to: "c", amount: 1000 },
    { from: "e", to: "d", amount: 1500 },
  ];

  const optimised = computeOptimisedDebts(netDebts, directDebts);
  assert.ok(optimised.length <= directDebts.length, `Expected <= 3 transfers, got ${optimised.length}`);
  assert.equal(optimised.length, 3);
});

test("computeOptimisedDebts reduces subset-matched balances strictly below direct debt count", () => {
  const result = runLedger(
    [
      { lender: "c", borrowers: [["a", 500], ["b", 500]], amount: 1000 },
      { lender: "d", borrowers: [["a", 500], ["e", 1500]], amount: 2000 },
    ],
    ["a", "b", "c", "d", "e"],
  );

  assert.equal(result.directDebts.length, 4);
  assert.equal(result.optimisedDebts.length, 3);

  // Verify net balance conservation of optimised debts
  const check = new Map();
  for (const { from, to, amount } of result.optimisedDebts) {
    check.set(from, (check.get(from) || 0) + amount);
    check.set(to, (check.get(to) || 0) - amount);
  }
  for (const { username, netDebt } of result.userDebts) {
    assert.equal(check.get(username) || 0, netDebt);
  }
});

test("computeOptimisedDebts handles > 12 active non-zero users via max-heap fallback cleanly", () => {
  const netDebts = new Map();
  for (let i = 1; i <= 14; i++) {
    netDebts.set(`d${i}`, i * 100);
    netDebts.set(`c${i}`, -i * 100 - 1);
  }
  // Balance exact sum to 0 by adjusting c14
  netDebts.set("c14", netDebts.get("c14") + 14);

  const optimised = computeOptimisedDebts(netDebts, []);
  const verify = new Map();
  for (const t of optimised) {
    assert.ok(t.amount > 0);
    verify.set(t.from, (verify.get(t.from) || 0) + t.amount);
    verify.set(t.to, (verify.get(t.to) || 0) - t.amount);
  }
  for (const [user, net] of netDebts.entries()) {
    assert.equal(verify.get(user) || 0, net);
  }
});

test("deleting all expenses retains zeroed userDebts for all group members", () => {
  const result = runLedger([], ["alice", "bob"]);
  assert.equal(result.directDebts.length, 0);
  assert.equal(result.optimisedDebts.length, 0);
  assert.deepEqual(
    result.userDebts.map(({ username, netDebt }) => ({ username, netDebt })),
    [
      { username: "alice", netDebt: 0 },
      { username: "bob", netDebt: 0 },
    ],
  );
});
