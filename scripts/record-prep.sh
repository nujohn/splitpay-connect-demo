#!/usr/bin/env bash
# record-prep.sh — get SplitPay into a clean, camera-ready state for recording the demo video.
#
# What it does:
#   1. Ensures Postgres is up.
#   2. Resets the DB to a clean slate (no leftover test orders cluttering the reconciliation view).
#   3. Creates ONE seller and onboards it to "charges enabled" (via a Custom test account, so you don't
#      have to click through Stripe's hosted onboarding on camera — the storefront is instantly usable).
#   4. Prints the exact next commands to start the server + webhook listener.
#
# Run this, then start the server + `stripe listen`, zoom your browser, and you're ready to hit record.
#
# Usage:  ./scripts/record-prep.sh
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env ]; then echo "✗ .env missing. Copy .env.example and add your TEST keys."; exit 1; fi

echo "==> 1/4  Ensuring Postgres is up…"
docker compose up -d >/dev/null 2>&1 || true
for i in $(seq 1 20); do docker exec splitpay-db pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
echo "    Postgres ready."

echo "==> 2/4  Resetting the database to a clean slate…"
node --env-file=.env -e '
const { PrismaClient } = require("@prisma/client");
const p = new PrismaClient();
(async () => {
  await p.processedEvent.deleteMany({});
  await p.order.deleteMany({});
  await p.seller.deleteMany({});
  await p.$disconnect();
  console.log("    DB cleared.");
})();
'

echo "==> 3/4  Creating + onboarding a demo seller (Custom test account, instantly payable)…"
node --env-file=.env -e '
const Stripe = require("stripe");
const { PrismaClient } = require("@prisma/client");
const s = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: "2024-12-18.acacia" });
const p = new PrismaClient();
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const acct = await s.accounts.create({
    type: "custom", country: "US",
    capabilities: { card_payments: { requested: true }, transfers: { requested: true } },
    business_type: "individual",
    individual: {
      first_name: "Demo", last_name: "Seller", email: "demo-seller@demotea.co",
      phone: "+15555550123", ssn_last_4: "0000", dob: { day: 1, month: 1, year: 1990 },
      address: { line1: "address_full_match", city: "San Jose", state: "CA", postal_code: "95112", country: "US" },
    },
    business_profile: { mcc: "5812", url: "https://demotea.co", product_description: "Tea and beverages" },
    external_account: { object: "bank_account", country: "US", currency: "usd", routing_number: "110000000", account_number: "000123456789" },
    tos_acceptance: { date: Math.floor(Date.now()/1000), ip: "8.8.8.8" },
  });
  process.stdout.write("    Waiting for Stripe to enable charges");
  let enabled = false;
  for (let i = 0; i < 18; i++) {
    const a = await s.accounts.retrieve(acct.id);
    if (a.charges_enabled) { enabled = true; break; }
    process.stdout.write("."); await sleep(5000);
  }
  console.log(enabled ? " enabled!" : " (still pending — rerun if storefront shows no sellers)");
  await p.seller.create({ data: { name: "Demo Tea Co", email: "demo-seller@demotea.co", stripeAccountId: acct.id, chargesEnabled: enabled, payoutsEnabled: false } });
  await p.$disconnect();
})();
'

echo ""
echo "==> 4/4  Ready to record. Open two terminals:"
echo ""
echo "    Terminal 1:  cd $(pwd) && npm run dev"
echo "    Terminal 2:  cd $(pwd) && npm run stripe:listen"
echo ""
echo "    Then: browser to http://localhost:4242  (zoom to ~125% for legibility),"
echo "    Stripe dashboard open in another tab (TEST mode), and follow the teleprompter script."
