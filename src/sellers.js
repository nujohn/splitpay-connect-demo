import { Router } from 'express';
import { stripe } from './stripe.js';
import { prisma } from './db.js';

export const sellers = Router();

/**
 * Create a seller and kick off Stripe Connect (Express) onboarding.
 *
 * Why Express (vs Standard / Custom):
 *  - Express: Stripe hosts the onboarding + a dashboard, and Stripe owns KYC/identity verification.
 *    You get a connected account with minimal compliance burden. Best default for most marketplaces.
 *  - Standard: the seller has their own full Stripe account (good if they're already Stripe merchants).
 *  - Custom: you build the entire onboarding UI and own more compliance. Only when you need full control.
 *
 * We offload identity verification to Stripe on purpose — KYC is a regulated minefield you don't want
 * to own unless you have to.
 */
sellers.post('/', async (req, res, next) => {
  try {
    const { name, email } = req.body;
    if (!name || !email) return res.status(400).json({ error: 'name and email required' });

    const account = await stripe.accounts.create(
      {
        type: 'express',
        email,
        capabilities: {
          card_payments: { requested: true },
          transfers: { requested: true },
        },
        business_type: 'individual',
        metadata: { app: 'splitpay' },
      },
      // Idempotency key: if this request is retried (network blip, double-click), Stripe returns the
      // SAME account instead of creating a duplicate. Every create/charge write should pass one.
      { idempotencyKey: `seller-create:${email}` },
    );

    const seller = await prisma.seller.create({
      data: { name, email, stripeAccountId: account.id },
    });

    const link = await accountLinkFor(account.id);
    res.json({ sellerId: seller.id, onboardingUrl: link.url });
  } catch (err) {
    next(err);
  }
});

/** Re-generate an onboarding link (they expire / can be abandoned and resumed). */
sellers.post('/:id/onboarding-link', async (req, res, next) => {
  try {
    const seller = await prisma.seller.findUnique({ where: { id: req.params.id } });
    if (!seller?.stripeAccountId) return res.status(404).json({ error: 'seller not found' });
    const link = await accountLinkFor(seller.stripeAccountId);
    res.json({ onboardingUrl: link.url });
  } catch (err) {
    next(err);
  }
});

/** List sellers (drives the storefront + reconciliation UI). */
sellers.get('/', async (_req, res, next) => {
  try {
    const all = await prisma.seller.findMany({ orderBy: { createdAt: 'desc' } });
    res.json(all);
  } catch (err) {
    next(err);
  }
});

function accountLinkFor(accountId) {
  const base = process.env.PUBLIC_BASE_URL || 'http://localhost:4242';
  return stripe.accountLinks.create({
    account: accountId,
    // refresh_url is hit if the link expired before they finished — we just mint a new one.
    refresh_url: `${base}/sellers.html?refresh=${accountId}`,
    // return_url is where Stripe sends them when they're done. Onboarding being "done" here does NOT
    // mean charges are enabled — that's confirmed by the account.updated webhook, not this redirect.
    return_url: `${base}/sellers.html?done=1`,
    type: 'account_onboarding',
  });
}
