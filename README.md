# SplitPay — a real Stripe Connect marketplace (demo)

> A minimal but **correct** two-sided marketplace: sellers onboard via Stripe Connect, buyers pay, the
> platform takes an application fee, and funds route to the seller — with the unglamorous correctness
> (idempotency, signature-verified webhooks, fee-base discipline, refunds with fee reversal) that keeps
> real money from leaking. Built solo as a portfolio piece. **Stripe TEST MODE only.**

This README doubles as the **build journal** — the narrative spine of the accompanying video.

## What it demonstrates (and why a client should care)

| Capability | File | Why it's hard / why it matters |
|---|---|---|
| Connect Express onboarding | `src/sellers.js` | KYC offloaded to Stripe; right account type for the job |
| Destination charge + application fee | `src/orders.js` | Money splits correctly; dispute liability chosen deliberately |
| Fee on subtotal only (excl. tax/tip) | `src/stripe.js` | The #1 most expensive Connect mistake |
| Signature-verified, idempotent webhooks | `src/webhooks.js` | Stops forged events and double-processing |
| Refund with fee + transfer reversal | `src/orders.js` | Edge cases handled, not ignored |
| Reconciliation feed | `src/orders.js` | Every cent is auditable |

## Run it locally

```bash
cp .env.example .env          # fill in TEST keys from your Stripe dashboard
npm install
npm run db:push               # create tables (needs a Postgres in DATABASE_URL)
npm run dev                   # starts on :4242

# in a second terminal — forward webhooks and grab the whsec_ it prints into .env:
npm run stripe:listen
```

Then open `http://localhost:4242/sellers.html` to onboard a test seller, complete Stripe's test
onboarding, and once the `account.updated` webhook flips `chargesEnabled`, buy from them on
`http://localhost:4242/`. Test card: `4242 4242 4242 4242`, any future expiry, any CVC.

## Deploy (get a public URL fast)

Railway / Render / Fly: provision Postgres, set the env vars from `.env.example`, point a webhook
endpoint in the Stripe dashboard at `https://<your-url>/webhooks/stripe`, and copy that endpoint's
signing secret into `STRIPE_WEBHOOK_SECRET`. Done.

## Deliberately out of scope

Auth, multi-currency, production hardening beyond what's narrated, and UI polish. The point is payments
*correctness you can explain*, not feature count. See the video for how each decision would change for a
production system.

## Production notes (what I'd add for real money)

- Live keys in a secrets manager; restricted/rotated; never in the repo.
- Webhook endpoint per environment; replay protection already covered by the ProcessedEvent ledger.
- Disputes/chargebacks handling + `radar` rules; payout schedule tuned per risk.
- Tax via Stripe Tax; 1099-K reporting for US payouts.
- Observability: structured request logs, alerting on webhook failures, a reconciliation job that diffs
  our ledger against Stripe's balance transactions nightly.

---

*Built by John Chen / AllegrowAI. I design and build payments systems like this as a service —
[book a 20-minute teardown of your setup](#).*
