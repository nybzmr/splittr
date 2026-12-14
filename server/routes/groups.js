const express = require("express");
const { asyncHandler, errorHandler } = require("../middleware/errors");
const { requireAuth } = require("../middleware/auth");
const { requireIdempotency } = require("../middleware/idempotency");
const groupController = require("../controllers/group_controller");

const router = express.Router();
router.use(requireAuth);
router.get("/groups", asyncHandler(groupController.listGroups));
router.post("/groups", asyncHandler(requireIdempotency), asyncHandler(groupController.createGroup));
router.post("/groups/join", asyncHandler(requireIdempotency), asyncHandler(groupController.joinGroup));
router.patch("/groups/:groupId/smart-split", asyncHandler(groupController.updateSmartSplit));
router.post("/groups/:groupId/leave", asyncHandler(groupController.leaveGroup));
router.delete("/groups/:groupId", asyncHandler(groupController.deleteGroup));
router.get("/groups/:groupId", asyncHandler(groupController.getGroup));
router.get("/groups/:groupId/dashboard", asyncHandler(groupController.getGroupDashboard));
router.use(errorHandler);
module.exports = router;
