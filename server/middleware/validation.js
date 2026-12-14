const mongoose = require("mongoose");
const { RequestValidationError } = require("./errors");

const MAX_USERNAME_LENGTH = 30;
const MAX_NAME_LENGTH = 30;
const MAX_TITLE_LENGTH = 50;
const MAX_PASSWORD_LENGTH = 128;
const MAX_PAISE = 100000000;
const PAISE_EPSILON = 1e-6;
const USERNAME_PATTERN = /^[a-z0-9._-]+$/i;

function ensureObjectBody(request) {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
    throw new RequestValidationError("Request body must be a JSON object.");
  }
}

function normaliseRequiredString(value, fieldName, maxLength) {
  if (typeof value !== "string") {
    throw new RequestValidationError(`${fieldName} must be a string.`);
  }

  const trimmedValue = value.trim();
  if (trimmedValue.length === 0) {
    throw new RequestValidationError(`${fieldName} is required.`);
  }

  if (trimmedValue.length > maxLength) {
    throw new RequestValidationError(
      `${fieldName} must have ${maxLength} characters or fewer.`,
    );
  }

  return trimmedValue;
}

function normaliseUsername(value, fieldName = "Username") {
  const username = normaliseRequiredString(
    value,
    fieldName,
    MAX_USERNAME_LENGTH,
  ).toLowerCase();
  if (username.includes("/") || username.includes("\\")) {
    throw new RequestValidationError(`${fieldName} contains invalid characters.`);
  }
  return username;
}

function normalisePositivePaise(value, fieldName = "Amount") {
  if (typeof value !== "number" && typeof value !== "string") {
    throw new RequestValidationError(
      `${fieldName} must be a finite number of paise.`,
    );
  }

  if (typeof value === "string" && value.trim().length === 0) {
    throw new RequestValidationError(
      `${fieldName} must be a finite number of paise.`,
    );
  }

  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    throw new RequestValidationError(
      `${fieldName} must be a finite number of paise.`,
    );
  }

  const roundedAmount = Math.round(amount);
  if (Math.abs(amount - roundedAmount) > PAISE_EPSILON || !Number.isSafeInteger(roundedAmount)) {
    throw new RequestValidationError(
      `${fieldName} must be an integer number of paise.`,
    );
  }

  if (roundedAmount <= 0) {
    throw new RequestValidationError(
      `${fieldName} must be greater than 0 paise.`,
    );
  }

  if (roundedAmount > MAX_PAISE) {
    throw new RequestValidationError(
      `${fieldName} must not exceed ${MAX_PAISE} paise (₹10,00,000.00).`,
    );
  }

  return roundedAmount;
}

function normaliseBorrowers(borrowers) {
  if (!Array.isArray(borrowers) || borrowers.length === 0) {
    throw new RequestValidationError("Borrowers must be a non-empty array.");
  }

  return borrowers.map((borrower, index) => {
    if (!Array.isArray(borrower) || borrower.length !== 2) {
      throw new RequestValidationError(
        `Borrower ${index + 1} must contain a username and amount.`,
      );
    }

    return [
      normaliseUsername(borrower[0], `Borrower ${index + 1} username`),
      normalisePositivePaise(borrower[1], `Borrower ${index + 1} amount`),
    ];
  });
}

function parseExpensePayload(body) {
  const borrowers = normaliseBorrowers(body.borrowers);
  const amount = normalisePositivePaise(body.amount);
  const borrowerSum = borrowers.reduce((sum, borrower) => sum + borrower[1], 0);

  if (borrowerSum > amount) {
    throw new RequestValidationError(
      "The sum of amounts owed cannot exceed the total expense amount.",
    );
  }

  const lender = normaliseUsername(body.lender, "Lender username");
  const borrowerNames = new Set();
  for (const [username] of borrowers) {
    if (username === lender) {
      throw new RequestValidationError("The lender cannot also be a borrower.");
    }
    if (borrowerNames.has(username)) {
      throw new RequestValidationError("Each borrower can only be included once.");
    }
    borrowerNames.add(username);
  }

  return {
    title: normaliseRequiredString(body.title, "Title", MAX_TITLE_LENGTH),
    lender,
    borrowers,
    amount,
  };
}

