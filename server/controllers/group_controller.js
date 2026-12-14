const crypto = require("crypto");
const mongoose = require("mongoose");
const groupModel = require("../models/group");
const userDebtModel = require("../models/user_debt");
const debtModel = require("../models/debt");
const optimisedDebtModel = require("../models/optimised_debt");
const expenseModel = require("../models/expense");
const { RequestValidationError } = require("../middleware/errors");
const helpers = require("./helpers");

function makeInviteCode() {
  return crypto.randomBytes(4).toString("hex").toUpperCase();
}

async function uniqueInviteCode(session = null) {
  let code = makeInviteCode();
  while (await groupModel.exists({ inviteCode: code }).session(session)) {
    code = makeInviteCode();
  }
  return code;
}

async function ensureUserDebt(groupId, username, session = null) {
  await userDebtModel.updateOne(
    { groupId, username },
    { $setOnInsert: { groupId, username, netDebt: 0 } },
    { upsert: true, ...(session ? { session } : {}) },
  );
}

async function getGroupForUser(groupId, userId, session = null) {
  if (!mongoose.Types.ObjectId.isValid(groupId)) {
    throw new RequestValidationError("Group ID is invalid.");
  }

  const query = groupModel
    .findOne({ _id: groupId, members: userId })
    .populate("members", "username firstName lastName");
  if (session) query.session(session);
  const group = await query;

  if (!group) {
    const error = new Error("You are not a member of this group.");
    error.name = "ForbiddenError";
    error.statusCode = 403;
    throw error;
  }
  return group;
}

async function getNetDebt(groupId, username, session = null) {
  const query = userDebtModel.findOne({ groupId, username }).select("netDebt");
  if (session) query.session(session);
  const record = await query.lean();
  return Number(record?.netDebt || 0);
}

async function allMembersSettled(groupId, session = null) {
  const debtQuery = userDebtModel.find({ groupId }).select("netDebt");
  const directDebtQuery = debtModel.exists({ groupId });
  if (session) {
    debtQuery.session(session);
    directDebtQuery.session(session);
  }
  const [userDebts, hasDirectDebt] = await Promise.all([debtQuery.lean(), directDebtQuery]);
  return !hasDirectDebt && userDebts.every((item) => Number(item.netDebt) === 0);
}

async function buildGroupDashboard(groupId, userId, session = null) {
  const group = await getGroupForUser(groupId, userId, session);
  const queryOpts = (q) => (session ? q.session(session).lean() : q.lean());

  const [expenses, debts, optimisedDebts, rawUserDebts] = await Promise.all([
    queryOpts(expenseModel.find({ groupId: group._id }).sort({ creationDatetime: -1, _id: -1 })),
    queryOpts(debtModel.find({ groupId: group._id })),
    queryOpts(optimisedDebtModel.find({ groupId: group._id })),
    queryOpts(userDebtModel.find({ groupId: group._id })),
  ]);

  const users = (group.members || []).map((member) => ({
    _id: member._id,
    username: member.username,
    firstName: member.firstName,
    lastName: member.lastName,
  }));

  const userDebtByName = new Map(rawUserDebts.map((item) => [item.username, item]));
  const userDebts = users.map(
    (member) =>
      userDebtByName.get(member.username) || {
        groupId: group._id,
        username: member.username,
        netDebt: 0,
      },
  );
  for (const extra of rawUserDebts) {
    if (!users.some((member) => member.username === extra.username) && Number(extra.netDebt || 0) !== 0) {
      userDebts.push(extra);
    }
  }

  return { group, users, expenses, debts, optimisedDebts, userDebts };
}

exports.buildGroupDashboard = buildGroupDashboard;

exports.listGroups = async (request, response) => {
  const groups = await groupModel
    .find({ members: request.user._id })
    .select("name owner inviteCode creationDatetime members smartSplitEnabled")
    .sort({ creationDatetime: -1 })
    .lean();
  response.json(groups);
};

exports.createGroup = async (request, response) => {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
    throw new RequestValidationError("Request body must be a JSON object.");
  }
  const rawName = request.body.name;
  if (typeof rawName !== "string") throw new RequestValidationError("Group name must be a string.");
  const name = rawName.trim();
  if (!name) throw new RequestValidationError("Group name is required.");
  if (name.length > 50) throw new RequestValidationError("Group name must have 50 characters or fewer.");

  const group = await helpers.withTransaction(async (session) => {
    const inviteCode = await uniqueInviteCode(session);
    const [created] = await groupModel.create(
      [
        {
          name,
          owner: request.user._id,
          members: [request.user._id],
          inviteCode,
          smartSplitEnabled: false,
        },
      ],
      { session },
    );
    await ensureUserDebt(created._id, request.user.username, session);
    return created;
  });

  response.status(201).json(group);
};

