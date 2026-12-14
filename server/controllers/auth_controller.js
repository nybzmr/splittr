const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const userModel = require("../models/user");
const { RequestValidationError } = require("../middleware/errors");

function createToken(user) {
  return jwt.sign({ userId: user._id.toString() }, process.env.JWT_SECRET, { expiresIn: "7d" });
}

function publicUser(user) {
  return {
    _id: user._id,
    username: user.username,
    firstName: user.firstName,
    lastName: user.lastName,
  };
}

exports.register = async (request, response) => {
  const { username, firstName, lastName, password } = request.body;

  const existing = await userModel.findOne({ username: username.toLowerCase() });
  if (existing) return response.status(409).json({ error: "Username already exists." });

  const passwordHash = await bcrypt.hash(password, 10);
  const user = await userModel.create({ username, firstName, lastName, passwordHash });
  response.status(201).json({ token: createToken(user), user: publicUser(user) });
};

exports.login = async (request, response) => {
  if (!request.body || typeof request.body !== "object" || Array.isArray(request.body)) {
    throw new RequestValidationError("Request body must be a JSON object.");
  }
  const username = String(request.body.username || "").trim().toLowerCase();
  const password = typeof request.body.password === "string" ? request.body.password : "";
  if (!username || !password) {
    return response.status(401).json({ error: "Invalid username or password." });
  }

  const user = await userModel.findOne({ username });
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return response.status(401).json({ error: "Invalid username or password." });
  }
  response.json({ token: createToken(user), user: publicUser(user) });
};

exports.me = async (request, response) => {
  response.json({ user: publicUser(request.user) });
};

exports.updateProfile = async (request, response) => {
  const updates = {};
  if (request.body.firstName !== undefined) updates.firstName = request.body.firstName;
  if (request.body.lastName !== undefined) updates.lastName = request.body.lastName;
  if (request.body.password !== undefined) {
    updates.passwordHash = await bcrypt.hash(request.body.password, 10);
  }

  const user = await userModel.findByIdAndUpdate(request.user._id, updates, {
    new: true,
    runValidators: true,
  });
  if (!user) return response.status(404).json({ error: "User account not found." });
  response.json({ user: publicUser(user) });
};
