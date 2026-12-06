/**
 * Seed a rare daily drop for QA (dev/staging DB).
 *
 * Usage:
 *   node scripts/seedRareDailyDrop.js list-users
 *   node scripts/seedRareDailyDrop.js create --user-id=UUID [--lat=33.565] [--lng=73.150]
 *   node scripts/seedRareDailyDrop.js create --email=user@example.com --reward=2X_BOOST_24H
 *   node scripts/seedRareDailyDrop.js create --user-id=UUID --replace --push
 *   node scripts/seedRareDailyDrop.js create --email=user@example.com --normal --replace
 *   node scripts/seedRareDailyDrop.js create-all --replace --push
 *
 * Flags:
 *   --user-id=UUID     Target user (required for create unless --email)
 *   --email=...        Resolve user by email
 *   --normal           Normal daily drop (100_COINS, isRare=false, map type DAILY_DROP)
 *   --lat / --lng      Drop pin for single-user create (defaults: user lat/long)
 *   --reward=TYPE      Rare only: 2X_BOOST_24H | INSTANT_CAPTURE | AVATAR | VOUCHER (default: 2X_BOOST_24H)
 *   --replace          Delete today's existing DailyDrop(s) before creating
 *   --push             Rare only: send rare_drop_spawned FCM (needs user fcmToken)
 */
import { getEconomyConfig } from "../utils/economyConfig.js";
import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { getApps } from "firebase-admin/app";
import {
  notifyUserIfAllowed,
  SP_NOTIFICATION_CATEGORIES,
} from "../utils/singlePlayerNotify.js";
import { buildPushData, PUSH_TYPE } from "../utils/pushNotificationPayload.js";
import "../config/firebase.js";

dotenv.config();

const prisma = new PrismaClient();

const DEFAULT_LAT = 33.565613;
const DEFAULT_LNG = 73.150328;
const RARE_REWARDS = ["2X_BOOST_24H", "INSTANT_CAPTURE", "AVATAR", "VOUCHER"];

function parseArgs(argv) {
  const cmd = argv[2] || "help";
  const flags = {};
  for (const arg of argv.slice(3)) {
    if (arg.startsWith("--")) {
      const [key, val] = arg.slice(2).split("=");
      flags[key] = val === undefined ? true : val;
    }
  }
  return { cmd, flags };
}

function startOfTodayLocal() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function userDefaultCoords(user) {
  const lat = user.lat != null && user.lat !== "" ? parseFloat(user.lat) : NaN;
  const lng = user.long != null && user.long !== "" ? parseFloat(user.long) : NaN;
  return {
    lat: Number.isFinite(lat) ? lat : DEFAULT_LAT,
    lng: Number.isFinite(lng) ? lng : DEFAULT_LNG,
  };
}

/** Small random offset (~50–150 m) so bulk drops are not stacked on one pin. */
function jitterCoords(lat, lng, minMeters = 50, maxMeters = 150) {
  const u = Math.random();
  const v = Math.random();
  const meters = minMeters + (maxMeters - minMeters) * Math.sqrt(u);
  const bearing = 2 * Math.PI * v;
  const dLat = (meters * Math.cos(bearing)) / 111_320;
  const dLng =
    (meters * Math.sin(bearing)) / (111_320 * Math.cos((lat * Math.PI) / 180));
  return { lat: lat + dLat, lng: lng + dLng };
}

async function resolveUser(flags) {
  if (flags["user-id"]) {
    const u = await prisma.user.findUnique({ where: { id: flags["user-id"] } });
    if (!u) throw new Error(`User not found: ${flags["user-id"]}`);
    return u;
  }
  if (flags.email) {
    const u = await prisma.user.findFirst({ where: { email: flags.email } });
    if (!u) throw new Error(`User not found for email: ${flags.email}`);
    return u;
  }
  throw new Error("Pass --user-id=UUID or --email=...");
}

async function loadRewardPools() {
  const [avatars, vouchers] = await Promise.all([
    prisma.avatar.findMany({ select: { frontUrl: true, backUrl: true }, take: 100 }),
    prisma.commercialVoucher.findMany({
      where: { isActive: true, quantity: { gt: 0 } },
      take: 100,
    }),
  ]);
  return { avatars, vouchers };
}

function buildNormalRewardPayload(coinAmount) {
  return {
    isRare: false,
    rewardType: "100_COINS",
    rewardAmount: coinAmount,
    rewardAvatarFrontUrl: null,
    rewardAvatarBackUrl: null,
    rewardVoucherTitle: null,
    rewardVoucherSponsor: null,
    rewardVoucherCode: null,
    rewardVoucherImageUrl: null,
  };
}

