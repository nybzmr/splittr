const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const debtsRouter = require("../routes/debts");
const helpers = require("../controllers/helpers");
const groupModel = require("../models/group");
const debtModel = require("../models/debt");
const optimisedDebtModel = require("../models/optimised_debt");
const userDebtModel = require("../models/user_debt");
const expenseModel = require("../models/expense");
const debtController = require("../controllers/debt_controller");
const expenseController = require("../controllers/expense_controller");
const groupController = require("../controllers/group_controller");

function makeRes() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function chainableQuery(result) {
  const q = {
    populate() { return q; },
    select() { return q; },
    sort() { return q; },
    session() { return q; },
    lean: async () => result,
    then(resolve, reject) {
      return Promise.resolve(result).then(resolve, reject);
    },
  };
  return q;
}

test("legacy POST /groups/:groupId/debts/add route is no longer mounted", () => {
  const routes = debtsRouter.stack
    .filter((layer) => layer.route)
    .map((layer) => ({
      path: layer.route.path,
      methods: Object.keys(layer.route.methods),
    }));

  assert.equal(routes.some((r) => r.path.includes("debts/add")), false);
  assert.equal(routes.some((r) => r.path.includes("debts/settle") && r.methods.includes("post")), true);
});

test("assertUsersInGroup rejects registered users outside the target group", async (t) => {
  const origFindById = groupModel.findById;
  t.after(() => {
    groupModel.findById = origFindById;
  });

  groupModel.findById = () =>
    chainableQuery({
      _id: "g1",
      members: [{ username: "alice" }, { username: "bob" }],
    });

  await assert.rejects(
    () => helpers.assertUsersInGroup("g1", ["alice", "outsider"]),
    (err) => err.statusCode === 400 && /outsider/.test(err.message),
  );

  const members = await helpers.assertUsersInGroup("g1", ["alice", "bob"]);
  assert.deepEqual(members, ["alice", "bob"]);
});

test("settleDebt rejects third-party group members with 403", async () => {
  const req = {
    groupId: new mongoose.Types.ObjectId().toString(),
    user: { _id: new mongoose.Types.ObjectId(), username: "charlie" },
    body: { from: "bob", to: "alice", amount: 5000, mode: "direct" },
  };
  const res = makeRes();
  await debtController.settleDebt(req, res);
  assert.equal(res.statusCode, 403);
  assert.match(res.body.error, /involved in this debt/);
});

