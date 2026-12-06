/** GPS collect radius for Daily / Rare drops (early reward — win within this distance of the pin). */
export const DAILY_DROP_COLLECT_RADIUS_METERS = 20;

/** Map pin types — rare drops use the same DailyDrop row with isRare=true. */
export const DAILY_DROP_MAP_TYPES = {
  NORMAL: "DAILY_DROP",
  RARE: "DAILY_DROP_RARE",
};

/**
 * Client-facing daily / rare drop shape (dashboard + POST /daily-drop).
 * @param {object} drop Prisma DailyDrop row
 * @param {object} [extras] distanceMeters, isNewlySpawned, collectRadiusMeters, ...
 */
export function formatDailyDropForClient(drop, extras = {}) {
  const isRare = Boolean(drop.isRare);
  return {
    type: isRare ? DAILY_DROP_MAP_TYPES.RARE : DAILY_DROP_MAP_TYPES.NORMAL,
    isRare,
    id: drop.id,
    latitude: drop.latitude,
    longitude: drop.longitude,
    isCollected: drop.isCollected,
    rewardType: drop.rewardType,
    createdAt: drop.createdAt,
    updatedAt: drop.updatedAt,
    ...extras,
  };
}
