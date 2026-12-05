#!/bin/sh
# Runs all Aarogyam treatment-to-bill and role-based E2E canary suites locally (zero cloud spend).
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "=== 1/3 Backend real-DB canaries (phone_bill + treatment_bill_canaries) ==="
export DATABASE_URL="${DATABASE_URL:-postgres://localhost:5432/postgres}"
cargo test -p aarogyam-api --test phone_bill --test treatment_bill_canaries -- --include-ignored

echo "=== 2/3 Mobile KMP role canaries (Doctor, Receptionist, Assistant) ==="
scripts/mobile-deps.sh >/dev/null
(cd mobile && ./gradlew -q :shared:jvmTest --tests 'com.aarogyam.staff.canaries.*')

echo "=== 3/3 Android VisitMoney / logic unit tests ==="
(cd mobile && ./gradlew -q :androidApp:testLocalDebugUnitTest --tests 'com.aarogyam.staff.android.ui.visit.*')

echo "All Aarogyam E2E canaries passed."
