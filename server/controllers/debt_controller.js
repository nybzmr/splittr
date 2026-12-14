const debtModel = require("../models/debt");
const expenseModel = require("../models/expense");
const groupModel = require("../models/group");
const optimisedDebtModel = require("../models/optimised_debt");
const helpers = require("./helpers/index");
const { buildGroupDashboard } = require("./group_controller");
const { normaliseUsername } = require("../middleware/validation");

exports.getDebts = async (request, response) => {
  response.json(await debtModel.find({ groupId: request.groupId }).lean());
};

exports.getOptimisedDebts = async (request, response) => {
  response.json(await optimisedDebtModel.find({ groupId: request.groupId }).lean());
};

exports.settleDebt = async (request, response) => {
  const groupId = request.groupId;
  const { from, to, amount, mode } = request.body;
  const caller = request.user.username;

  if (caller !== from && caller !== to) {
    return response.status(403).json({
      error: "Only a user involved in this debt can record a settlement.",
    });
  }

  const result = await helpers.withTransaction(async (session) => {
    const memberUsernames = await helpers.assertUsersInGroup(groupId, [from, to], session);

    if (mode === "optimised") {
      const group = await groupModel
        .findById(groupId)
        .select("smartSplitEnabled")
        .session(session)
        .lean();
      if (!group?.smartSplitEnabled) {
        return {
          status: 400,
          message: "Smart Split is not enabled for this group.",
        };
      }
      const existingOptimised = await optimisedDebtModel
        .findOne({ groupId, from, to })
        .session(session)
        .lean();
      if (!existingOptimised || existingOptimised.amount < amount) {
        return {
          status: 400,
          message: "You cannot settle more than the suggested Smart Split debt.",
        };
      }
    } else {
      const existingDebt = await debtModel
        .findOne({ groupId, from, to })
        .session(session)
        .lean();
      if (!existingDebt || existingDebt.amount < amount) {
        return {
          status: 400,
          message: "You cannot settle more than the amount of the debt.",
        };
      }
    }

    const settlement = new expenseModel({
      groupId,
      kind: "settlement",
      title: "SETTLEMENT",
      author: caller,
      lender: from,
      borrowers: [[to, amount]],
      amount,
    });
    await settlement.save({ session });

    await helpers.applyEntryIncrementally(groupId, settlement, memberUsernames, session);

    return {
      status: 200,
      message: `Debt from '${from}' to '${to}' settled successfully.`,
      settlement,
    };
  });

  if (result.status !== 200) return response.status(result.status).json({ error: result.message });
  const dashboard = await buildGroupDashboard(groupId, request.user._id);
  response.json({ message: result.message, settlement: result.settlement, dashboard });
};

exports.deleteDebtBetweenUsers = async (request, response) => {
  const groupId = request.groupId;
  const from = normaliseUsername(request.params.from, "From username");
  const to = normaliseUsername(request.params.to, "To username");
  const caller = request.user.username;
  const mode = request.query.mode === "optimised" ? "optimised" : "direct";

  if (caller !== from && caller !== to) {
    return response.status(403).json({
      error: "Only a user involved in this debt can clear it.",
    });
  }

  const result = await helpers.withTransaction(async (session) => {
    const memberUsernames = await helpers.assertUsersInGroup(groupId, [from, to], session);

    let debt;
    if (mode === "optimised") {
      const group = await groupModel
        .findById(groupId)
        .select("smartSplitEnabled")
        .session(session)
        .lean();
      if (!group?.smartSplitEnabled) {
        return { status: 400, message: "Smart Split is not enabled for this group." };
      }
      debt = await optimisedDebtModel.findOne({ groupId, from, to }).session(session).lean();
    } else {
      debt = await debtModel.findOne({ groupId, from, to }).session(session).lean();
    }

    if (!debt) return { status: 404, message: "Debt not found." };

    const settlement = new expenseModel({
      groupId,
      kind: "settlement",
      title: "SETTLEMENT",
      author: caller,
      lender: from,
      borrowers: [[to, debt.amount]],
      amount: debt.amount,
    });
    await settlement.save({ session });

    await helpers.applyEntryIncrementally(groupId, settlement, memberUsernames, session);
    return {
      status: 200,
      message: `Debt from '${from}' to '${to}' cleared successfully.`,
      settlement,
    };
  });

  if (result.status !== 200) return response.status(result.status).json({ error: result.message });
  const dashboard = await buildGroupDashboard(groupId, request.user._id);
  response.json({ message: result.message, settlement: result.settlement, dashboard });
};
