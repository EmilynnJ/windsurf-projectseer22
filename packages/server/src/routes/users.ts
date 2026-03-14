import { Router } from 'express';
import { db } from '../db/index.js';
import { users, transactions } from '@soulseer/shared';
import { eq, and, desc } from 'drizzle-orm';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { createError } from '../middleware/errorHandler.js';
import { updateUserSchema, manualBalanceAdjustmentSchema } from '@soulseer/shared';
import { z } from 'zod';

const router = Router();

// PATCH /api/users/profile - Update current user's profile
router.patch('/profile', requireAuth, async (req, res, next) => {
  try {
    const validated = updateUserSchema.parse(req.body);

    const [updated] = await db
      .update(users)
      .set({
        ...validated,
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.userId!))
      .returning({
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        bio: users.bio,
        specialties: users.specialties,
        updatedAt: users.updatedAt,
      });

    res.json({
      success: true,
      data: updated,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/users/balance - Get current user's balance
router.get('/balance', requireAuth, async (req, res, next) => {
  try {
    const [user] = await db
      .select({
        accountBalance: users.accountBalance,
      })
      .from(users)
      .where(eq(users.id, req.userId!))
      .limit(1);

    if (!user) {
      throw createError('User not found', 404);
    }

    res.json({
      success: true,
      data: {
        balance: user.accountBalance,
        formatted: `$${(user.accountBalance / 100).toFixed(2)}`,
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/users/transactions - Get user's transaction history
router.get('/transactions', requireAuth, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    const userTransactions = await db
      .select({
        id: transactions.id,
        type: transactions.type,
        amount: transactions.amount,
        balanceBefore: transactions.balanceBefore,
        balanceAfter: transactions.balanceAfter,
        readingId: transactions.readingId,
        note: transactions.note,
        createdAt: transactions.createdAt,
      })
      .from(transactions)
      .where(eq(transactions.userId, req.userId!))
      .orderBy(desc(transactions.createdAt))
      .limit(limit)
      .offset(offset);

    // Get total count for pagination
    const countResult = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(transactions)
      .where(eq(transactions.userId, req.userId!));

    const total = countResult[0]?.count || 0;

    res.json({
      success: true,
      data: {
        transactions: userTransactions.map(t => ({
          ...t,
          formattedAmount: t.amount > 0 ? `+$${(t.amount / 100).toFixed(2)}` : `-$${(Math.abs(t.amount) / 100).toFixed(2)}`,
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// Admin routes
// GET /api/users - Get all users (admin only)
router.get('/', requireAuth, requireAdmin, async (req, res, next) => {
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
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt))
      .limit(limit)
      .offset(offset);

    res.json({
      success: true,
      data: {
        users: allUsers,
        pagination: { page, limit },
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/users/balance-adjust - Manual balance adjustment (admin only)
router.post('/balance-adjust', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const validated = manualBalanceAdjustmentSchema.parse(req.body);

    // Get user and their current balance
    const [user] = await db
      .select({
        id: users.id,
        accountBalance: users.accountBalance,
        email: users.email,
      })
      .from(users)
      .where(eq(users.id, validated.userId))
      .limit(1);

    if (!user) {
      throw createError('User not found', 404);
    }

    // Calculate new balance
    const newBalance = user.accountBalance + validated.amount;

    if (newBalance < 0) {
      throw createError('Cannot reduce balance below zero', 400);
    }

    // Perform adjustment in transaction
    await db.transaction(async (trx) => {
      // Update user balance
      await trx
        .update(users)
        .set({
          accountBalance: newBalance,
          updatedAt: new Date(),
        })
        .where(eq(users.id, validated.userId));

      // Log transaction
      await trx.insert(transactions).values({
        userId: validated.userId,
        type: 'adjustment',
        amount: validated.amount,
        balanceBefore: user.accountBalance,
        balanceAfter: newBalance,
        note: validated.note,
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

import { sql } from 'drizzle-orm';

export { router as usersRouter };
