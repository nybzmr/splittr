const test = require("node:test");
const assert = require("node:assert/strict");
const { getServerConfig, parseCorsOrigin } = require("../config");
const { errorHandler, RequestValidationError } = require("../middleware/errors");
const {
  MAX_PAISE,
  validateDebt,
  validateExpense,
  validateExpenseUpdate,
  validateProfileUpdate,
  validateRegistration,
} = require("../middleware/validation");
const { createIdempotencyMiddleware } = require("../middleware/idempotency");

function mockResponse() {
  const res = {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    body: undefined,
    listeners: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      this.writableEnded = true;
      return this;
    },
    on(event, cb) {
      this.listeners[event] = cb;
      return this;
    },
  };
  return res;
}

test("config rejects missing or weak JWT_SECRET in production and parses multi-origin CORS", () => {
  assert.throws(
    () => getServerConfig({ MONGODB_URI: "mongodb://localhost/x", NODE_ENV: "production" }),
    /JWT_SECRET/,
  );
  assert.throws(
    () =>
      getServerConfig({
        MONGODB_URI: "mongodb://localhost/x",
        NODE_ENV: "production",
        JWT_SECRET: "dev-only-change-me",
      }),
    /JWT_SECRET/,
  );
  const cfg = getServerConfig({
    MONGODB_URI: "mongodb://localhost/x",
    NODE_ENV: "production",
    JWT_SECRET: "super-strong-secret-key",
    CORS_ORIGIN: "https://a.vercel.app, https://b.vercel.app",
  });
  assert.deepEqual(cfg.corsOrigin, ["https://a.vercel.app", "https://b.vercel.app"]);
  assert.equal(parseCorsOrigin(""), "http://localhost:3000");
});

test("errorHandler maps ForbiddenError to 403 and CastError to 400", () => {
  const forbidden = new Error("You are not a member of this group.");
  forbidden.name = "ForbiddenError";
  forbidden.statusCode = 403;
  const res1 = mockResponse();
  errorHandler(forbidden, {}, res1, () => {});
  assert.equal(res1.statusCode, 403);
  assert.equal(res1.body.error, "You are not a member of this group.");

  const castErr = new Error("Cast to ObjectId failed");
  castErr.name = "CastError";
  const res2 = mockResponse();
  errorHandler(castErr, {}, res2, () => {});
  assert.equal(res2.statusCode, 400);
  assert.equal(res2.body.error, "Invalid identifier.");
});

