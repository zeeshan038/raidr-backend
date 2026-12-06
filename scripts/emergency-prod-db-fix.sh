#!/bin/sh
# One-shot fix for legacy prod DB (P3005) + missing Single Player columns.
# Run on server from repo root:
#   docker compose run --rm --no-deps --entrypoint sh api scripts/emergency-prod-db-fix.sh
set -e
cd "$(dirname "$0")/.."

echo "==> DATABASE_URL=${DATABASE_URL:-not set}"

echo "==> Applying User model columns (login / coinBoostMultiplier)..."
npx prisma db execute --file scripts/fix-user-model-columns.sql --schema prisma/schema.prisma || true

echo "==> Applying idempotent schema SQL..."
npx prisma db execute --file scripts/apply-single-player-schema.sql --schema prisma/schema.prisma || true
npx prisma db execute --file scripts/fix-profile-preferences-schema.sql --schema prisma/schema.prisma || true

echo "==> Clearing failed migration flags (P3009)..."
for _ in 1 2 3; do
  npx prisma migrate resolve --rolled-back 20261010120000_single_player_phase2_ownership 2>/dev/null || true
done

echo "==> Baselining migration history..."
for name in \
  0_init \
  20260826150459_init \
  20261004180000_coin_rush_winners_count \
  20261010120000_single_player_phase2_ownership \
  20261010140000_sp_guards_b2b_config \
  20261010180000_sp_phase2_complete \
  20261010200000_store_guard_products \
  20261012120000_sp_max_owned_zones \
  20261014100000_user_sp_boost_columns \
  20261014220000_brand_month_xp \
  20261015010000_drop_brand_month_milestones \
  20261015020000_brand_month_milestones_compat \
  20261015183000_user_profile_preferences \
  20261102120000_xp_coin_economy_config \
  20261102140000_referral_invite_module \
  20261103180000_normal_zone_passive_ledger \
  20261105200000_store_sp_avatar_timing \
  20261113120000_live_event_silent_drop \
  20261114123000_live_event_coin_reward \
  20261114130000_live_event_optional_merchant \
  20261114140000_live_event_silent_coupon \
  20261123180000_coin_rush_winner_lock_answer_locales \
  20261123220000_nfc_visit_tags \
  20261124010000_nfc_receipt_phase2
do
  npx prisma migrate resolve --applied "$name" 2>/dev/null || true
done

echo "==> migrate deploy..."
npx prisma migrate deploy || true

echo "==> Seed profile preference options (onboarding)..."
node scripts/seedProfilePreferenceOptions.js || true

echo "==> Done. Restart API: docker compose up -d api"
