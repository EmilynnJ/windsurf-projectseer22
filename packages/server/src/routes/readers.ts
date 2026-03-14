import { Router } from 'express';
import { db } from '../db/index.js';
import { users, readings } from '@soulseer/shared';
import { eq, and, desc, sql } from 'drizzle-orm';
import { requireAuth, requireReader, requireAdmin } from '../middleware/auth.js';
import { createError } from '../middleware/errorHandler.js';
import { updateReaderPricingSchema, updateReaderStatusSchema, updateReaderDefaultsSchema, paginationSchema } from '@soulseer/shared';
import { z } from 'zod';

const router = Router();

// GET /api/readers - Get all reader profiles (public)
router.get('/', async (req, res, next) => {
  try {
    const filters = z.object({
      online: z.boolean().optional(),
      specialty: z.string().optional(),
      type: z.enum(['chat', 'voice', 'video']).optional(),
    }).parse(req.query);

    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    // Build query conditions
    let conditions = eq(users.role, 'reader');

    if (filters.online !== undefined) {
      conditions = and(conditions, eq(users.isOnline, filters.online)) as ReturnType<typeof and>;
    }

    if (filters.specialty) {
      conditions = and(
        conditions,
        sql`${users.specialties} @> ARRAY[${filters.specialty}]`
      ) as ReturnType<typeof and>;
    }

    // Filter by reading type (must have pricing > 0 for that type)
    if (filters.type === 'chat') {
      conditions = and(conditions, sql`${users.pricingChat} > 0`) as ReturnType<typeof and>;
    } else if (filters.type === 'voice') {
      conditions = and(conditions, sql`${users.pricingVoice} > 0`) as ReturnType<typeof and>;
    } else if (filters.type === 'video') {
      conditions = and(conditions, sql`${users.pricingVideo} > 0`) as ReturnType<typeof and>;
    }

    // Get readers with review count
    const readersList = await db
      .select({
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        bio: users.bio,
        specialties: users.specialties,
        profileImage: users.profileImage,
        pricingChat: users.pricingChat,
        pricingVoice: users.pricingVoice,
        pricingVideo: users.pricingVideo,
        isOnline: users.isOnline,
        rating: users.rating,
        ratingCount: users.ratingCount,
      })
      .from(users)
      .where(conditions)
      .orderBy(desc(users.isOnline), desc(users.rating))
      .limit(limit)
      .offset(offset);

    res.json({
      success: true,
      data: {
        readers: readersList.map(r => ({
          ...r,
          formattedPricing: {
            chat: r.pricingChat > 0 ? `$${(r.pricingChat / 100).toFixed(2)}/min` : null,
            voice: r.pricingVoice > 0 ? `$${(r.pricingVoice / 100).toFixed(2)}/min` : null,
            video: r.pricingVideo > 0 ? `$${(r.pricingVideo / 100).toFixed(2)}/min` : null,
          },
        })),
        pagination: { page, limit },
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/readers/online - Get online readers only (public)
router.get('/online', async (req, res, next) => {
  try {
    const onlineReaders = await db
      .select({
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        bio: users.bio,
        specialties: users.specialties,
        profileImage: users.profileImage,
        pricingChat: users.pricingChat,
        pricingVoice: users.pricingVoice,
        pricingVideo: users.pricingVideo,
        rating: users.rating,
        ratingCount: users.ratingCount,
      })
      .from(users)
      .where(and(
        eq(users.role, 'reader'),
        eq(users.isOnline, true)
      ))
      .orderBy(desc(users.rating));

    res.json({
      success: true,
      data: {
        readers: onlineReaders.map(r => ({
          ...r,
          formattedPricing: {
            chat: r.pricingChat > 0 ? `$${(r.pricingChat / 100).toFixed(2)}/min` : null,
            voice: r.pricingVoice > 0 ? `$${(r.pricingVoice / 100).toFixed(2)}/min` : null,
            video: r.pricingVideo > 0 ? `$${(r.pricingVideo / 100).toFixed(2)}/min` : null,
          },
        })),
        count: onlineReaders.length,
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/readers/:id - Get single reader profile (public)
router.get('/:id', async (req, res, next) => {
  try {
    const readerId = parseInt(req.params.id);
    if (isNaN(readerId)) {
      throw createError('Invalid reader ID', 400);
    }

    // Get reader
    const [reader] = await db
      .select({
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        bio: users.bio,
        specialties: users.specialties,
        profileImage: users.profileImage,
        pricingChat: users.pricingChat,
        pricingVoice: users.pricingVoice,
        pricingVideo: users.pricingVideo,
        isOnline: users.isOnline,
        rating: users.rating,
        ratingCount: users.ratingCount,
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

    // Get recent reviews (last 10)
    const reviews = await db
      .select({
        rating: readings.rating,
        review: readings.review,
        ratedAt: readings.ratedAt,
      })
      .from(readings)
      .where(and(
        eq(readings.readerId, readerId),
        sql`${readings.rating} IS NOT NULL`,
        sql`${readings.review} IS NOT NULL`
      ))
      .orderBy(desc(readings.ratedAt))
      .limit(10);

    res.json({
      success: true,
      data: {
        reader: {
          ...reader,
          formattedPricing: {
            chat: reader.pricingChat > 0 ? `$${(reader.pricingChat / 100).toFixed(2)}/min` : null,
            voice: reader.pricingVoice > 0 ? `$${(reader.pricingVoice / 100).toFixed(2)}/min` : null,
            video: reader.pricingVideo > 0 ? `$${(reader.pricingVideo / 100).toFixed(2)}/min` : null,
          },
        },
        reviews: reviews.map(r => ({
          ...r,
          reviewerName: 'Anonymous', // Never show client identifying info
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/readers/status - Toggle online/offline status (reader only)
router.patch('/status', requireAuth, requireReader, async (req, res, next) => {
  try {
    const validated = updateReaderStatusSchema.parse(req.body);

    const [updated] = await db
      .update(users)
      .set({
        isOnline: validated.isOnline,
        lastOnlineAt: validated.isOnline ? new Date() : undefined,
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.userId!))
      .returning({
        id: users.id,
        isOnline: users.isOnline,
        lastOnlineAt: users.lastOnlineAt,
      });

    res.json({
      success: true,
      data: updated,
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/readers/pricing - Update per-type rates (reader only)
router.patch('/pricing', requireAuth, requireReader, async (req, res, next) => {
  try {
    const validated = updateReaderPricingSchema.parse(req.body);

    const [updated] = await db
      .update(users)
      .set({
        pricingChat: validated.pricingChat,
        pricingVoice: validated.pricingVoice,
        pricingVideo: validated.pricingVideo,
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.userId!))
      .returning({
        id: users.id,
        pricingChat: users.pricingChat,
        pricingVoice: users.pricingVoice,
        pricingVideo: users.pricingVideo,
      });

    res.json({
      success: true,
      data: {
        ...updated,
        formatted: {
          chat: updated.pricingChat > 0 ? `$${(updated.pricingChat / 100).toFixed(2)}/min` : 'Not offered',
          voice: updated.pricingVoice > 0 ? `$${(updated.pricingVoice / 100).toFixed(2)}/min` : 'Not offered',
          video: updated.pricingVideo > 0 ? `$${(updated.pricingVideo / 100).toFixed(2)}/min` : 'Not offered',
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/readers/defaults - Update default reply settings (reader only)
router.patch('/defaults', requireAuth, requireReader, async (req, res, next) => {
  try {
    const validated = updateReaderDefaultsSchema.parse(req.body);

    const [updated] = await db
      .update(users)
      .set({
        defaultReplyType: validated.defaultReplyType,
        defaultReplyPrice: validated.defaultReplyPrice,
        updatedAt: new Date(),
      })
      .where(eq(users.id, req.userId!))
      .returning({
        id: users.id,
        defaultReplyType: users.defaultReplyType,
        defaultReplyPrice: users.defaultReplyPrice,
      });

    res.json({
      success: true,
      data: {
        ...updated,
        formattedDefaultPrice: updated.defaultReplyPrice ? `$${(updated.defaultReplyPrice / 100).toFixed(2)}` : null,
      },
    });
  } catch (error) {
    next(error);
  }
});

export { router as readersRouter };
