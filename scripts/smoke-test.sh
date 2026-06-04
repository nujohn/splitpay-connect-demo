#!/usr/bin/env bash
# SplitPay end-to-end smoke test — the run you screen-record for the video, and the proof the demo works.
# Prereqs: server running on $BASE, `stripe listen` forwarding webhooks, a seller already onboarded
# (charges enabled). Pass the onboarded seller id as the first arg.
#
# Usage: ./scripts/smoke-test.sh <sellerId> [BASE_URL]
set -euo pipefail

SELLER_ID="${1:?pass an onboarded sellerId as the first arg}"
BASE="${2:-http://localhost:4242}"

echo "==> 1. Health check"
curl -fsS "$BASE/healthz"; echo

echo "==> 2. Create an order (\$20.00 subtotal + \$1.88 tax)"
RESP=$(curl -fsS -X POST "$BASE/orders" \
  -H 'content-type: application/json' \
  -d "{\"sellerId\":\"$SELLER_ID\",\"description\":\"Demo item\",\"amountSubtotal\":2000,\"amountTax\":188}")
echo "$RESP"
ORDER_ID=$(echo "$RESP" | sed -n 's/.*"orderId":"\([^"]*\)".*/\1/p')
echo "    order: $ORDER_ID"
echo "    -> note applicationFee is computed on the \$20 subtotal only, NOT the \$21.88 total."

echo "==> 3. Confirm the PaymentIntent with a test card (4242...) via Stripe CLI"
echo "    (In the recorded demo, do this from the storefront UI with Stripe Elements instead.)"
echo "    Then watch the 'stripe listen' terminal: payment_intent.succeeded fires the webhook,"
echo "    which marks the order paid — idempotently and only if the signature verifies."

echo "==> 4. Reconciliation — orders with their Stripe ids"
curl -fsS "$BASE/orders" | head -c 1200; echo

echo
echo "Smoke test scaffold complete. For the video, narrate steps 2–4 live and show the Stripe dashboard"
echo "(connected account balance + application fee) alongside this terminal."