function validateRegistration(request, _, next) {
  ensureObjectBody(request);
  const username = normaliseUsername(request.body.username);
  if (!USERNAME_PATTERN.test(username)) {
    throw new RequestValidationError(
      "Username may only contain letters, numbers, dots, underscores, and hyphens.",
    );
  }

  const password = typeof request.body.password === "string" ? request.body.password : "";
  if (password.length < 6) {
    throw new RequestValidationError("Password must have at least 6 characters.");
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new RequestValidationError(
      `Password must have ${MAX_PASSWORD_LENGTH} characters or fewer.`,
    );
  }

  request.body = {
    username,
    firstName: normaliseRequiredString(request.body.firstName, "First name", MAX_NAME_LENGTH),
    lastName: normaliseRequiredString(request.body.lastName, "Last name", MAX_NAME_LENGTH),
    password,
  };
  next();
}

function validateProfileUpdate(request, _, next) {
  ensureObjectBody(request);
  const updates = {};

  if (request.body.firstName !== undefined) {
    updates.firstName = normaliseRequiredString(request.body.firstName, "First name", MAX_NAME_LENGTH);
  }
  if (request.body.lastName !== undefined) {
    updates.lastName = normaliseRequiredString(request.body.lastName, "Last name", MAX_NAME_LENGTH);
  }
  if (request.body.password !== undefined && request.body.password !== "") {
    if (typeof request.body.password !== "string") {
      throw new RequestValidationError("Password must be a string.");
    }
    if (request.body.password.length < 6) {
      throw new RequestValidationError("Password must have at least 6 characters.");
    }
    if (request.body.password.length > MAX_PASSWORD_LENGTH) {
      throw new RequestValidationError(
        `Password must have ${MAX_PASSWORD_LENGTH} characters or fewer.`,
      );
    }
    updates.password = request.body.password;
  }

  if (Object.keys(updates).length === 0) {
    throw new RequestValidationError("No profile changes were provided.");
  }

  request.body = updates;
  next();
}

function validateDebt(request, _, next) {
  ensureObjectBody(request);
  const rawMode = request.body.mode;
  let mode = "direct";
  if (rawMode !== undefined) {
    if (rawMode !== "direct" && rawMode !== "optimised") {
      throw new RequestValidationError("Settlement mode must be 'direct' or 'optimised'.");
    }
    mode = rawMode;
  }

  request.body = {
    from: normaliseUsername(request.body.from, "From username"),
    to: normaliseUsername(request.body.to, "To username"),
    amount: normalisePositivePaise(request.body.amount),
    mode,
  };
  if (request.body.from === request.body.to) {
    throw new RequestValidationError(
      "A debt must be between two different users.",
    );
  }
  next();
}

function validateExpense(request, _, next) {
  ensureObjectBody(request);
  request.body = parseExpensePayload(request.body);
  next();
}

function validateExpenseUpdate(request, _, next) {
  ensureObjectBody(request);
  request.body = parseExpensePayload(request.body);
  next();
}

function validateObjectIdParam(paramName, label = "Identifier") {
  return (request, _, next) => {
    const value = request.params[paramName];
    if (!mongoose.Types.ObjectId.isValid(value)) {
      throw new RequestValidationError(`${label} is invalid.`);
    }
    next();
  };
}

module.exports = {
  MAX_PAISE,
  ensureObjectBody,
  normaliseRequiredString,
  normaliseUsername,
  normalisePositivePaise,
  validateDebt,
  validateExpense,
  validateExpenseUpdate,
  validateObjectIdParam,
  validateProfileUpdate,
  validateRegistration,
};
