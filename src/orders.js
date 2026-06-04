import { Router } from 'express';
import { stripe, computeApplicationFee } from './stripe.js';
import { prisma } from './db.js';

export const orders = Router();

/**
 * Create an order and a PaymentIntent that splits the money.
 *
 * This is a DESTINATION CHARGE: the platform creates the charge, takes an application_fee_amount, and
 * `transfer_data.destination` routes the remainder to the seller's connected account.
 *
 * Destination charge vs. separate-charge-and-transfer:
 *  - Destination (used here): simplest. Platform is the merchant of record; Stripe moves the seller's
 *    share automatically. The PLATFORM owns dispute/refund liability.
 *  - Separate charge + transfer: the connected account is merchant of record (owns disputes). Use when
 *    the seller must appear on the customer's statement or own chargeback liability.
 * Choosing between these is exactly the kind of decision a client is paying you to get right.
 */
orders.post('/', async (req, res, next) => {
  try {
    const { sellerId, description, amountSubtotal, amountTax = 0 } = req.body;
    if (!sellerId || !amountSubtotal) {
      return res.status(400).json({ error: 'sellerId and amountSubtotal (cents) required' });
    }

    const seller = await prisma.seller.findUnique({ where: { id: sellerId } });
    if (!seller?.stripeAccountId) return res.status(404).json({ error: 'seller not found' });
    // Guard: never attempt a charge to a seller Stripe hasn't cleared. Without this you get cryptic
    // Stripe errors at pay time instead of a clean, explainable failure.
    if (!seller.chargesEnabled) {
      return res.status(409).json({ error: 'seller has not completed onboarding (charges disabled)' });
    }

    const fee = computeApplicationFee(amountSubtotal); // on subtotal only — see stripe.js
    const total = amountSubtotal + amountTax;

    const order = await prisma.order.create({
      data: {
        sellerId,
        description: description || 'Item',
        amountSubtotal,
        amountTax,
        applicationFee: fee,
      },
    });

    const intent = await stripe.paymentIntents.create(
      {
        amount: total, // customer is charged subtotal + tax; the FEE comes out of that, it's not added on
        currency: 'usd',
        application_fee_amount: fee,
        transfer_data: { destination: seller.stripeAccountId },
        metadata: { orderId: order.id, app: 'splitpay' },
        automatic_payment_methods: { enabled: true },
      },
      // Idempotency keyed to OUR order id: a retried create returns the same PaymentIntent, so a
      // double-submit can never create two charges for one order.
      { idempotencyKey: `order-pi:${order.id}` },
    );

    await prisma.order.update({
      where: { id: order.id },
      data: { stripePaymentIntentId: intent.id },
    });

    res.json({
      orderId: order.id,
      clientSecret: intent.client_secret,
      amountTotal: total,
      applicationFee: fee,
      sellerReceives: total - fee,
    });
  } catch (err) {
    next(err);
  }
});

/** Refund an order, reversing the application fee so the platform doesn't keep a cut of a refunded sale. */
orders.post('/:id/refund', async (req, res, next) => {
  try {
    const order = await prisma.order.findUnique({ where: { id: req.params.id } });
    if (!order?.stripePaymentIntentId) return res.status(404).json({ error: 'order not found' });
    if (order.status !== 'paid') return res.status(409).json({ error: `cannot refund a ${order.status} order` });

    await stripe.refunds.create(
      {
        payment_intent: order.stripePaymentIntentId,
        // Pull the seller's share back too, and reverse OUR fee. Without this the platform would
        // effectively eat the refund on the seller's behalf — a real money leak.
        reverse_transfer: true,
        refund_application_fee: true,
      },
      { idempotencyKey: `order-refund:${order.id}` },
    );

    // We mark refunded here optimistically; the charge.refunded webhook is the source of truth and
    // will confirm it idempotently.
    await prisma.order.update({ where: { id: order.id }, data: { status: 'refunded' } });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

/** Reconciliation feed: every order with its Stripe ids, for auditing money in vs. money recorded. */
orders.get('/', async (_req, res, next) => {
  try {
    const all = await prisma.order.findMany({
      orderBy: { createdAt: 'desc' },
      include: { seller: { select: { name: true } } },
    });
    res.json(all);
  } catch (err) {
    next(err);
  }
});