exports.joinGroup = async (request, response) => {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
    throw new RequestValidationError("Request body must be a JSON object.");
  }
  const code = String(request.body.inviteCode || "").trim().toUpperCase();
  if (!code) throw new RequestValidationError("Invite code is required.");

  const result = await helpers.withTransaction(async (session) => {
    const group = await groupModel
      .findOneAndUpdate(
        { inviteCode: code },
        { $addToSet: { members: request.user._id } },
        { new: true, session },
      );
    if (!group) return { status: 404, error: "Group not found for this invite code." };
    await ensureUserDebt(group._id, request.user.username, session);
    return { status: 200, group };
  });

  if (result.status !== 200) return response.status(result.status).json({ error: result.error });
  response.json(result.group);
};

exports.getGroup = async (request, response) => {
  const group = await getGroupForUser(request.params.groupId, request.user._id);
  response.json(group);
};

exports.updateSmartSplit = async (request, response) => {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
    throw new RequestValidationError("Request body must be a JSON object.");
  }
  if (typeof request.body.enabled !== "boolean") {
    throw new RequestValidationError("Smart Split enabled state must be a boolean.");
  }

  const group = await getGroupForUser(request.params.groupId, request.user._id);
  group.smartSplitEnabled = request.body.enabled;
  await group.save();
  response.json({ enabled: group.smartSplitEnabled });
};

exports.leaveGroup = async (request, response) => {
  const username = request.user.username;
  const result = await helpers.withTransaction(async (session) => {
    const group = await getGroupForUser(request.params.groupId, request.user._id, session);
    const [netDebt, openDirectDebt] = await Promise.all([
      getNetDebt(group._id, username, session),
      debtModel
        .exists({ groupId: group._id, $or: [{ from: username }, { to: username }] })
        .session(session),
    ]);

    if (netDebt !== 0) {
      return {
        status: 400,
        error: "You can leave a group only when your net balance is ₹0.00.",
      };
    }

    if (openDirectDebt) {
      return {
        status: 400,
        error: "Settle or clear your remaining direct debts before leaving this group.",
      };
    }

    if (group.owner.equals(request.user._id)) {
      if (group.members.length > 1) {
        return {
          status: 400,
          error: "The group owner cannot leave while other members remain. Delete the group after everyone settles.",
        };
      }
      return { status: 400, error: "Use Delete group to remove an empty group." };
    }

    await groupModel.updateOne(
      { _id: group._id },
      { $pull: { members: request.user._id } },
      { session },
    );
    await userDebtModel.deleteOne({ groupId: group._id, username }, { session });
    return { status: 200, message: "You left the group successfully." };
  });

  if (result.status !== 200) return response.status(result.status).json({ error: result.error });
  response.json({ message: result.message });
};

exports.deleteGroup = async (request, response) => {
  const result = await helpers.withTransaction(async (session) => {
    const group = await getGroupForUser(request.params.groupId, request.user._id, session);
    if (!group.owner.equals(request.user._id)) {
      return { status: 403, error: "Only the group owner can delete this group." };
    }

    if (!(await allMembersSettled(group._id, session))) {
      return {
        status: 400,
        error: "The group can be deleted only when every member has a settled balance of ₹0.00.",
      };
    }

    await Promise.all([
      expenseModel.deleteMany({ groupId: group._id }, { session }),
      debtModel.deleteMany({ groupId: group._id }, { session }),
      optimisedDebtModel.deleteMany({ groupId: group._id }, { session }),
      userDebtModel.deleteMany({ groupId: group._id }, { session }),
      groupModel.deleteOne({ _id: group._id }, { session }),
    ]);

    return { status: 200, message: "Group deleted successfully." };
  });

  if (result.status !== 200) return response.status(result.status).json({ error: result.error });
  response.json({ message: result.message });
};

exports.getGroupDashboard = async (request, response) => {
  const dashboard = await buildGroupDashboard(request.params.groupId, request.user._id);
  response.json(dashboard);
};

exports.ensureGroupMember = async (request, _, next) => {
  await getGroupForUser(request.params.groupId, request.user._id);
  request.groupId = request.params.groupId;
  next();
};