test("settleDebt allows debtor to settle an optimised Smart Split debt and saves settlement entry", async (t) => {
  const groupId = new mongoose.Types.ObjectId().toString();
  const aliceId = new mongoose.Types.ObjectId();
  const bobId = new mongoose.Types.ObjectId();
  const charlieId = new mongoose.Types.ObjectId();

  const origTx = helpers.withTransaction;
  const origAssert = helpers.assertUsersInGroup;
  const origApply = helpers.applyEntryIncrementally;
  const origGroupFindById = groupModel.findById;
  const origGroupFindOne = groupModel.findOne;
  const origOptFindOne = optimisedDebtModel.findOne;
  const origExpSave = expenseModel.prototype.save;
  const origExpFind = expenseModel.find;
  const origDebtFind = debtModel.find;
  const origOptFind = optimisedDebtModel.find;
  const origUserDebtFind = userDebtModel.find;

  t.after(() => {
    helpers.withTransaction = origTx;
    helpers.assertUsersInGroup = origAssert;
    helpers.applyEntryIncrementally = origApply;
    groupModel.findById = origGroupFindById;
    groupModel.findOne = origGroupFindOne;
    optimisedDebtModel.findOne = origOptFindOne;
    expenseModel.prototype.save = origExpSave;
    expenseModel.find = origExpFind;
    debtModel.find = origDebtFind;
    optimisedDebtModel.find = origOptFind;
    userDebtModel.find = origUserDebtFind;
  });

  const savedEntries = [];
  helpers.withTransaction = async (work) => work({});
  helpers.assertUsersInGroup = async () => ["alice", "bob", "charlie"];
  helpers.applyEntryIncrementally = async (_gid, entry) => {
    savedEntries.push(entry);
    return {};
  };
  groupModel.findById = () => chainableQuery({ _id: groupId, smartSplitEnabled: true });
  groupModel.findOne = () =>
    chainableQuery({
      _id: groupId,
      smartSplitEnabled: true,
      members: [
        { _id: aliceId, username: "alice", firstName: "A", lastName: "A" },
        { _id: bobId, username: "bob", firstName: "B", lastName: "B" },
        { _id: charlieId, username: "charlie", firstName: "C", lastName: "C" },
      ],
    });
  optimisedDebtModel.findOne = () => chainableQuery({ groupId, from: "charlie", to: "alice", amount: 10000 });
  expenseModel.prototype.save = async function () { return this; };
  expenseModel.find = () => chainableQuery([]);
  debtModel.find = () => chainableQuery([]);
  optimisedDebtModel.find = () => chainableQuery([]);
  userDebtModel.find = () => chainableQuery([]);

  // Debtor charlie settles 10000 with alice under Smart Split
  const req = {
    groupId,
    user: { _id: charlieId, username: "charlie" },
    body: { from: "charlie", to: "alice", amount: 10000, mode: "optimised" },
  };
  const res = makeRes();
  await debtController.settleDebt(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(savedEntries.length, 1);
  assert.equal(savedEntries[0].kind, "settlement");
  assert.equal(savedEntries[0].lender, "charlie");
  assert.deepEqual(savedEntries[0].borrowers, [["alice", 10000]]);
  assert.ok(res.body.dashboard);
});

test("deleteDebtBetweenUsers (Clear debt) records a settlement entry instead of silently wiping debt", async (t) => {
  const groupId = new mongoose.Types.ObjectId().toString();
  const aliceId = new mongoose.Types.ObjectId();
  const bobId = new mongoose.Types.ObjectId();

  const origTx = helpers.withTransaction;
  const origAssert = helpers.assertUsersInGroup;
  const origApply = helpers.applyEntryIncrementally;
  const origDebtFindOne = debtModel.findOne;
  const origGroupFindOne = groupModel.findOne;
  const origExpSave = expenseModel.prototype.save;
  const origExpFind = expenseModel.find;
  const origDebtFind = debtModel.find;
  const origOptFind = optimisedDebtModel.find;
  const origUserDebtFind = userDebtModel.find;

  t.after(() => {
    helpers.withTransaction = origTx;
    helpers.assertUsersInGroup = origAssert;
    helpers.applyEntryIncrementally = origApply;
    debtModel.findOne = origDebtFindOne;
    groupModel.findOne = origGroupFindOne;
    expenseModel.prototype.save = origExpSave;
    expenseModel.find = origExpFind;
    debtModel.find = origDebtFind;
    optimisedDebtModel.find = origOptFind;
    userDebtModel.find = origUserDebtFind;
  });

  let appliedEntry = null;
  helpers.withTransaction = async (work) => work({});
  helpers.assertUsersInGroup = async () => ["alice", "bob"];
  helpers.applyEntryIncrementally = async (_gid, entry) => {
    appliedEntry = entry;
    return {};
  };
  debtModel.findOne = () => chainableQuery({ groupId, from: "bob", to: "alice", amount: 7500 });
  groupModel.findOne = () =>
    chainableQuery({
      _id: groupId,
      members: [
        { _id: aliceId, username: "alice", firstName: "A", lastName: "A" },
        { _id: bobId, username: "bob", firstName: "B", lastName: "B" },
      ],
    });
  expenseModel.prototype.save = async function () { return this; };
  expenseModel.find = () => chainableQuery([]);
  debtModel.find = () => chainableQuery([]);
  optimisedDebtModel.find = () => chainableQuery([]);
  userDebtModel.find = () => chainableQuery([]);

  const req = {
    groupId,
    params: { from: "bob", to: "alice" },
    query: {},
    user: { _id: bobId, username: "bob" },
  };
  const res = makeRes();
  await debtController.deleteDebtBetweenUsers(req, res);

  assert.equal(res.statusCode, 200);
  assert.ok(appliedEntry);
  assert.equal(appliedEntry.kind, "settlement");
  assert.equal(appliedEntry.lender, "bob");
  assert.deepEqual(appliedEntry.borrowers, [["alice", 7500]]);
});

test("updateExpense rejects editing a settlement, while deleteExpense permits involved parties to undo settlements", async (t) => {
  const groupId = new mongoose.Types.ObjectId().toString();
  const expenseId = new mongoose.Types.ObjectId().toString();
  const aliceId = new mongoose.Types.ObjectId();

  const origTx = helpers.withTransaction;
  const origRebuild = helpers.rebuildGroupLedger;
  const origExpFindOne = expenseModel.findOne;
  const origExpDeleteOne = expenseModel.deleteOne;
  const origGroupFindOne = groupModel.findOne;
  const origExpFind = expenseModel.find;
  const origDebtFind = debtModel.find;
  const origOptFind = optimisedDebtModel.find;
  const origUserDebtFind = userDebtModel.find;

  t.after(() => {
    helpers.withTransaction = origTx;
    helpers.rebuildGroupLedger = origRebuild;
    expenseModel.findOne = origExpFindOne;
    expenseModel.deleteOne = origExpDeleteOne;
    groupModel.findOne = origGroupFindOne;
    expenseModel.find = origExpFind;
    debtModel.find = origDebtFind;
    optimisedDebtModel.find = origOptFind;
    userDebtModel.find = origUserDebtFind;
  });

  helpers.withTransaction = async (work) => work({});
  helpers.rebuildGroupLedger = async () => {};
  expenseModel.findOne = () =>
    chainableQuery({
      _id: expenseId,
      groupId,
      kind: "settlement",
      title: "SETTLEMENT",
      author: "bob",
      lender: "bob",
      borrowers: [["alice", 5000]],
      amount: 5000,
    });
  expenseModel.deleteOne = () => chainableQuery({ deletedCount: 1 });
  groupModel.findOne = () =>
    chainableQuery({
      _id: groupId,
      members: [{ _id: aliceId, username: "alice", firstName: "A", lastName: "A" }],
    });
  expenseModel.find = () => chainableQuery([]);
  debtModel.find = () => chainableQuery([]);
  optimisedDebtModel.find = () => chainableQuery([]);
  userDebtModel.find = () => chainableQuery([]);

  const updateRes = makeRes();
  await expenseController.updateExpense(
    {
      groupId,
      params: { expenseId },
      user: { _id: aliceId, username: "bob" },
      body: { title: "Hack", lender: "bob", borrowers: [["alice", 5000]], amount: 5000 },
    },
    updateRes,
  );
  assert.equal(updateRes.statusCode, 400);

  // Alice (recipient of settlement authored by bob) can undo/remove an orphaned settlement
  const delRes = makeRes();
  await expenseController.deleteExpense(
    {
      groupId,
      params: { expenseId },
      user: { _id: aliceId, username: "alice" },
    },
    delRes,
  );
  assert.equal(delRes.statusCode, 200);
});

test("leaveGroup blocks leaving when netDebt is 0 but user still has open direct debts", async (t) => {
  const groupId = new mongoose.Types.ObjectId().toString();
  const aliceId = new mongoose.Types.ObjectId();
  const bobId = new mongoose.Types.ObjectId();

  const origTx = helpers.withTransaction;
  const origGroupFindOne = groupModel.findOne;
  const origUserDebtFindOne = userDebtModel.findOne;
  const origDebtExists = debtModel.exists;

  t.after(() => {
    helpers.withTransaction = origTx;
    groupModel.findOne = origGroupFindOne;
    userDebtModel.findOne = origUserDebtFindOne;
    debtModel.exists = origDebtExists;
  });

  helpers.withTransaction = async (work) => work({});
  groupModel.findOne = () =>
    chainableQuery({
      _id: groupId,
      owner: aliceId,
      members: [aliceId, bobId],
    });
  userDebtModel.findOne = () => chainableQuery({ netDebt: 0 });
  debtModel.exists = () => chainableQuery({ _id: "d1" });

  const res = makeRes();
  await groupController.leaveGroup(
    {
      params: { groupId },
      user: { _id: bobId, username: "bob" },
    },
    res,
  );
  assert.equal(res.statusCode, 400);
  assert.match(res.body.error, /direct debts/i);
});
