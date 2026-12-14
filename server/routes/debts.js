const express = require("express");
const debtController = require("../controllers/debt_controller");
const { asyncHandler, errorHandler } = require("../middleware/errors");
const { validateDebt } = require("../middleware/validation");
const { requireAuth } = require("../middleware/auth");
const { requireIdempotency } = require("../middleware/idempotency");
const { ensureGroupMember } = require("../controllers/group_controller");

const router = express.Router();

router.use(requireAuth);
router.get("/groups/:groupId/debts", ensureGroupMember, asyncHandler(debtController.getDebts));
router.get("/groups/:groupId/optimisedDebts", ensureGroupMember, asyncHandler(debtController.getOptimisedDebts));
router.post(
  "/groups/:groupId/debts/settle",
  ensureGroupMember,
  validateDebt,
  asyncHandler(requireIdempotency),
  asyncHandler(debtController.settleDebt),
);
router.delete(
  "/groups/:groupId/debts/:from/:to",
  ensureGroupMember,
  asyncHandler(requireIdempotency),
  asyncHandler(debtController.deleteDebtBetweenUsers),
);
router.use(errorHandler);
module.exports = router;
