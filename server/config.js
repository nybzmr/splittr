function parsePort(port) {
  const parsedPort = Number(port);
  if (!Number.isInteger(parsedPort) || parsedPort < 1) {
    throw new Error("PORT must be a positive integer.");
  }
  return parsedPort;
}

function parseCorsOrigin(rawOrigin) {
  if (!rawOrigin) return "http://localhost:3000";
  const parts = String(rawOrigin)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length <= 1) return parts[0] || "http://localhost:3000";
  return parts;
}

function getServerConfig(env = process.env) {
  if (!env.MONGODB_URI) {
    throw new Error("MONGODB_URI must be set.");
  }

  const jwtSecret = env.JWT_SECRET || "";
  if (env.NODE_ENV === "production" && (!jwtSecret || jwtSecret === "dev-only-change-me")) {
    throw new Error("JWT_SECRET must be set to a strong secret in production.");
  }

  return {
    corsOrigin: parseCorsOrigin(env.CORS_ORIGIN),
    mongoDB: env.MONGODB_URI,
    port: parsePort(env.PORT || "3001"),
    jwtSecret: jwtSecret || "dev-only-change-me",
  };
}

module.exports = { getServerConfig, parsePort, parseCorsOrigin };
