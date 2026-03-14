import { Router } from 'express';
import Stripe from 'stripe';
import { db } from '../db/index.js';
import { users, transactions } from '@soulseer/shared';
import { eq } from 'drizzle-orm';
import { requireAuth } from '../middleware/auth.js';
import { createError } from '../middleware/errorHandler.js';
import { createPaymentIntentSchema } from '@soulseer/shared';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2023-10-16',
});

const router = Router();

// POST /api/payments/create-intent - Create Stripe PaymentIntent for top-up
router.post('/create-intent', requireAuth, async (req, res, next) => {
  try {
    const validated = createPaymentIntentSchema.parse(req.body);
    const userId = req.userId!;

    // Get user
    const [user] = await db
      .select({ email: users.email, stripeCustomerId: users.stripeCustomerId })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!user) {
      throw createError('User not found', 404);
    }

    // Create or use existing Stripe customer
    let customerId = user.stripeCustomerId;
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: user.email,
        metadata: { userId: userId.toString() },
      });
      customerId = customer.id;

      // Save customer ID
      await db
        .update(users)
        .set({ stripeCustomerId: customerId })
        .where(eq(users.id, userId));
    }

    // Create PaymentIntent
    const paymentIntent = await stripe.paymentIntents.create({
      amount: validated.amount, // in cents
      currency: 'usd',
      customer: customerId,
      automatic_payment_methods: { enabled: true },
      metadata: {
        userId: userId.toString(),
        type: 'balance_topup',
      },
    });

    res.json({
      success: true,
      data: {
        clientSecret: paymentIntent.client_secret,
        amount: validated.amount,
        formattedAmount: `$${(validated.amount / 100).toFixed(2)}`,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/webhooks/stripe - Handle Stripe webhooks
router.post('/stripe', async (req, res, next) => {
  try {
    const sig = req.headers['stripe-signature'] as string;
    const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET!;

    let event: Stripe.Event;

    try {
      event = stripe.webhooks.constructEvent(req.body, sig, endpointSecret);
    } catch (err) {
      const error = err as Error;
      console.warn('Stripe webhook signature verification failed:', error.message);
      res.status(400).send(`Webhook Error: ${error.message}`);
      return;
    }

    // Handle the event
    switch (event.type) {
      case 'payment_intent.succeeded': {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        
        // Only process balance top-ups
        if (paymentIntent.metadata.type !== 'balance_topup') {
          break;
        }

        const userId = parseInt(paymentIntent.metadata.userId);
        const amount = paymentIntent.amount; // in cents

        if (!userId || isNaN(userId)) {
          console.error('Invalid userId in payment metadata');
          break;
        }

        // Get current balance
        const [user] = await db
          .select({ accountBalance: users.accountBalance })
          .from(users)
          .where(eq(users.id, userId))
          .limit(1);

        if (!user) {
          console.error('User not found for payment:', userId);
          break;
        }

        const newBalance = user.accountBalance + amount;

        // Credit balance in transaction
        await db.transaction(async (trx) => {
          // Update user balance
          await trx
            .update(users)
            .set({
              accountBalance: newBalance,
              updatedAt: new Date(),
            })
            .where(eq(users.id, userId));

          // Log transaction
          await trx.insert(transactions).values({
            userId,
            type: 'top_up',
            amount,
            balanceBefore: user.accountBalance,
            balanceAfter: newBalance,
            stripeId: paymentIntent.id,
            note: `Balance top-up via Stripe`,
            createdAt: new Date(),
          });
        });

        console.log(`Credited $${(amount / 100).toFixed(2)} to user ${userId}`);
        break;
      }

      case 'payment_intent.payment_failed': {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        console.warn('Payment failed:', paymentIntent.id);
        break;
      }

      // Add more webhook handlers as needed
      default:
        console.log(`Unhandled Stripe event type: ${event.type}`);
    }

    res.json({ received: true });
  } catch (error) {
    next(error);
  }
});

export { router as paymentsRouter };
