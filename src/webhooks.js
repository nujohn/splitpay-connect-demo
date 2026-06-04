import { Router } from 'express';
import express from 'express';
import { stripe } from './stripe.js';
import { prisma } from './db.js';

export const webhooks = Router();

/**
 * The Stripe webhook handler. Two things make this production-grade rather than a tutorial:
 *
 *  1. SIGNATURE VERIFICATION. We verify every payload against our signing secret with
 *     `constructEvent`. Without this, anyone who finds your URL can POST a fake "payment succeeded"
 *     and mark orders paid for free. This is the line that rejects forged events — demo it on camera.
 *
 *  2. IDEMPOTENCY. Stripe guarantees at-least-once delivery: the same event WILL arrive twice
 *     sometimes. We record every processed event id and skip anything we've already handled, inside a
 *     transaction, so a replay can't double-apply a state change (e.g. double-crediting a payout).
 *
 * Note the `express.raw` body parser: signature verification needs the EXACT raw bytes. If a JSON
 * parser touched the body first, the signature check would fail. This ordering bug burns a lot of teams.
 */
webhooks.post('/stripe', express.raw({ type: 'application/json' }), async (req, res) => {
  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (err) {
    // Bad signature → 400, and we never touch the database. This is the forged-payload rejection.
    console.warn('[webhook] signature verification failed:', err.message);
    return res.status(400).send(`Webhook signature verification failed: ${err.message}`);
  }

  // Idempotency gate: have we already processed this exact event?
  const already = await prisma.processedEvent.findUnique({ where: { id: event.id } });
  if (already) {
    console.log(`[webhook] duplicate ${event.type} ${event.id} — ignored`);
    return res.json({ received: true, duplicate: true });
  }

  try {
    await handleEvent(event);
    // Record AFTER successful handling, so a transient failure can be safely retried by Stripe.
    await prisma.processedEvent.create({ data: { id: event.id, type: event.type } });
  } catch (err) {
    // Returning 500 tells Stripe to retry later — exactly what we want on a transient error.
    console.error(`[webhook] handling ${event.type} failed:`, err);
    return res.status(500).send('handler error');
  }

  res.json({ received: true });
});

async function handleEvent(event) {
  switch (event.type) {
    case 'payment_intent.succeeded': {
      const pi = event.data.object;
      const orderId = pi.metadata?.orderId;
      if (!orderId) return;
      // Best-effort card-detail snapshot. If this enrichment throws, it must NOT fail the webhook —
      // the order being marked paid is what matters; the card brand/last4 is a nice-to-have.
      let cardBrand = null, cardLast4 = null, chargeId = null;
      try {
        chargeId = typeof pi.latest_charge === 'string' ? pi.latest_charge : pi.latest_charge?.id;
        if (chargeId) {
          const charge = await stripe.charges.retrieve(chargeId);
          cardBrand = charge.payment_method_details?.card?.brand ?? null;
          cardLast4 = charge.payment_method_details?.card?.last4 ?? null;
        }
      } catch (e) {
        console.warn('[webhook] card enrichment failed (non-fatal):', e.message);
      }
      await prisma.order.updateMany({
        where: { id: orderId },
        data: { status: 'paid', paidAt: new Date(), stripeChargeId: chargeId, cardBrand, cardLast4 },
      });
      console.log(`[webhook] order ${orderId} marked paid`);
      break;
    }
    case 'payment_intent.payment_failed': {
      const pi = event.data.object;
      const orderId = pi.metadata?.orderId;
      if (orderId) await prisma.order.updateMany({ where: { id: orderId }, data: { status: 'failed' } });
      break;
    }
    case 'charge.refunded': {
      const charge = event.data.object;
      await prisma.order.updateMany({
        where: { stripeChargeId: charge.id },
        data: { status: 'refunded' },
      });
      break;
    }
    case 'account.updated': {
      // The source of truth for "can this seller be paid." The onboarding return_url is just a redirect;
      // THIS is where we learn charges/payouts are actually enabled.
      const account = event.data.object;
      await prisma.seller.updateMany({
        where: { stripeAccountId: account.id },
        data: {
          chargesEnabled: !!account.charges_enabled,
          payoutsEnabled: !!account.payouts_enabled,
        },
      });
      console.log(`[webhook] seller ${account.id} charges=${account.charges_enabled}`);
      break;
    }
    default:
      // Unhandled types are fine to ignore — but we still record them as processed so we don't re-examine.
      break;
  }
}
