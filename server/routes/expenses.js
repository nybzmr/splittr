const express = require("express");
const expenseController = require("../controllers/expense_controller");
const { asyncHandler, errorHandler } = require("../middleware/errors");
const { validateExpense, validateExpenseUpdate } = require("../middleware/validation");
const { requireAuth } = require("../middleware/auth");
const { requireIdempotency } = require("../middleware/idempotency");
const { ensureGroupMember } = require("../controllers/group_controller");

const router = express.Router();

router.use(requireAuth);
router.get("/groups/:groupId/expenses", ensureGroupMember, asyncHandler(expenseController.getExpenses));
router.post(
  "/groups/:groupId/expenses",
  ensureGroupMember,
  validateExpense,
  asyncHandler(requireIdempotency),
  asyncHandler(expenseController.addExpense),
);
router.patch(
  "/groups/:groupId/expenses/:expenseId",
  ensureGroupMember,
  validateExpenseUpdate,
  asyncHandler(expenseController.updateExpense),
);
router.delete(
  "/groups/:groupId/expenses/:expenseId",
  ensureGroupMember,
  asyncHandler(expenseController.deleteExpense),
);
router.use(errorHandler);
module.exports = router;
