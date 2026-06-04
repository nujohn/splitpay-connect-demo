import Stripe from 'stripe';

if (!process.env.STRIPE_SECRET_KEY) {
  throw new Error('STRIPE_SECRET_KEY missing. Copy .env.example to .env and fill in TEST keys.');
}

// Pin the API version. Stripe ships breaking changes behind dated versions; pinning means an
// account-level upgrade in the dashboard never silently changes your code's behavior.
export const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, {
  apiVersion: '2024-12-18.acacia',
  appInfo: { name: 'SplitPay demo', version: '0.1.0' },
});

export const PLATFORM_FEE_BPS = parseInt(process.env.PLATFORM_FEE_BPS || '250', 10);

/**
 * The platform fee, in cents.
 * Charged on the SUBTOTAL ONLY — never on tax (you don't get to keep a cut of the government's money)
 * and never on tip (that's the seller's). Getting this base wrong is the single most common — and most
 * expensive — Connect mistake: it either overcharges sellers (they churn) or underreports revenue.
 */
export function computeApplicationFee(amountSubtotal) {
  return Math.round((amountSubtotal * PLATFORM_FEE_BPS) / 10_000);
}
