const mongoose = require("mongoose");
const Heap = require("heap");
const debtModel = require("../../models/debt");
const userDebtModel = require("../../models/user_debt");
const optimisedDebtModel = require("../../models/optimised_debt");
const groupModel = require("../../models/group");

const MAX_TRANSACTION_ATTEMPTS = 5;
const EXACT_OPTIMISE_NODE_LIMIT = 12;

function getSessionOptions(session) {
  return session ? { session } : {};
}

function withSession(query, session) {
  return session ? query.session(session) : query;
}

function isTransientTransactionError(error) {
  return typeof error?.hasErrorLabel === "function" && error.hasErrorLabel("TransientTransactionError");
}

function isSettlementEntry(entry) {
  return entry?.kind === "settlement" || (!entry?.kind && entry?.title === "SETTLEMENT");
}

exports.isSettlementEntry = isSettlementEntry;

exports.withTransaction = async function (work) {
  for (let attempt = 1; attempt <= MAX_TRANSACTION_ATTEMPTS; attempt++) {
    try {
      return await mongoose.connection.transaction(work);
    } catch (error) {
      if (attempt === MAX_TRANSACTION_ATTEMPTS || !isTransientTransactionError(error)) throw error;
    }
  }
};

exports.assertUsersInGroup = async function (groupId, usernames, session = null) {
  const uniqueUsernames = [...new Set(usernames)];
  const group = await withSession(
    groupModel.findById(groupId).populate("members", "username").select("members"),
    session,
  ).lean();
  if (!group) {
    const error = new Error("Group not found.");
    error.name = "RequestValidationError";
    error.statusCode = 404;
    throw error;
  }

  const memberUsernames = new Set(
    (group.members || [])
      .map((member) => member?.username)
      .filter((username) => typeof username === "string"),
  );
  const missing = uniqueUsernames.filter((username) => !memberUsernames.has(username));
  if (missing.length > 0) {
    const error = new Error(
      `User${missing.length === 1 ? "" : "s"} must belong to this group: ${missing.join(", ")}.`,
    );
    error.name = "RequestValidationError";
    error.statusCode = 400;
    throw error;
  }

  return [...memberUsernames];
};

function getOrCreateNeighborMap(edgeMap, from) {
  let neighbors = edgeMap.get(from);
  if (!neighbors) {
    neighbors = new Map();
    edgeMap.set(from, neighbors);
  }
  return neighbors;
}

