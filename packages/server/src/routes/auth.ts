import { Router } from 'express';
import { z } from 'zod';
import { db } from '../db/index.js';
import { users } from '@soulseer/shared';
import { eq } from 'drizzle-orm';
import { requireAuth } from '../middleware/auth.js';
import { createError } from '../middleware/errorHandler.js';
import { createUserSchema } from '@soulseer/shared';

const router = Router();

// POST /api/auth/sync - Sync Auth0 user to internal DB on first login
router.post('/sync', async (req, res, next) => {
  try {
    const validated = createUserSchema.parse(req.body);

    // Check if user already exists
    const [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.auth0Id, validated.auth0Id))
      .limit(1);

    if (existingUser) {
      // Update last login info if needed
      res.json({
        success: true,
        data: {
          userId: existingUser.id,
          role: existingUser.role,
          isNewUser: false,
        },
      });
      return;
    }

    // Create new user
    const [newUser] = await db
      .insert(users)
      .values({
        auth0Id: validated.auth0Id,
        email: validated.email,
        username: validated.username || null,
        fullName: validated.fullName || null,
        role: validated.role || 'client',
        accountBalance: 0,
        isOnline: false,
        pricingChat: 0,
        pricingVoice: 0,
        pricingVideo: 0,
        defaultReplyType: 'free',
        defaultReplyPrice: 0,
      })
      .returning();

    res.status(201).json({
      success: true,
      data: {
        userId: newUser.id,
        role: newUser.role,
        isNewUser: true,
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/auth/me - Return current user profile
router.get('/me', requireAuth, async (req, res, next) => {
  try {
    const [user] = await db
      .select({
        id: users.id,
        email: users.email,
        username: users.username,
        fullName: users.fullName,
        role: users.role,
        bio: users.bio,
        specialties: users.specialties,
        profileImage: users.profileImage,
        pricingChat: users.pricingChat,
        pricingVoice: users.pricingVoice,
        pricingVideo: users.pricingVideo,
        accountBalance: users.accountBalance,
        isOnline: users.isOnline,
        defaultReplyType: users.defaultReplyType,
        defaultReplyPrice: users.defaultReplyPrice,
        rating: users.rating,
        ratingCount: users.ratingCount,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(eq(users.id, req.userId!))
      .limit(1);

    if (!user) {
      throw createError('User not found', 404);
    }

    res.json({
      success: true,
      data: user,
    });
  } catch (error) {
    next(error);
  }
});

export { router as authRouter };
