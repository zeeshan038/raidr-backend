/**
 * One-off / ops: fix Store rows created as AVATAR that are guard products (e.g. name "Guard").
 * Safe only when no UserOwnedAvatar rows and no user has selectedAvatarId pointing at the item.
 *
 * Usage: node scripts/reclassifyMisclassifiedGuardStoreItem.js
 *        node scripts/reclassifyMisclassifiedGuardStoreItem.js --id=<store-uuid>
 *        node scripts/reclassifyMisclassifiedGuardStoreItem.js --dry-run
 */
import dotenv from "dotenv";
dotenv.config();

import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const dryRun = process.argv.includes("--dry-run");
const idArg = process.argv.find((a) => a.startsWith("--id="));
const explicitId = idArg ? idArg.split("=")[1] : null;

async function reclassifyOne(item) {
  const [ownedCount, equippedCount] = await Promise.all([
    prisma.userOwnedAvatar.count({ where: { storeId: item.id } }),
    prisma.user.count({ where: { selectedAvatarId: item.id } }),
  ]);

  if (ownedCount > 0 || equippedCount > 0) {
    console.warn(
      `SKIP ${item.id} (${item.name}): owned=${ownedCount}, equipped=${equippedCount}`
    );
    return false;
  }

  if (dryRun) {
    console.log(`DRY-RUN would set itemType=GUARD for ${item.id} (${item.name})`);
    return true;
  }

  const updated = await prisma.store.update({
    where: { id: item.id },
    data: { itemType: "GUARD" },
  });
  console.log(`Updated ${updated.id} (${updated.name}) → itemType=${updated.itemType}`);
  return true;
}

async function main() {
  let candidates = [];

  if (explicitId) {
    const one = await prisma.store.findUnique({ where: { id: explicitId } });
    if (!one) {
      console.error("Store item not found:", explicitId);
      process.exit(1);
    }
    if (one.itemType === "GUARD") {
      console.log("Already GUARD:", one.id);
      process.exit(0);
    }
    candidates = [one];
  } else {
    candidates = await prisma.store.findMany({
      where: {
        itemType: "AVATAR",
        OR: [
          { name: { equals: "Guard", mode: "insensitive" } },
          { name: { contains: "guard", mode: "insensitive" } },
        ],
      },
    });
  }

  if (candidates.length === 0) {
    console.log("No misclassified guard candidates found.");
    process.exit(0);
  }

  let fixed = 0;
  for (const item of candidates) {
    if (await reclassifyOne(item)) fixed += 1;
  }
  console.log(`Done. ${fixed}/${candidates.length} candidate(s) processed.`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());