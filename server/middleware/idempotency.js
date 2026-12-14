const crypto = require("crypto");
const idempotencyKeyModel = require("../models/idempotency_key");
const { RequestValidationError } = require("./errors");

const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

function hashRequest(request) {
  const payload = JSON.stringify({
    body: request.body ?? null,
    params: request.params ?? null,
    query: request.query ?? null,
  });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

function createIdempotencyMiddleware(model = idempotencyKeyModel) {
  return async function requireIdempotency(request, response, next) {
    const rawKey = request.get("Idempotency-Key");
    if (rawKey === undefined) return next();

    const key = String(rawKey).trim();
    if (!key || key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
      return next(
        new RequestValidationError(
          `Idempotency-Key must be between 1 and ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
        ),
      );
    }

    if (!request.user?._id) return next();

    const scope = {
      userId: request.user._id,
      method: request.method,
      path: (request.originalUrl || request.url || "").split("?")[0],
      key,
    };
    const requestHash = hashRequest(request);

    let lockCreated = false;
    try {
      await model.create({
        ...scope,
        requestHash,
        status: "in_progress",
      });
      lockCreated = true;
    } catch (error) {
      if (error.code !== 11000) return next(error);

      const existing = await model.findOne(scope).lean();
      if (!existing) {
        return response.status(409).json({
          error: "This request is already being processed. Please wait.",
        });
      }
      if (existing.requestHash !== requestHash) {
        return response.status(409).json({
          error: "Idempotency-Key cannot be reused with a different request payload.",
        });
      }
      if (existing.status === "in_progress") {
        return response.status(409).json({
          error: "This request is already being processed. Please wait.",
        });
      }
      return response.status(existing.statusCode || 200).json(existing.responseBody);
    }

    const originalJson = response.json.bind(response);
    let settled = false;

    const cleanupLock = () => {
      if (!lockCreated || settled) return;
      settled = true;
      Promise.resolve(model.deleteOne({ ...scope, status: "in_progress" }).exec()).catch(() => {});
    };

    response.on("close", () => {
      if (!response.writableEnded) cleanupLock();
    });

    response.json = function interceptedJson(body) {
      if (!lockCreated || settled) return originalJson(body);
      settled = true;

      if (response.statusCode >= 200 && response.statusCode < 300) {
        Promise.resolve(
          model
            .findOneAndUpdate(
              { ...scope, status: "in_progress" },
              {
                $set: {
                  status: "completed",
                  statusCode: response.statusCode,
                  responseBody: body,
                },
              },
            )
            .exec(),
        )
          .catch(() => {})
          .finally(() => originalJson(body));
        return response;
      }

      Promise.resolve(model.deleteOne({ ...scope, status: "in_progress" }).exec())
        .catch(() => {})
        .finally(() => originalJson(body));
      return response;
    };

    return next();
  };
}

module.exports = {
  createIdempotencyMiddleware,
  requireIdempotency: createIdempotencyMiddleware(),
};
