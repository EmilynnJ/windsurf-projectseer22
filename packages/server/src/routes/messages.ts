import { Router } from 'express';
import { db } from '../db/index.js';
import { users, messages, transactions } from '@soulseer/shared';
import { eq, and, or, desc, sql } from 'drizzle-orm';
import { requireAuth, requireReader, requireClient } from '../middleware/auth.js';
import { createError } from '../middleware/errorHandler.js';
import { sendMessageSchema, replyMessageSchema } from '@soulseer/shared';

const router = Router();

// GET /api/messages/conversations - List all conversations for current user
router.get('/conversations', requireAuth, async (req, res, next) => {
  try {
    const userId = req.userId!;

    // Get all messages where user is sender or receiver
    const userMessages = await db
      .select({
        id: messages.id,
        senderId: messages.senderId,
        receiverId: messages.receiverId,
        content: messages.content,
        isPaid: messages.isPaid,
        price: messages.price,
        isUnlocked: messages.isUnlocked,
        isRead: messages.isRead,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(or(
        eq(messages.senderId, userId),
        eq(messages.receiverId, userId)
      ))
      .orderBy(desc(messages.createdAt));

    // Group by conversation partner
    const conversationsMap = new Map<number, {
      userId: number;
      lastMessageAt: Date;
      lastMessageContent: string;
      unreadCount: number;
    }>();

    for (const msg of userMessages) {
      const partnerId = msg.senderId === userId ? msg.receiverId : msg.senderId;
      const existing = conversationsMap.get(partnerId);

      if (!existing || msg.createdAt > existing.lastMessageAt) {
        // Get content (respect paid message gate)
        let content = msg.content;
        if (msg.isPaid && !msg.isUnlocked && msg.receiverId === userId) {
          content = `[Paid message — $${(msg.price! / 100).toFixed(2)} to unlock]`;
        }

        conversationsMap.set(partnerId, {
          userId: partnerId,
          lastMessageAt: msg.createdAt,
          lastMessageContent: content.substring(0, 100),
          unreadCount: (existing?.unreadCount || 0) + (!msg.isRead && msg.receiverId === userId ? 1 : 0),
        });
      } else if (!msg.isRead && msg.receiverId === userId) {
        existing.unreadCount++;
      }
    }

    // Get partner details
    const partnerIds = Array.from(conversationsMap.keys());
    const partners = await db
      .select({
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        profileImage: users.profileImage,
        role: users.role,
      })
      .from(users)
      .where(sql`${users.id} IN (${partnerIds.join(',')})`);

    const partnerMap = new Map(partners.map(p => [p.id, p]));

    const conversations = Array.from(conversationsMap.values()).map(conv => {
      const partner = partnerMap.get(conv.userId);
      return {
        ...conv,
        partner: partner || { id: conv.userId, username: 'Unknown', fullName: null, profileImage: null, role: 'client' },
      };
    });

    res.json({
      success: true,
      data: { conversations },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/messages/unread-count - Total unread count for nav badge
router.get('/unread-count', requireAuth, async (req, res, next) => {
  try {
    const [result] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(messages)
      .where(and(
        eq(messages.receiverId, req.userId!),
        eq(messages.isRead, false)
      ));

    res.json({
      success: true,
      data: { unreadCount: result?.count || 0 },
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/messages/:userId - Full message thread with another user
router.get('/:userId', requireAuth, async (req, res, next) => {
  try {
    const currentUserId = req.userId!;
    const otherUserId = parseInt(req.params.userId);

    if (isNaN(otherUserId)) {
      throw createError('Invalid user ID', 400);
    }

    // Get messages between these two users
    const threadMessages = await db
      .select({
        id: messages.id,
        senderId: messages.senderId,
        receiverId: messages.receiverId,
        content: messages.content,
        isPaid: messages.isPaid,
        price: messages.price,
        isUnlocked: messages.isUnlocked,
        unlockedAt: messages.unlockedAt,
        isRead: messages.isRead,
        readAt: messages.readAt,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(or(
        and(
          eq(messages.senderId, currentUserId),
          eq(messages.receiverId, otherUserId)
        ),
        and(
          eq(messages.senderId, otherUserId),
          eq(messages.receiverId, currentUserId)
        )
      ))
      .orderBy(messages.createdAt);

    // Apply paid message gate: hide content if paid and not unlocked
    const sanitizedMessages = threadMessages.map(msg => {
      // If current user is receiver and message is paid and not unlocked, hide content
      if (msg.isPaid && !msg.isUnlocked && msg.receiverId === currentUserId) {
        return {
          ...msg,
          content: `[Paid message — $${(msg.price! / 100).toFixed(2)} to unlock]`,
          isLocked: true,
        };
      }
      return { ...msg, isLocked: false };
    });

    // Mark messages as read
    await db
      .update(messages)
      .set({ isRead: true, readAt: new Date() })
      .where(and(
        eq(messages.receiverId, currentUserId),
        eq(messages.senderId, otherUserId),
        eq(messages.isRead, false)
      ));

    // Get other user's details
    const [otherUser] = await db
      .select({
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        profileImage: users.profileImage,
        role: users.role,
      })
      .from(users)
      .where(eq(users.id, otherUserId))
      .limit(1);

    res.json({
      success: true,
      data: {
        messages: sanitizedMessages,
        otherUser: otherUser || { id: otherUserId, username: 'Unknown', fullName: null, profileImage: null, role: 'client' },
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/messages/:userId - Client sends message to reader (always free)
router.post('/:userId', requireAuth, requireClient, async (req, res, next) => {
  try {
    const clientId = req.userId!;
    const readerId = parseInt(req.params.userId);
    const validated = sendMessageSchema.parse(req.body);

    // Verify recipient is a reader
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

    // Create message (free from client)
    const [message] = await db
      .insert(messages)
      .values({
        senderId: clientId,
        receiverId: readerId,
        content: validated.content,
        isPaid: false,
        isUnlocked: true,
        isRead: false,
      })
      .returning();

    res.status(201).json({
      success: true,
      data: message,
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/messages/:userId/reply - Reader sends reply (free or paid)
router.post('/:userId/reply', requireAuth, requireReader, async (req, res, next) => {
  try {
    const readerId = req.userId!;
    const clientId = parseInt(req.params.userId);
    const validated = replyMessageSchema.parse(req.body);

    // Verify recipient is a client
    const [client] = await db
      .select({ id: users.id, role: users.role })
      .from(users)
      .where(and(
        eq(users.id, clientId),
        eq(users.role, 'client')
      ))
      .limit(1);

    if (!client) {
      throw createError('Client not found', 404);
    }

    // Validate price if paid
    let isPaid = validated.isPaid;
    let price = validated.price;
    let readerAmount: number | null = null;
    let platformAmount: number | null = null;

    if (isPaid) {
      if (!price || price < 100 || price > 50000) {
        throw createError('Price must be between $1 and $500', 400);
      }
      readerAmount = Math.floor(price * 0.70);
      platformAmount = price - readerAmount;
    }

    // Create message
    const [message] = await db
      .insert(messages)
      .values({
        senderId: readerId,
        receiverId: clientId,
        content: validated.content,
        isPaid,
        price,
        readerAmount,
        platformAmount,
        isUnlocked: !isPaid, // Free messages are unlocked immediately
        isRead: false,
      })
      .returning();

    res.status(201).json({
      success: true,
      data: {
        ...message,
        formattedPrice: price ? `$${(price / 100).toFixed(2)}` : null,
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/messages/:id/unlock - Client pays to unlock paid reply
router.post('/:id/unlock', requireAuth, requireClient, async (req, res, next) => {
  try {
    const clientId = req.userId!;
    const messageId = parseInt(req.params.id);

    // Get message
    const [message] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, messageId))
      .limit(1);

    if (!message) {
      throw createError('Message not found', 404);
    }

    // Verify client is the receiver
    if (message.receiverId !== clientId) {
      throw createError('You can only unlock messages sent to you', 403);
    }

    // Verify it's a paid message
    if (!message.isPaid) {
      throw createError('This message is not a paid reply', 400);
    }

    // Check if already unlocked
    if (message.isUnlocked) {
      res.json({
        success: true,
        data: {
          messageId,
          content: message.content,
          alreadyUnlocked: true,
        },
      });
      return;
    }

    // Get client's balance
    const [client] = await db
      .select({ accountBalance: users.accountBalance })
      .from(users)
      .where(eq(users.id, clientId))
      .limit(1);

    if (client.accountBalance < message.price!) {
      throw createError(
        `Insufficient balance. You need $${(message.price! / 100).toFixed(2)} to unlock this message.`,
        400,
        'INSUFFICIENT_BALANCE'
      );
    }

    // Perform unlock transaction
    await db.transaction(async (trx) => {
      // Deduct from client
      await trx
        .update(users)
        .set({
          accountBalance: sql`${users.accountBalance} - ${message.price}`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, clientId));

      // Credit reader
      await trx
        .update(users)
        .set({
          accountBalance: sql`${users.accountBalance} + ${message.readerAmount}`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, message.senderId));

      // Mark message as unlocked
      await trx
        .update(messages)
        .set({
          isUnlocked: true,
          unlockedAt: new Date(),
          unlockedBy: clientId,
          updatedAt: new Date(),
        })
        .where(eq(messages.id, messageId));

      // Log transactions
      await trx.insert(transactions).values({
        userId: clientId,
        type: 'paid_message',
        amount: -message.price!,
        balanceBefore: client.accountBalance,
        balanceAfter: client.accountBalance - message.price!,
        messageId,
        note: `Unlock paid message from reader #${message.senderId}`,
      });

      await trx.insert(transactions).values({
        userId: message.senderId,
        type: 'paid_message',
        amount: message.readerAmount!,
        balanceBefore: 0,
        balanceAfter: 0,
        messageId,
        note: `Earnings from paid reply to client #${clientId}`,
      });
    });

    res.json({
      success: true,
      data: {
        messageId,
        content: message.content,
        price: message.price,
        formattedPrice: `$${(message.price! / 100).toFixed(2)}`,
        unlockedAt: new Date(),
      },
    });
  } catch (error) {
    next(error);
  }
});

// PATCH /api/messages/:id/read - Mark message as read
router.patch('/:id/read', requireAuth, async (req, res, next) => {
  try {
    const messageId = parseInt(req.params.id);
    const userId = req.userId!;

    const [message] = await db
      .select()
      .from(messages)
      .where(eq(messages.id, messageId))
      .limit(1);

    if (!message) {
      throw createError('Message not found', 404);
    }

    if (message.receiverId !== userId) {
      throw createError('Not authorized', 403);
    }

    await db
      .update(messages)
      .set({ isRead: true, readAt: new Date() })
      .where(eq(messages.id, messageId));

    res.json({ success: true });
  } catch (error) {
    next(error);
  }
});

export { router as messagesRouter };