test("validateExpense works without author, supports paying 100% for others, and rejects bad payloads", () => {
  const req = {
    body: {
      title: " Cab ",
      lender: "Alice",
      borrowers: [["Bob", 10000]],
      amount: 10000,
    },
  };
  let nextCalled = false;
  validateExpense(req, {}, () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
  assert.equal(req.body.lender, "alice");
  assert.deepEqual(req.body.borrowers, [["bob", 10000]]);

  // Reject over-max amount
  assert.throws(
    () =>
      validateExpenseUpdate(
        {
          body: {
            title: "Huge",
            lender: "alice",
            borrowers: [["bob", MAX_PAISE + 1]],
            amount: MAX_PAISE + 1,
          },
        },
        {},
        () => {},
      ),
    RequestValidationError,
  );

  // Reject non-object body cleanly with 400 RequestValidationError
  assert.throws(() => validateExpense({ body: null }, {}, () => {}), RequestValidationError);
});

test("validateDebt handles direct vs optimised mode and rejects invalid amounts or modes", () => {
  const req = { body: { from: "Bob", to: "Alice", amount: 2500, mode: "optimised" } };
  validateDebt(req, {}, () => {});
  assert.equal(req.body.mode, "optimised");
  assert.equal(req.body.from, "bob");
  assert.equal(req.body.to, "alice");

  assert.throws(
    () => validateDebt({ body: { from: "bob", to: "alice", amount: 100, mode: "weird" } }, {}, () => {}),
    RequestValidationError,
  );
  assert.throws(
    () => validateDebt({ body: { from: "bob", to: "bob", amount: 100 } }, {}, () => {}),
    RequestValidationError,
  );
});

test("validateRegistration & validateProfileUpdate enforce strict username/name/password rules", () => {
  assert.throws(
    () =>
      validateRegistration(
        { body: { username: "bad/user", firstName: "A", lastName: "B", password: "secret" } },
        {},
        () => {},
      ),
    RequestValidationError,
  );
  assert.throws(
    () => validateProfileUpdate({ body: { firstName: 12345 } }, {}, () => {}),
    RequestValidationError,
  );
  assert.throws(
    () => validateProfileUpdate({ body: {} }, {}, () => {}),
    RequestValidationError,
  );
});

test("idempotency middleware prevents duplicate writes on retries and rejects mismatched payloads", async () => {
  const store = new Map();
  const fakeModel = {
    async create(doc) {
      const id = `${doc.userId}:${doc.method}:${doc.path}:${doc.key}`;
      if (store.has(id)) {
        const err = new Error("duplicate");
        err.code = 11000;
        throw err;
      }
      store.set(id, { ...doc });
      return doc;
    },
    findOne(scope) {
      const id = `${scope.userId}:${scope.method}:${scope.path}:${scope.key}`;
      return {
        lean: async () => store.get(id) || null,
      };
    },
    findOneAndUpdate(scope, update) {
      const id = `${scope.userId}:${scope.method}:${scope.path}:${scope.key}`;
      return {
        exec: async () => {
          const item = store.get(id);
          if (item && item.status === scope.status) {
            Object.assign(item, update.$set);
          }
          return item;
        },
      };
    },
    deleteOne(scope) {
      const id = `${scope.userId}:${scope.method}:${scope.path}:${scope.key}`;
      return {
        exec: async () => {
          const item = store.get(id);
          if (item && (!scope.status || item.status === scope.status)) {
            store.delete(id);
          }
        },
      };
    },
  };

  const mw = createIdempotencyMiddleware(fakeModel);
  let execCount = 0;

  // 1st request
  const req1 = {
    user: { _id: "u1" },
    method: "POST",
    originalUrl: "/groups/g1/expenses",
    body: { title: "Lunch", amount: 1000 },
    get: (name) => (name.toLowerCase() === "idempotency-key" ? "key-1" : undefined),
  };
  const res1 = mockResponse();
  await mw(req1, res1, async () => {
    execCount += 1;
    res1.status(201).json({ _id: "exp1", amount: 1000 });
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(execCount, 1);
  assert.equal(res1.statusCode, 201);

  // 2nd identical retry replays without invoking handler
  const res2 = mockResponse();
  await mw(req1, res2, async () => {
    execCount += 1;
  });
  assert.equal(execCount, 1);
  assert.equal(res2.statusCode, 201);
  assert.deepEqual(res2.body, { _id: "exp1", amount: 1000 });

  // 3rd request reusing same key with different payload gets 409
  const reqDiff = { ...req1, body: { title: "Dinner", amount: 2000 } };
  const res3 = mockResponse();
  await mw(reqDiff, res3, async () => {
    execCount += 1;
  });
  assert.equal(res3.statusCode, 409);
  assert.equal(execCount, 1);

  // Failed 4xx request clears lock so retry with same key can proceed
  const reqFail = { ...req1, get: () => "key-2" };
  const res4 = mockResponse();
  await mw(reqFail, res4, async () => {
    res4.status(400).json({ error: "Bad input" });
  });
  await new Promise((r) => setTimeout(r, 10));
  const res5 = mockResponse();
  await mw(reqFail, res5, async () => {
    execCount += 1;
    res5.status(201).json({ _id: "exp2" });
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(execCount, 2);
  assert.equal(res5.statusCode, 201);
});