function buildRareRewardPayload(rewardType, pools) {
  const type = rewardType || "2X_BOOST_24H";
  if (!RARE_REWARDS.includes(type)) {
    throw new Error(`Invalid --reward=${type}. Use: ${RARE_REWARDS.join(", ")}`);
  }

  const data = {
    isRare: true,
    rewardType: type,
    rewardAmount: null,
    rewardAvatarFrontUrl: null,
    rewardAvatarBackUrl: null,
    rewardVoucherTitle: null,
    rewardVoucherSponsor: null,
    rewardVoucherCode: null,
    rewardVoucherImageUrl: null,
  };

  if (type === "AVATAR") {
    if (!pools.avatars.length) {
      data.rewardType = "2X_BOOST_24H";
      return data;
    }
    const a = pools.avatars[Math.floor(Math.random() * pools.avatars.length)];
    data.rewardAvatarFrontUrl = a.frontUrl;
    data.rewardAvatarBackUrl = a.backUrl;
  } else if (type === "VOUCHER") {
    if (!pools.vouchers.length) {
      data.rewardType = "2X_BOOST_24H";
      return data;
    }
    const v = pools.vouchers[Math.floor(Math.random() * pools.vouchers.length)];
    data.rewardVoucherTitle = v.title;
    data.rewardVoucherSponsor = v.sponsorName;
    data.rewardVoucherCode = v.redemptionCode;
    data.rewardVoucherImageUrl = v.imageUrl;
  }

  return data;
}

async function sendRareDropPush(userId, dropId) {
  await notifyUserIfAllowed(
    prisma,
    userId,
    SP_NOTIFICATION_CATEGORIES.RARE_DROP,
    "Rare drop spawned!",
    "A rare daily drop appeared nearby. Open the map to collect it before it's gone.",
    buildPushData({
      type: PUSH_TYPE.RARE_DROP_SPAWNED,
      dropId,
    })
  );
}

async function listUsers() {
  const users = await prisma.user.findMany({
    take: 25,
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      email: true,
      name: true,
      lat: true,
      long: true,
      fcmToken: true,
    },
  });
  if (users.length === 0) {
    console.log("No users in DB.");
    return;
  }
  console.log("\nRecent users:\n");
  for (const u of users) {
    const token = u.fcmToken ? "yes" : "no";
    console.log(`  ${u.id}`);
    console.log(`    ${u.email ?? "(no email)"} | ${u.name} | FCM: ${token}`);
    if (u.lat != null && u.long != null) console.log(`    last loc: ${u.lat}, ${u.long}`);
    console.log("");
  }
}

async function buildDropPayload(flags, pools) {
  if (flags.normal) {
    const economy = await getEconomyConfig(prisma);
    return buildNormalRewardPayload(economy.dailyDropCoinsNormal);
  }
  return buildRareRewardPayload(flags.reward, pools);
}

async function seedDailyDropForUser(user, flags, { today, pools, fixedLat, fixedLng, verbose }) {
  if (flags.replace) {
    await prisma.dailyDrop.deleteMany({
      where: { userId: user.id, createdAt: { gte: today } },
    });
  } else {
    const existing = await prisma.dailyDrop.findFirst({
      where: { userId: user.id, createdAt: { gte: today } },
    });
    if (existing) {
      return { status: "skipped", reason: "has_drop_today", existingId: existing.id };
    }
  }

  const base = userDefaultCoords(user);
  let lat = fixedLat != null ? fixedLat : base.lat;
  let lng = fixedLng != null ? fixedLng : base.lng;
  if (fixedLat == null && fixedLng == null) {
    ({ lat, lng } = jitterCoords(lat, lng));
  }

  const reward = await buildDropPayload(flags, pools);
  const drop = await prisma.dailyDrop.create({
    data: {
      userId: user.id,
      latitude: lat,
      longitude: lng,
      isCollected: false,
      ...reward,
    },
  });

  if (flags.push && !flags.normal) {
    await sendRareDropPush(user.id, drop.id);
  }

  if (verbose) {
    const mapType = drop.isRare ? "DAILY_DROP_RARE" : "DAILY_DROP";
    console.log(
      `  ${user.email ?? user.id} → ${mapType} ${drop.id} (${drop.rewardType}) @ ${lat.toFixed(6)}, ${lng.toFixed(6)}`
    );
  }

  return { status: "created", drop };
}