function findShortestPath(edgeMap, start, target) {
  if (start === target) return [];
  const queue = [start];
  const parent = new Map([[start, null]]);

  while (queue.length > 0) {
    const current = queue.shift();
    const neighbors = edgeMap.get(current);
    if (!neighbors) continue;

    const sortedTargets = [...neighbors.keys()].sort();
    for (const next of sortedTargets) {
      if ((neighbors.get(next) || 0) <= 0 || parent.has(next)) continue;
      parent.set(next, current);
      if (next === target) {
        const path = [];
        let node = target;
        while (node !== start) {
          const prev = parent.get(node);
          path.push([prev, node]);
          node = prev;
        }
        path.reverse();
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

function addDirectedEdgeWithCycleCancel(edgeMap, from, to, amount) {
  if (from === to || amount <= 0) return;

  let remaining = amount;
  while (remaining > 0) {
    const path = findShortestPath(edgeMap, to, from);
    if (!path) break;

    let bottleneck = remaining;
    for (const [u, v] of path) {
      const weight = edgeMap.get(u)?.get(v) || 0;
      if (weight < bottleneck) bottleneck = weight;
    }

    for (const [u, v] of path) {
      const neighbors = edgeMap.get(u);
      const nextWeight = (neighbors.get(v) || 0) - bottleneck;
      if (nextWeight <= 0) {
        neighbors.delete(v);
        if (neighbors.size === 0) edgeMap.delete(u);
      } else {
        neighbors.set(v, nextWeight);
      }
    }
    remaining -= bottleneck;
  }

  if (remaining > 0) {
    const neighbors = getOrCreateNeighborMap(edgeMap, from);
    neighbors.set(to, (neighbors.get(to) || 0) + remaining);
  }
}

function edgeMapToList(edgeMap) {
  const list = [];
  const fromKeys = [...edgeMap.keys()].sort();
  for (const from of fromKeys) {
    const neighbors = edgeMap.get(from);
    const toKeys = [...neighbors.keys()].sort();
    for (const to of toKeys) {
      const amount = neighbors.get(to);
      if (amount > 0) list.push({ from, to, amount });
    }
  }
  return list;
}

function greedyMaxHeapMatch(balances) {
  const maxHeapDebt = new Heap((a, b) => b.amount - a.amount || a.username.localeCompare(b.username));
  const maxHeapCredit = new Heap((a, b) => b.amount - a.amount || a.username.localeCompare(b.username));

  for (const item of balances) {
    if (item.amount > 0) maxHeapDebt.push({ username: item.username, amount: item.amount });
    else if (item.amount < 0) maxHeapCredit.push({ username: item.username, amount: -item.amount });
  }

  const transfers = [];
  while (!maxHeapDebt.empty() && !maxHeapCredit.empty()) {
    const debtor = maxHeapDebt.pop();
    const creditor = maxHeapCredit.pop();
    const amount = Math.min(debtor.amount, creditor.amount);
    transfers.push({ from: debtor.username, to: creditor.username, amount });

    if (amount < debtor.amount) maxHeapDebt.push({ username: debtor.username, amount: debtor.amount - amount });
    if (amount < creditor.amount) maxHeapCredit.push({ username: creditor.username, amount: creditor.amount - amount });
  }
  return transfers;
}

function solveExactMinTransfers(balances) {
  const n = balances.length;
  if (n === 0) return [];
  if (n > EXACT_OPTIMISE_NODE_LIMIT) return greedyMaxHeapMatch(balances);

  const totalMasks = 1 << n;
  const maskSum = new Float64Array(totalMasks);
  for (let mask = 1; mask < totalMasks; mask++) {
    const lsb = mask & -mask;
    const bit = Math.clz32(lsb) ^ 31;
    maskSum[mask] = maskSum[mask ^ lsb] + balances[bit].amount;
  }

  // dp[mask] stores max number of disjoint zero-sum components within mask.
  const dp = new Int16Array(totalMasks);
  const splitMask = new Int32Array(totalMasks);

  for (let mask = 1; mask < totalMasks; mask++) {
    if (maskSum[mask] !== 0) continue;
    dp[mask] = 1;
    splitMask[mask] = mask;

    // Require lowest set bit to avoid duplicate symmetric submask splits.
    const anchor = mask & -mask;
    for (let sub = (mask - 1) & mask; sub > 0; sub = (sub - 1) & mask) {
      if ((sub & anchor) === 0 || maskSum[sub] !== 0) continue;
      const candidate = dp[sub] + dp[mask ^ sub];
      if (candidate > dp[mask]) {
        dp[mask] = candidate;
        splitMask[mask] = sub;
      }
    }
  }

  const components = [];
  const stack = [totalMasks - 1];
  while (stack.length > 0) {
    const mask = stack.pop();
    if (mask === 0) continue;
    const part = splitMask[mask];
    if (part === 0 || part === mask) {
      components.push(mask);
    } else {
      stack.push(part);
      stack.push(mask ^ part);
    }
  }

  const transfers = [];
  for (const compMask of components) {
    const subset = [];
    for (let i = 0; i < n; i++) {
      if (compMask & (1 << i)) subset.push(balances[i]);
    }
    transfers.push(...greedyMaxHeapMatch(subset));
  }
  return transfers;
}

function computeOptimisedDebts(netDebtMap, directDebts = []) {
  const working = new Map();
  let netTotal = 0;

  for (const username of [...netDebtMap.keys()].sort()) {
    const amount = netDebtMap.get(username) || 0;
    netTotal += amount;
    if (amount !== 0) working.set(username, amount);
  }

  if (netTotal !== 0) {
    throw new Error(`Ledger invariant violated: net debts sum to ${netTotal} instead of 0.`);
  }

  if (working.size === 0) return [];

  const matched = [];
  // First preserve existing direct debts that already match exact opposing net balances.
  for (const edge of directDebts) {
    const dAmt = working.get(edge.from) || 0;
    const cAmt = working.get(edge.to) || 0;
    if (dAmt > 0 && cAmt < 0 && dAmt === -cAmt) {
      matched.push({ from: edge.from, to: edge.to, amount: dAmt });
      working.delete(edge.from);
      working.delete(edge.to);
    }
  }

  // Then match any remaining exact 1-to-1 debtor/creditor magnitudes.
  const debtorsByAmt = new Map();
  for (const [username, amount] of working.entries()) {
    if (amount > 0) {
      if (!debtorsByAmt.has(amount)) debtorsByAmt.set(amount, []);
      debtorsByAmt.get(amount).push(username);
    }
  }

  for (const [username, amount] of [...working.entries()]) {
    if (amount >= 0) continue;
    const needed = -amount;
    const pool = debtorsByAmt.get(needed);
    if (pool && pool.length > 0) {
      const debtor = pool.shift();
      matched.push({ from: debtor, to: username, amount: needed });
      working.delete(debtor);
      working.delete(username);
    }
  }

  const remaining = [...working.entries()]
    .map(([username, amount]) => ({ username, amount }))
    .sort((a, b) => a.username.localeCompare(b.username));

  const optimised = [...matched, ...solveExactMinTransfers(remaining)].sort(
    (a, b) => a.from.localeCompare(b.from) || a.to.localeCompare(b.to),
  );

  // Never output at least as many shuffled transfers as direct debts when direct debts exist.
  if (directDebts.length > 0 && optimised.length >= directDebts.length) {
    return directDebts.map(({ from, to, amount }) => ({ from, to, amount }));
  }

  return optimised;
}

function createLedgerState(existingDebts = [], existingUserDebts = [], memberUsernames = []) {
  const edgeMap = new Map();
  for (const debt of existingDebts) {
    if (debt.amount > 0) addDirectedEdgeWithCycleCancel(edgeMap, debt.from, debt.to, debt.amount);
  }

  const netDebtMap = new Map();
  for (const username of memberUsernames) {
    netDebtMap.set(username, 0);
  }
  for (const record of existingUserDebts) {
    netDebtMap.set(record.username, Number(record.netDebt || 0));
  }

  return { edgeMap, netDebtMap };
}

function applyEntryToState(state, entry) {
  for (const [borrower, owedAmount] of entry.borrowers) {
    state.netDebtMap.set(borrower, (state.netDebtMap.get(borrower) || 0) + owedAmount);
    state.netDebtMap.set(entry.lender, (state.netDebtMap.get(entry.lender) || 0) - owedAmount);
    addDirectedEdgeWithCycleCancel(state.edgeMap, borrower, entry.lender, owedAmount);
  }
}

function finalizeLedgerState(groupId, state, memberUsernames = []) {
  for (const username of memberUsernames) {
    if (!state.netDebtMap.has(username)) state.netDebtMap.set(username, 0);
  }

  const directDebts = edgeMapToList(state.edgeMap).map((debt) => ({ groupId, ...debt }));
  const userDebts = [...state.netDebtMap.keys()]
    .sort()
    .filter((username) => memberUsernames.includes(username) || state.netDebtMap.get(username) !== 0)
    .map((username) => ({
      groupId,
      username,
      netDebt: state.netDebtMap.get(username) || 0,
    }));
  const optimisedDebts = computeOptimisedDebts(state.netDebtMap, directDebts).map((debt) => ({
    groupId,
    ...debt,
  }));

  return { directDebts, userDebts, optimisedDebts };
}

async function persistLedgerState(groupId, finalized, session) {
  const sessionOpts = getSessionOptions(session);
  await Promise.all([
    debtModel.deleteMany({ groupId }, sessionOpts),
    userDebtModel.deleteMany({ groupId }, sessionOpts),
    optimisedDebtModel.deleteMany({ groupId }, sessionOpts),
  ]);

  const writes = [];
  if (finalized.directDebts.length > 0) {
    writes.push(debtModel.insertMany(finalized.directDebts, { session, ordered: true }));
  }
  if (finalized.userDebts.length > 0) {
    writes.push(userDebtModel.insertMany(finalized.userDebts, { session, ordered: true }));
  }
  if (finalized.optimisedDebts.length > 0) {
    writes.push(optimisedDebtModel.insertMany(finalized.optimisedDebts, { session, ordered: true }));
  }
  if (writes.length > 0) await Promise.all(writes);
}

exports.applyEntryIncrementally = async function (groupId, entry, memberUsernames, session) {
  const [existingDebts, existingUserDebts] = await Promise.all([
    withSession(debtModel.find({ groupId }), session).lean(),
    withSession(userDebtModel.find({ groupId }), session).lean(),
  ]);

  const state = createLedgerState(existingDebts, existingUserDebts, memberUsernames);
  applyEntryToState(state, entry);
  const finalized = finalizeLedgerState(groupId, state, memberUsernames);
  await persistLedgerState(groupId, finalized, session);
  return finalized;
};

exports.rebuildGroupLedger = async function (groupId, session = null) {
  const expenseModel = require("../../models/expense");
  const [group, expenses] = await Promise.all([
    withSession(
      groupModel.findById(groupId).populate("members", "username").select("members"),
      session,
    ).lean(),
    withSession(
      expenseModel.find({ groupId }).sort({ creationDatetime: 1, _id: 1 }),
      session,
    ).lean(),
  ]);

  const memberUsernames = (group?.members || [])
    .map((member) => member?.username)
    .filter((username) => typeof username === "string");

  const state = createLedgerState([], [], memberUsernames);
  for (const expense of expenses) {
    applyEntryToState(state, expense);
  }
  const finalized = finalizeLedgerState(groupId, state, memberUsernames);
  await persistLedgerState(groupId, finalized, session);
  return finalized;
};

exports.addDirectedEdgeWithCycleCancel = addDirectedEdgeWithCycleCancel;
exports.applyEntryToState = applyEntryToState;
exports.computeOptimisedDebts = computeOptimisedDebts;
exports.createLedgerState = createLedgerState;
exports.edgeMapToList = edgeMapToList;
exports.finalizeLedgerState = finalizeLedgerState;
