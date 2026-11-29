import Redis from "ioredis";
import dotenv from "dotenv";

dotenv.config();

const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";

// Keep reconnecting forever — returning null from retryStrategy permanently
// kills the client (then capture/start returns "Connection is closed.").
export const redis = new Redis(redisUrl, {
  maxRetriesPerRequest: 3,
  connectTimeout: 10_000,
  commandTimeout: 10_000,
  enableOfflineQueue: true,
  keepAlive: 10_000,
  retryStrategy: (times) => Math.min(times * 200, 5_000),
  reconnectOnError: (err) => {
    const msg = err?.message || "";
    // Recover from READONLY / connection drops without waiting for full close.
    return msg.includes("READONLY") || msg.includes("ECONNRESET");
  },
});

redis.on("connect", () => {
  console.log("Connected to Redis successfully!");
});

redis.on("ready", () => {
  console.log("Redis ready");
});

redis.on("close", () => {
  console.warn("Redis connection closed — reconnecting…");
});

redis.on("reconnecting", (delay) => {
  console.warn(`Redis reconnecting in ${delay}ms…`);
});

redis.on("error", (error) => {
  // Avoid log spam on repeated failures
  if (!redis._lastErrorLog || Date.now() - redis._lastErrorLog > 10_000) {
    console.error("Redis connection error:", error.message || error);
    redis._lastErrorLog = Date.now();
  }
});
