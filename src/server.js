import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webhooks } from './webhooks.js';
import { sellers } from './sellers.js';
import { orders } from './orders.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();

// IMPORTANT: the webhook route is mounted BEFORE express.json(), because Stripe signature verification
// needs the raw request body. If express.json() ran first, it would consume the body and the signature
// check would always fail. Route ordering is load-bearing here.
app.use('/webhooks', webhooks);

// Everything else gets normal JSON parsing.
app.use(express.json());

app.get('/healthz', (_req, res) => res.json({ ok: true, service: 'splitpay' }));
app.get('/config', (_req, res) => res.json({ publishableKey: process.env.STRIPE_PUBLISHABLE_KEY }));

app.use('/sellers', sellers);
app.use('/orders', orders);

// Static demo UI (storefront, seller onboarding, reconciliation).
app.use(express.static(path.join(__dirname, '..', 'public')));

// Central error handler — clean JSON, never leak a stack trace to the client.
app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'internal error' });
});

const port = process.env.PORT || 4242;
app.listen(port, () => console.log(`SplitPay listening on :${port}`));
