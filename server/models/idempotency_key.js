const mongoose = require("mongoose");

const idempotencyKeySchema = new mongoose.Schema({
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: "user",
    required: true,
  },
  method: {
    type: String,
    required: true,
  },
  path: {
    type: String,
    required: true,
  },
  key: {
    type: String,
    required: true,
    maxlength: 128,
  },
  requestHash: {
    type: String,
    required: true,
  },
  status: {
    type: String,
    enum: ["in_progress", "completed"],
    required: true,
  },
  statusCode: {
    type: Number,
  },
  responseBody: {
    type: mongoose.Schema.Types.Mixed,
  },
  createdAt: {
    type: Date,
    default: Date.now,
    expires: 3600,
  },
});

idempotencyKeySchema.index({ userId: 1, method: 1, path: 1, key: 1 }, { unique: true });

module.exports = mongoose.model("idempotency_key", idempotencyKeySchema);
