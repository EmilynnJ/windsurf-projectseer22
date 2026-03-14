import { Router } from 'express';
import { db } from '../db/index.js';
import { users, readings, transactions } from '@soulseer/shared';
import { eq, and, desc, sql } from 'drizzle-orm';
import { requireAuth, requireReader, requireClient } from '../middleware/auth.js';
import { createError } from '../middleware/errorHandler.js';
import { createReadingSchema, rateReadingSchema, chatMessageSchema } from '@soulseer/shared';
import { generateAgoraTokens } from '../services/agora.js';
import { startBilling, endBilling, handleReconnect, handleDisconnection } from '../services/billing.js';
import { notifyReadingUpdate } from '../websocket/handlers.js';
import type { ChatMessage } from '@soulseer/shared';

const router = Router();

// POST /api/readings/on-demand - Client creates a reading request
router.post('/on-demand', requireAuth, requireClient, async (req, res, next) => {
  try {
    const validated = createReadingSchema.parse(req.body);
    const clientId = req.userId!;

    // Verify reader exists and is online
    const [reader] = await db
      .select({
        id: users.id,
        isOnline: users.isOnline,
        pricingChat: users.pricingChat,
        pricingVoice: users.pricingVoice,
        pricingVideo: users.pricingVideo,
        fullName: users.fullName,
      })
      .from(users)
      .where(and(
        eq(users.id, validated.readerId),
        eq(users.role, 'reader')
      ))
      .limit(1);

    if (!reader) {
      throw createError('Reader not found', 404);
    }

    if (!reader.isOnline) {
      throw createError('Reader is currently offline. Please try another reader.', 400, 'READER_OFFLINE');
    }

    // Get price for the requested reading type
    let pricePerMinute = 0;
    switch (validated.type) {
      case 'chat':
        pricePerMinute = reader.pricingChat;
        break;
      case 'voice':
        pricePerMinute = reader.pricingVoice;
        break;
      case 'video':
        pricePerMinute = reader.pricingVideo;
        break;
    }

    if (pricePerMinute <= 0) {
      throw createError(`Reader does not offer ${validated.type} readings`, 400, 'TYPE_NOT_AVAILABLE');
    }

    // Check client has minimum balance (5 minutes worth)
    const [client] = await db
      .select({ accountBalance: users.accountBalance })
      .from(users)
      .where(eq(users.id, clientId))
      .limit(1);

    const minimumRequired = pricePerMinute * 5;
    if (client.accountBalance < minimumRequired) {
      throw createError(
        `Insufficient balance. You need at least $${(minimumRequired / 100).toFixed(2)} to start this reading.`,
        400,
        'INSUFFICIENT_BALANCE'
      );
    }

    // Generate unique channel name
    const timestamp = Date.now();
    const channelName = `reading_${clientId}_${validated.readerId}_${timestamp}`;

    // Create reading record
    const [reading] = await db
      .insert(readings)
      .values({
        readerId: validated.readerId,
        clientId,
        type: validated.type,
        status: 'pending',
        pricePerMinute,
        channelName,
        chatTranscript: [],
      })
      .returning();

    // Notify reader via WebSocket
    notifyReadingUpdate(reading.readerId, {
      type: 'new_reading_request',
      reading: {
        id: reading.id,
        clientId: reading.clientId,
        type: reading.type,
        pricePerMinute: reading.pricePerMinute,
        channelName: reading.channelName,
        createdAt: reading.createdAt,
      },
    });

    res.status(201).json({
      success: true,
      data: {
        readingId: reading.id,
        status: reading.status,
        channelName: reading.channelName,
        pricePerMinute: reading.pricePerMinute,
        formattedPrice: `$${(reading.pricePerMinute / 100).toFixed(2)}/min`,
        readerName: reader.fullName,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/accept - Reader accepts the request
router.post('/:id/accept', requireAuth, requireReader, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const readerId = req.userId!;

    // Get reading
    const [reading] = await db
      .select()
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading) {
      throw createError('Reading not found', 404);
    }

    if (reading.readerId !== readerId) {
      throw createError('You are not the assigned reader for this request', 403);
    }

    if (reading.status !== 'pending') {
      throw createError(`Cannot accept reading with status: ${reading.status}`, 400);
    }

    // Update status
    const [updated] = await db
      .update(readings)
      .set({
        status: 'accepted',
        updatedAt: new Date(),
      })
      .where(eq(readings.id, readingId))
      .returning();

    // Notify both parties
    notifyReadingUpdate(reading.clientId, {
      type: 'reading_accepted',
      readingId: reading.id,
      channelName: reading.channelName,
    });

    notifyReadingUpdate(reading.readerId, {
      type: 'reading_accepted',
      readingId: reading.id,
      channelName: reading.channelName,
    });

    res.json({
      success: true,
      data: {
        readingId: updated.id,
        status: updated.status,
        channelName: updated.channelName,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/reject - Reader declines
router.post('/:id/reject', requireAuth, requireReader, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const readerId = req.userId!;

    const [reading] = await db
      .select()
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading || reading.readerId !== readerId) {
      throw createError('Reading not found', 404);
    }

    if (reading.status !== 'pending') {
      throw createError(`Cannot reject reading with status: ${reading.status}`, 400);
    }

    const [updated] = await db
      .update(readings)
      .set({
        status: 'cancelled',
        updatedAt: new Date(),
      })
      .where(eq(readings.id, readingId))
      .returning();

    notifyReadingUpdate(reading.clientId, {
      type: 'reading_rejected',
      readingId: reading.id,
    });

    res.json({
      success: true,
      data: {
        readingId: updated.id,
        status: updated.status,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/agora-token - Get Agora tokens
router.post('/:id/agora-token', requireAuth, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const userId = req.userId!;

    const [reading] = await db
      .select()
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading) {
      throw createError('Reading not found', 404);
    }

    // Verify user is a participant
    if (reading.clientId !== userId && reading.readerId !== userId) {
      throw createError('You are not a participant in this reading', 403);
    }

    // Only allow tokens for accepted or in_progress readings
    if (!['accepted', 'in_progress'].includes(reading.status)) {
      throw createError(`Cannot join reading with status: ${reading.status}`, 400);
    }

    // Generate tokens using userId as UID
    const tokens = generateAgoraTokens(reading.channelName, userId);

    res.json({
      success: true,
      data: {
        ...tokens,
        uid: userId,
        channelName: reading.channelName,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/start - Mark session started, begin billing
router.post('/:id/start', requireAuth, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const userId = req.userId!;

    const [reading] = await db
      .select()
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading) {
      throw createError('Reading not found', 404);
    }

    if (reading.clientId !== userId && reading.readerId !== userId) {
      throw createError('Not a participant', 403);
    }

    // Idempotent: if already in_progress, just return success
    if (reading.status === 'in_progress') {
      res.json({
        success: true,
        data: {
          readingId: reading.id,
          status: reading.status,
          startedAt: reading.startedAt,
        },
      });
      return;
    }

    if (reading.status !== 'accepted') {
      throw createError(`Cannot start reading with status: ${reading.status}`, 400);
    }

    // Start the reading
    const now = new Date();
    const [updated] = await db
      .update(readings)
      .set({
        status: 'in_progress',
        startedAt: now,
        updatedAt: now,
      })
      .where(eq(readings.id, readingId))
      .returning();

    // Start billing timer
    startBilling(readingId, reading.clientId, reading.readerId, reading.pricePerMinute);

    // Notify both parties
    notifyReadingUpdate(reading.clientId, {
      type: 'session_billing_started',
      readingId: reading.id,
      startedAt: now,
    });

    notifyReadingUpdate(reading.readerId, {
      type: 'session_billing_started',
      readingId: reading.id,
      startedAt: now,
    });

    res.json({
      success: true,
      data: {
        readingId: updated.id,
        status: updated.status,
        startedAt: updated.startedAt,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/end - End session
router.post('/:id/end', requireAuth, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const userId = req.userId!;

    const [reading] = await db
      .select()
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading) {
      throw createError('Reading not found', 404);
    }

    if (reading.clientId !== userId && reading.readerId !== userId) {
      throw createError('Not a participant', 403);
    }

    // Idempotent: if already completed, return existing data
    if (reading.status === 'completed') {
      res.json({
        success: true,
        data: {
          readingId: reading.id,
          status: reading.status,
          duration: reading.duration,
          totalPrice: reading.totalPrice,
          formattedTotal: `$${(reading.totalPrice / 100).toFixed(2)}`,
        },
      });
      return;
    }

    if (reading.status !== 'in_progress') {
      throw createError(`Cannot end reading with status: ${reading.status}`, 400);
    }

    // End billing and finalize
    const result = await endBilling(readingId);

    // Notify both parties
    notifyReadingUpdate(reading.clientId, {
      type: 'session_ended',
      readingId: reading.id,
      reason: 'normal_end',
      duration: result.duration,
      totalCharged: result.totalPrice,
    });

    notifyReadingUpdate(reading.readerId, {
      type: 'session_ended',
      readingId: reading.id,
      reason: 'normal_end',
      duration: result.duration,
      totalEarned: result.readerEarnings,
    });

    res.json({
      success: true,
      data: {
        readingId: reading.id,
        status: 'completed',
        duration: result.duration,
        totalPrice: result.totalPrice,
        formattedTotal: `$${(result.totalPrice / 100).toFixed(2)}`,
        readerEarnings: result.readerEarnings,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/reconnect - Reconnect after disconnection
router.post('/:id/reconnect', requireAuth, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const userId = req.userId!;

    const result = await handleReconnect(readingId, userId);

    if (result.success) {
      // Notify both parties
      const [reading] = await db
        .select({ clientId: readings.clientId, readerId: readings.readerId })
        .from(readings)
        .where(eq(readings.id, readingId))
        .limit(1);

      notifyReadingUpdate(reading.clientId, {
        type: 'session_resumed',
        readingId,
      });

      notifyReadingUpdate(reading.readerId, {
        type: 'session_resumed',
        readingId,
      });
    }

    res.json({
      success: result.success,
      data: result,
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/participant-status - Report disconnection
router.post('/:id/participant-status', requireAuth, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const userId = req.userId!;
    const { event, reason } = req.body;

    if (event === 'disconnected') {
      await handleDisconnection(readingId, userId, reason);
    }

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/message - Store chat message
router.post('/:id/message', requireAuth, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const userId = req.userId!;
    const validated = chatMessageSchema.parse(req.body);

    const [reading] = await db
      .select({
        id: readings.id,
        clientId: readings.clientId,
        readerId: readings.readerId,
        status: readings.status,
        chatTranscript: readings.chatTranscript,
      })
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading) {
      throw createError('Reading not found', 404);
    }

    if (reading.clientId !== userId && reading.readerId !== userId) {
      throw createError('Not a participant', 403);
    }

    if (reading.status !== 'in_progress') {
      throw createError('Can only message during active session', 400);
    }

    // Get sender name
    const [sender] = await db
      .select({ fullName: users.fullName, username: users.username })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    const senderName = sender.fullName || sender.username || 'User';

    // Add message to transcript
    const newMessage: ChatMessage = {
      senderId: userId,
      senderName,
      content: validated.content,
      timestamp: new Date().toISOString(),
    };

    const currentTranscript = reading.chatTranscript || [];
    const updatedTranscript = [...currentTranscript, newMessage];

    await db
      .update(readings)
      .set({
        chatTranscript: updatedTranscript,
        updatedAt: new Date(),
      })
      .where(eq(readings.id, readingId));

    res.json({
      success: true,
      data: newMessage,
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/readings/:id/rate - Submit rating and review
router.post('/:id/rate', requireAuth, requireClient, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const clientId = req.userId!;
    const validated = rateReadingSchema.parse(req.body);

    const [reading] = await db
      .select({
        id: readings.id,
        clientId: readings.clientId,
        readerId: readings.readerId,
        status: readings.status,
        rating: readings.rating,
      })
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading) {
      throw createError('Reading not found', 404);
    }

    if (reading.clientId !== clientId) {
      throw createError('Only the client can rate this reading', 403);
    }

    if (reading.status !== 'completed') {
      throw createError('Can only rate completed readings', 400);
    }

    if (reading.rating) {
      throw createError('Reading has already been rated', 400);
    }

    // Update reading with rating
    await db
      .update(readings)
      .set({
        rating: validated.rating,
        review: validated.review || null,
        ratedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(readings.id, readingId));

    // Recalculate reader's average rating
    const ratingsResult = await db
      .select({
        avgRating: sql<number>`avg(${readings.rating})`,
        count: sql<number>`count(${readings.rating})`,
      })
      .from(readings)
      .where(and(
        eq(readings.readerId, reading.readerId),
        sql`${readings.rating} IS NOT NULL`
      ));

    const avgRating = Math.round(ratingsResult[0]?.avgRating || 0);
    const ratingCount = ratingsResult[0]?.count || 0;

    await db
      .update(users)
      .set({
        rating: avgRating,
        ratingCount,
        updatedAt: new Date(),
      })
      .where(eq(users.id, reading.readerId));

    res.json({
      success: true,
      data: {
        readingId,
        rating: validated.rating,
        review: validated.review,
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/readings/client - Client's reading history
router.get('/client/history', requireAuth, requireClient, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    const clientReadings = await db
      .select({
        id: readings.id,
        readerId: readings.readerId,
        type: readings.type,
        status: readings.status,
        pricePerMinute: readings.pricePerMinute,
        duration: readings.duration,
        totalPrice: readings.totalPrice,
        rating: readings.rating,
        review: readings.review,
        createdAt: readings.createdAt,
        readerName: users.fullName,
        readerImage: users.profileImage,
      })
      .from(readings)
      .innerJoin(users, eq(readings.readerId, users.id))
      .where(eq(readings.clientId, req.userId!))
      .orderBy(desc(readings.createdAt))
      .limit(limit)
      .offset(offset);

    res.json({
      success: true,
      data: {
        readings: clientReadings.map(r => ({
          ...r,
          formattedTotal: `$${(r.totalPrice / 100).toFixed(2)}`,
          formattedRate: `$${(r.pricePerMinute / 100).toFixed(2)}/min`,
        })),
        pagination: { page, limit },
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/readings/reader - Reader's session history
router.get('/reader/history', requireAuth, requireReader, async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string) || 20));
    const offset = (page - 1) * limit;

    const readerReadings = await db
      .select({
        id: readings.id,
        clientId: readings.clientId,
        type: readings.type,
        status: readings.status,
        pricePerMinute: readings.pricePerMinute,
        duration: readings.duration,
        totalPrice: readings.totalPrice,
        rating: readings.rating,
        review: readings.review,
        createdAt: readings.createdAt,
      })
      .from(readings)
      .where(eq(readings.readerId, req.userId!))
      .orderBy(desc(readings.createdAt))
      .limit(limit)
      .offset(offset);

    // Calculate earnings (70% of total)
    const sessions = readerReadings.map(r => ({
      ...r,
      earnings: Math.floor(r.totalPrice * 0.70),
      formattedTotal: `$${(r.totalPrice / 100).toFixed(2)}`,
      formattedEarnings: `$${(Math.floor(r.totalPrice * 0.70) / 100).toFixed(2)}`,
      clientDisplayName: `Client #${r.clientId}`,
    }));

    res.json({
      success: true,
      data: {
        sessions,
        pagination: { page, limit },
      },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/readings/:id - Single reading details
router.get('/:id', requireAuth, async (req, res, next) => {
  try {
    const readingId = parseInt(req.params.id);
    const userId = req.userId!;

    const [reading] = await db
      .select({
        id: readings.id,
        readerId: readings.readerId,
        clientId: readings.clientId,
        type: readings.type,
        status: readings.status,
        pricePerMinute: readings.pricePerMinute,
        channelName: readings.channelName,
        startedAt: readings.startedAt,
        completedAt: readings.completedAt,
        duration: readings.duration,
        totalPrice: readings.totalPrice,
        paymentStatus: readings.paymentStatus,
        chatTranscript: readings.chatTranscript,
        rating: readings.rating,
        review: readings.review,
        createdAt: readings.createdAt,
        readerName: users.fullName,
        readerImage: users.profileImage,
      })
      .from(readings)
      .innerJoin(users, eq(readings.readerId, users.id))
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading) {
      throw createError('Reading not found', 404);
    }

    // Verify user is participant
    if (reading.clientId !== userId && reading.readerId !== userId) {
      throw createError('Not authorized to view this reading', 403);
    }

    res.json({
      success: true,
      data: {
        ...reading,
        formattedTotal: `$${(reading.totalPrice / 100).toFixed(2)}`,
        formattedRate: `$${(reading.pricePerMinute / 100).toFixed(2)}/min`,
        isClient: reading.clientId === userId,
      },
    });
  } catch (error) {
    next(error);
  }
});

export { router as readingsRouter };
