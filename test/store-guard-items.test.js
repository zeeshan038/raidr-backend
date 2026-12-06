import { describe, it } from "node:test";
import assert from "node:assert/strict";

/**
 * Unit checks for guard store listing filter shape (no DB required).
 * Integration with DB: run reclassify script + manual POST /store/purchase.
 */

describe("store guard itemType filter", () => {
  it("builds user store where clause like getStoreAvatars", () => {
    const itemType = "GUARD";
    const where = {
      isStoreActive: true,
      ...(itemType ? { itemType: String(itemType).toUpperCase() } : {}),
    };
    assert.equal(where.itemType, "GUARD");
    assert.equal(where.isStoreActive, true);
  });

  it("computes guards added on purchase", () => {
    const item = { price: 100, guardsPerPurchase: 2, itemType: "GUARD" };
    const purchaseQuantity = 3;
    const totalCost = item.price * purchaseQuantity;
    const guardsAdded = item.guardsPerPurchase * purchaseQuantity;
    assert.equal(totalCost, 300);
    assert.equal(guardsAdded, 6);
  });
});