async function createRareDrop(flags) {
  if (flags.push && flags.normal) {
    console.warn("Note: --push is ignored for --normal (server does not FCM normal daily spawns).");
    flags.push = false;
  }
  warnIfPushUnavailable(flags);
  const user = await resolveUser(flags);
  const today = startOfTodayLocal();
  const pools = await loadRewardPools();

  const fixedLat = flags.lat != null ? parseFloat(flags.lat) : null;
  const fixedLng = flags.lng != null ? parseFloat(flags.lng) : null;

  const result = await seedDailyDropForUser(user, flags, {
    today,
    pools,
    fixedLat,
    fixedLng,
    verbose: false,
  });

  if (result.status === "skipped") {
    console.log("User already has a drop today. Use --replace or collect/delete it first.");
    console.log("Existing:", result.existingId);
    return;
  }

  const { drop } = result;
  const mapPinType = drop.isRare ? "DAILY_DROP_RARE" : "DAILY_DROP";
  console.log(`\n${drop.isRare ? "Rare" : "Normal daily"} drop created:`);
  console.log("  dropId:", drop.id);
  console.log("  userId:", user.id);
  console.log("  mapPinType:", mapPinType);
  console.log("  isRare:", drop.isRare);
  console.log("  rewardType:", drop.rewardType);
  if (drop.rewardAmount != null) console.log("  rewardAmount:", drop.rewardAmount);
  console.log("  location:", drop.latitude, drop.longitude);
  console.log("\nCollect via app or POST /api/single-player/daily-drop/collect with dropId + GPS within 20m.");
  if (flags.push) {
    console.log("Push attempted (requires masterEnabled + rareDropAlerts + fcmToken).");
  }
}

function warnIfPushUnavailable(flags) {
  if (!flags.push) return;
  if (getApps().length === 0) {
    console.warn(
      "Warning: --push set but Firebase is not initialized (set FIREBASE_ADMIN_SDK_JSON in .env). Drops will still be created; pushes skipped."
    );
    flags.push = false;
  }
}

async function createRareDropForAllUsers(flags) {
  warnIfPushUnavailable(flags);
  const today = startOfTodayLocal();
  const pools = await loadRewardPools();

  if (flags.reward === "AVATAR" && pools.avatars.length === 0) {
    console.warn("No avatars in DB; all drops will fall back to 2X_BOOST_24H.");
  }
  if (flags.reward === "VOUCHER" && pools.vouchers.length === 0) {
    console.warn("No active vouchers; all drops will fall back to 2X_BOOST_24H.");
  }

  const users = await prisma.user.findMany({
    select: { id: true, email: true, name: true, lat: true, long: true },
    orderBy: { createdAt: "asc" },
  });

  if (users.length === 0) {
    console.log("No users in DB.");
    return;
  }

  if (flags.replace) {
    const deleted = await prisma.dailyDrop.deleteMany({
      where: { createdAt: { gte: today }, userId: { in: users.map((u) => u.id) } },
    });
    console.log(`Removed ${deleted.count} drop(s) created today for all users (--replace).`);
  }

  console.log(`Seeding rare drops for ${users.length} user(s)…\n`);

  let created = 0;
  let skipped = 0;
  let pushed = flags.push ? 0 : null;

  for (const user of users) {
    const result = await seedDailyDropForUser(user, flags, {
      today,
      pools,
      fixedLat: null,
      fixedLng: null,
      verbose: true,
    });
    if (result.status === "created") {
      created += 1;
      if (flags.push) pushed += 1;
    } else {
      skipped += 1;
      console.log(`  skip ${user.email ?? user.id} (already has drop today; use --replace)`);
    }
  }

  console.log("\nDone.");
  console.log(`  created: ${created}`);
  console.log(`  skipped: ${skipped}`);
  if (flags.push) {
    console.log(`  push attempted for each created drop (${pushed})`);
  }
}

async function main() {
  const { cmd, flags } = parseArgs(process.argv);
  try {
    if (cmd === "list-users") await listUsers();
    else if (cmd === "create") await createRareDrop(flags);
    else if (cmd === "create-all") await createRareDropForAllUsers(flags);
    else {
      console.log("Commands: list-users | create | create-all");
      console.log("Example: node scripts/seedRareDailyDrop.js create --user-id=YOUR_UUID --replace --push");
      console.log("Example: node scripts/seedRareDailyDrop.js create-all --replace --push");
    }
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});