import { Router } from 'express';
import Stripe from 'stripe';
import { db } from '../db/index.js';
import { users, readings, transactions, forumPosts, forumComments, forumFlags } from '@soulseer/shared';
import { eq, and, desc, sql } from 'drizzle-orm';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { createError } from '../middleware/errorHandler.js';
import { createReaderSchema, updateReaderAdminSchema, manualBalanceAdjustmentSchema, paginationSchema } from '@soulseer/shared';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2023-10-16',
});

const router = Router();

// GET /api/admin/users - All users
router.get('/users', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    const allUsers = await db
      .select({
        id: users.id,
        email: users.email,
        username: users.username,
        fullName: users.fullName,
        role: users.role,
        accountBalance: users.accountBalance,
        isOnline: users.isOnline,
        stripeAccountId: users.stripeAccountId,
        rating: users.rating,
        ratingCount: users.ratingCount,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(limit)
      .offset(offset);

    const countResult = await db.select({ count: sql<number>`count(*)::int` }).from(users);

    res.json({
      success: true,
      data: {
        users: allUsers.map(u => ({
          ...u,
          formattedBalance: `$${(u.accountBalance / 100).toFixed(2)}`,
        })),
        pagination: {
          page,
          limit,
          total: countResult[0]?.count || 0,
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/admin/readers - Create reader account
router.post('/readers', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const validated = createReaderSchema.parse(req.body);

    // Check if email already exists
    const [existingUser] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, validated.email))
      .limit(1);

    if (existingUser) {
      throw createError('Email already registered', 400);
    }

    // Create Stripe Connect account for reader
    let stripeAccountId: string | null = null;
    try {
      const account = await stripe.accounts.create({
        type: 'express',
        email: validated.email,
        business_type: 'individual',
        metadata: {
          role: 'reader',
        },
      });
      stripeAccountId = account.id;
    } catch (stripeErr) {
      console.error('Failed to create Stripe account:', stripeErr);
      // Continue without Stripe account - can be set up later
    }

    // Create reader in database
    // Note: Auth0 user creation happens separately - admin provides initial password to reader
    const [reader] = await db
      .insert(users)
      .values({
        auth0Id: `pending_${Date.now()}`, // Will be updated when reader first logs in
        email: validated.email,
        username: validated.username || null,
        fullName: validated.fullName,
        role: 'reader',
        bio: validated.bio || null,
        specialties: validated.specialties || [],
        pricingChat: validated.pricingChat,
        pricingVoice: validated.pricingVoice,
        pricingVideo: validated.pricingVideo,
        accountBalance: 0,
        isOnline: false,
        stripeAccountId,
        defaultReplyType: 'free',
        defaultReplyPrice: 0,
      })
      .returning();

    res.status(201).json({
      success: true,
      data: {
        readerId: reader.id,
        email: reader.email,
        fullName: reader.fullName,
        stripeAccountId,
        message: 'Reader created. Provide them with the initial password to log in via Auth0.',
      },
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/admin/readers/:id - Edit reader profile
router.patch('/readers/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const readerId = parseInt(req.params.id);
    const validated = updateReaderAdminSchema.parse(req.body);

    if (isNaN(readerId)) {
      throw createError('Invalid reader ID', 400);
    }

    // Verify reader exists
    const [reader] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(and(
        eq(users.id, readerId),
        eq(users.role, 'reader')
      ))
      .limit(1);

    if (!reader) {
      throw createError('Reader not found', 404);
    }

    const [updated] = await db
      .update(users)
      .set({
        ...validated,
        updatedAt: new Date(),
      })
      .where(eq(users.id, readerId))
      .returning({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        bio: users.bio,
        specialties: users.specialties,
        pricingChat: users.pricingChat,
        pricingVoice: users.pricingVoice,
        pricingVideo: users.pricingVideo,
      });

    res.json({
      success: true,
      data: updated,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/admin/readings - All readings platform-wide
router.get('/readings', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    const allReadings = await db
      .select({
        id: readings.id,
        readerId: readings.readerId,
        clientId: readings.clientId,
        type: readings.type,
        status: readings.status,
        pricePerMinute: readings.pricePerMinute,
        duration: readings.duration,
        totalPrice: readings.totalPrice,
        paymentStatus: readings.paymentStatus,
        rating: readings.rating,
        createdAt: readings.createdAt,
        readerName: users.fullName,
      })
      .from(readings)
      .innerJoin(users, eq(readings.readerId, users.id))
      .orderBy(desc(readings.createdAt))
      .limit(limit)
      .offset(offset);

    const countResult = await db.select({ count: sql<number>`count(*)::int` }).from(readings);

    res.json({
      success: true,
      data: {
        readings: allReadings.map(r => ({
          ...r,
          formattedTotal: `$${(r.totalPrice / 100).toFixed(2)}`,
          formattedRate: `$${(r.pricePerMinute / 100).toFixed(2)}/min`,
          clientDisplayName: `Client #${r.clientId}`,
        })),
        pagination: {
          page,
          limit,
          total: countResult[0]?.count || 0,
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/admin/transactions - Full transaction ledger
router.get('/transactions', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    const allTransactions = await db
      .select({
        id: transactions.id,
        userId: transactions.userId,
        type: transactions.type,
        amount: transactions.amount,
        balanceBefore: transactions.balanceBefore,
        balanceAfter: transactions.balanceAfter,
        readingId: transactions.readingId,
        stripeId: transactions.stripeId,
        note: transactions.note,
        createdAt: transactions.createdAt,
        userEmail: users.email,
      })
      .from(transactions)
      .innerJoin(users, eq(transactions.userId, users.id))
      .orderBy(desc(transactions.createdAt))
      .limit(limit)
      .offset(offset);

    const countResult = await db.select({ count: sql<number>`count(*)::int` }).from(transactions);

    res.json({
      success: true,
      data: {
        transactions: allTransactions.map(t => ({
          ...t,
          formattedAmount: t.amount > 0 ? `+$${(t.amount / 100).toFixed(2)}` : `-$${(Math.abs(t.amount) / 100).toFixed(2)}`,
        })),
        pagination: {
          page,
          limit,
          total: countResult[0]?.count || 0,
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/admin/balance-adjust - Manual balance adjustment
router.post('/balance-adjust', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const validated = manualBalanceAdjustmentSchema.parse(req.body);

    // Get user
    const [user] = await db
      .select({ id: users.id, accountBalance: users.accountBalance, email: users.email })
      .from(users)
      .where(eq(users.id, validated.userId))
      .limit(1);

    if (!user) {
      throw createError('User not found', 404);
    }

    const newBalance = user.accountBalance + validated.amount;
    if (newBalance < 0) {
      throw createError('Cannot reduce balance below zero', 400);
    }

    // Perform adjustment
    await db.transaction(async (trx) => {
      await trx
        .update(users)
        .set({
          accountBalance: newBalance,
          updatedAt: new Date(),
        })
        .where(eq(users.id, validated.userId));

      await trx.insert(transactions).values({
        userId: validated.userId,
        type: 'adjustment',
        amount: validated.amount,
        balanceBefore: user.accountBalance,
        balanceAfter: newBalance,
        note: `Admin adjustment: ${validated.note}`,
        createdAt: new Date(),
      });
    });

    res.json({
      success: true,
      data: {
        userId: user.id,
        email: user.email,
        previousBalance: user.accountBalance,
        adjustment: validated.amount,
        newBalance,
        formattedPrevious: `$${(user.accountBalance / 100).toFixed(2)}`,
        formattedNew: `$${(newBalance / 100).toFixed(2)}`,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/admin/payouts/:readerId - Trigger reader payout
router.post('/payouts/:readerId', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const readerId = parseInt(req.params.readerId);
    const adminId = req.userId!;

    if (isNaN(readerId)) {
      throw createError('Invalid reader ID', 400);
    }

    // Get reader
    const [reader] = await db
      .select({
        id: users.id,
        email: users.email,
        accountBalance: users.accountBalance,
        stripeAccountId: users.stripeAccountId,
        fullName: users.fullName,
      })
      .from(users)
      .where(and(
        eq(users.id, readerId),
        eq(users.role, 'reader')
      ))
      .limit(1);

    if (!reader) {
      throw createError('Reader not found', 404);
    }

    if (!reader.stripeAccountId) {
      throw createError('Reader has no Stripe Connect account', 400);
    }

    const MINIMUM_PAYOUT = 1500; // $15 in cents
    if (reader.accountBalance < MINIMUM_PAYOUT) {
      throw createError(
        `Reader balance ($${(reader.accountBalance / 100).toFixed(2)}) is below minimum payout ($15.00)`,
        400
      );
    }

    // Create Stripe transfer
    const transfer = await stripe.transfers.create({
      amount: reader.accountBalance,
      currency: 'usd',
      destination: reader.stripeAccountId,
      metadata: {
        readerId: readerId.toString(),
        triggeredBy: adminId.toString(),
      },
    });

    // Update reader balance
    await db.transaction(async (trx) => {
      await trx
        .update(users)
        .set({
          accountBalance: 0,
          updatedAt: new Date(),
        })
        .where(eq(users.id, readerId));

      await trx.insert(transactions).values({
        userId: readerId,
        type: 'payout',
        amount: -reader.accountBalance,
        balanceBefore: reader.accountBalance,
        balanceAfter: 0,
        stripeId: transfer.id,
        note: `Payout to Stripe Connect: ${reader.stripeAccountId}`,
        createdAt: new Date(),
      });
    });

    res.json({
      success: true,
      data: {
        readerId: reader.id,
        fullName: reader.fullName,
        amount: reader.accountBalance,
        formattedAmount: `$${(reader.accountBalance / 100).toFixed(2)}`,
        transferId: transfer.id,
        status: transfer.status,
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/admin/forum/flagged - Flagged content queue
router.get('/forum/flagged', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    // Get unresolved flags with content
    const flagged = await db
      .select({
        flagId: forumFlags.id,
        postId: forumFlags.postId,
        commentId: forumFlags.commentId,
        reporterId: forumFlags.reporterId,
        reason: forumFlags.reason,
        createdAt: forumFlags.createdAt,
        reporterName: users.username,
        reporterFullName: users.fullName,
      })
      .from(forumFlags)
      .innerJoin(users, eq(forumFlags.reporterId, users.id))
      .where(and(
        eq(forumFlags.isResolved, false),
        or(
          sql`${forumFlags.postId} IS NOT NULL`,
          sql`${forumFlags.commentId} IS NOT NULL`
        )
      ))
      .orderBy(desc(forumFlags.createdAt))
      .limit(limit)
      .offset(offset);

    // Get associated content for each flag
    const flaggedContent = await Promise.all(
      flagged.map(async (flag) => {
        let content: { title?: string; content: string; authorId: number } | null = null;
        let contentType: 'post' | 'comment' = 'post';

        if (flag.postId) {
          const [post] = await db
            .select({ title: forumPosts.title, content: forumPosts.content, userId: forumPosts.userId })
            .from(forumPosts)
            .where(eq(forumPosts.id, flag.postId))
            .limit(1);
          if (post) {
            content = { title: post.title, content: post.content, authorId: post.userId };
            contentType = 'post';
          }
        } else if (flag.commentId) {
          const [comment] = await db
            .select({ content: forumComments.content, userId: forumComments.userId })
            .from(forumComments)
            .where(eq(forumComments.id, flag.commentId))
            .limit(1);
          if (comment) {
            content = { content: comment.content, authorId: comment.userId };
            contentType = 'comment';
          }
        }

        return {
          ...flag,
          contentType,
          content,
          reporterDisplayName: flag.reporterFullName || flag.reporterName || 'Anonymous',
        };
      })
    );

    res.json({
      success: true,
      data: { flagged: flaggedContent },
    });
  } catch (error) {
    next(error);
  }
});

export { router as adminRouter };
