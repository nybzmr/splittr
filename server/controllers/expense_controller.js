const mongoose = require("mongoose");
const helpers = require("./helpers/index");
const expenseModel = require("../models/expense");
const { buildGroupDashboard } = require("./group_controller");
const { RequestValidationError } = require("../middleware/errors");

exports.addExpense = async (request, response) => {
  const { groupId } = request;
  const expense = await helpers.withTransaction(async (session) => {
    const memberUsernames = await helpers.assertUsersInGroup(
      groupId,
      [request.body.lender, ...request.body.borrowers.map(([username]) => username)],
      session,
    );

    const created = new expenseModel({
      groupId,
      kind: "expense",
      title: request.body.title,
      author: request.user.username,
      lender: request.body.lender,
      borrowers: request.body.borrowers,
      amount: request.body.amount,
    });
    await created.save({ session });

    await helpers.applyEntryIncrementally(groupId, created, memberUsernames, session);
    return created;
  });

  const dashboard = await buildGroupDashboard(groupId, request.user._id);
  response.status(201).json({ ...expense.toObject(), dashboard });
};

exports.getExpenses = async (request, response) => {
  const expenses = await expenseModel
    .find({ groupId: request.groupId })
    .sort({ creationDatetime: -1, _id: -1 })
    .lean();
  response.json(expenses);
};

exports.updateExpense = async (request, response) => {
  const { groupId } = request;
  if (!mongoose.Types.ObjectId.isValid(request.params.expenseId)) {
    throw new RequestValidationError("Expense ID is invalid.");
  }

  const result = await helpers.withTransaction(async (session) => {
    const expense = await expenseModel
      .findOne({ _id: request.params.expenseId, groupId })
      .session(session);
    if (!expense) return { status: 404, error: "Expense not found." };
    if (helpers.isSettlementEntry(expense)) {
      return {
        status: 400,
        error: "Settlements cannot be edited. Delete the settlement and record a new one instead.",
      };
    }
    if (expense.author !== request.user.username) {
      return { status: 403, error: "Only the expense author can edit this expense." };
    }

    await helpers.assertUsersInGroup(
      groupId,
      [request.body.lender, ...request.body.borrowers.map(([username]) => username)],
      session,
    );

    expense.kind = "expense";
    expense.title = request.body.title;
    expense.lender = request.body.lender;
    expense.borrowers = request.body.borrowers;
    expense.amount = request.body.amount;
    await expense.save({ session });
    await helpers.rebuildGroupLedger(groupId, session);
    return { status: 200, expense };
  });

  if (result.status !== 200) return response.status(result.status).json({ error: result.error });
  const dashboard = await buildGroupDashboard(groupId, request.user._id);
  response.json({ ...result.expense.toObject(), dashboard });
};

exports.deleteExpense = async (request, response) => {
  const { groupId } = request;
  if (!mongoose.Types.ObjectId.isValid(request.params.expenseId)) {
    throw new RequestValidationError("Expense ID is invalid.");
  }

  const result = await helpers.withTransaction(async (session) => {
    const expense = await expenseModel
      .findOne({ _id: request.params.expenseId, groupId })
      .session(session);
    if (!expense) return { status: 404, error: "Expense not found." };

    const isSettlement = helpers.isSettlementEntry(expense);
    const caller = request.user.username;
    const isSettlementParticipant =
      isSettlement &&
      (expense.lender === caller ||
        (Array.isArray(expense.borrowers) && expense.borrowers.some(([name]) => name === caller)));

    if (expense.author !== caller && !isSettlementParticipant) {
      return {
        status: 403,
        error: isSettlement
          ? "Only the author or an involved party can remove this settlement."
          : "Only the expense author can delete this expense.",
      };
    }

    await expenseModel.deleteOne({ _id: expense._id, groupId }).session(session);
    await helpers.rebuildGroupLedger(groupId, session);
    return {
      status: 200,
      message: isSettlement ? "Settlement removed successfully." : "Expense deleted successfully.",
    };
  });

  if (result.status !== 200) return response.status(result.status).json({ error: result.error });
  const dashboard = await buildGroupDashboard(groupId, request.user._id);
  response.json({ message: result.message, dashboard });
};
