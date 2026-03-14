import { db } from '../db/index.js';
import { readings, users, transactions } from '@soulseer/shared';
import { eq, sql } from 'drizzle-orm';
import { notifyReadingUpdate } from '../websocket/handlers.js';
import type { Logger } from 'pino';

// In-memory billing sessions (lost on restart - recovery happens on startup)
interface BillingSession {
  readingId: number;
  timerId: ReturnType<typeof setInterval>;
  clientId: number;
  readerId: number;
  pricePerMinute: number;
  lastTickAt: Date;
  gracePeriodTimerId?: ReturnType<typeof setTimeout>;
  gracePeriodStartedAt?: Date;
}

const billingSessions = new Map<number, BillingSession>();
const GRACE_PERIOD_SECONDS = 120; // 2 minutes
const TICK_INTERVAL_MS = 60000; // 60 seconds

let logger: Logger;

export const initializeBilling = (pinoLogger: Logger): void => {
  logger = pinoLogger;
};

// Server restart recovery - finalize any orphaned in-progress readings
export const initializeBillingRecovery = async (pinoLogger: Logger): Promise<void> => {
  logger = pinoLogger;
  logger.info('Initializing billing recovery...');

  try {
    // Find all in-progress readings
    const inProgressReadings = await db
      .select()
      .from(readings)
      .where(eq(readings.status, 'in_progress'));

    if (inProgressReadings.length === 0) {
      logger.info('No orphaned in-progress readings found');
      return;
    }

    logger.warn(`Found ${inProgressReadings.length} orphaned in-progress readings, finalizing...`);

    for (const reading of inProgressReadings) {
      try {
        // Calculate elapsed minutes since started
        const startedAt = new Date(reading.startedAt!);
        const now = new Date();
        const elapsedMs = now.getTime() - startedAt.getTime();
        const elapsedMinutes = Math.floor(elapsedMs / 60000);

        // Charge for elapsed minutes
        if (elapsedMinutes > 0 && reading.pricePerMinute > 0) {
          const totalCharge = elapsedMinutes * reading.pricePerMinute;
          const readerShare = Math.floor(totalCharge * 0.70);

          await db.transaction(async (trx) => {
            // Deduct from client
            await trx
              .update(users)
              .set({
                accountBalance: sql`${users.accountBalance} - ${totalCharge}`,
                updatedAt: now,
              })
              .where(eq(users.id, reading.clientId));

            // Credit reader
            await trx
              .update(users)
              .set({
                accountBalance: sql`${users.accountBalance} + ${readerShare}`,
                updatedAt: now,
              })
              .where(eq(users.id, reading.readerId));

            // Log transactions
            await trx.insert(transactions).values({
              userId: reading.clientId,
              type: 'reading_charge',
              amount: -totalCharge,
              balanceBefore: 0, // Will be updated
              balanceAfter: 0, // Will be updated
              readingId: reading.id,
              note: `Recovery charge for ${elapsedMinutes} minutes`,
            });

            await trx.insert(transactions).values({
              userId: reading.readerId,
              type: 'reading_charge',
              amount: readerShare,
              balanceBefore: 0,
              balanceAfter: 0,
              readingId: reading.id,
              note: `Recovery earnings for ${elapsedMinutes} minutes`,
            });
          });

          logger.info(`Recovered reading ${reading.id}: charged ${elapsedMinutes} minutes`);
        }

        // Mark as completed
        await db
          .update(readings)
          .set({
            status: 'completed',
            completedAt: now,
            duration: elapsedMinutes,
            billedMinutes: elapsedMinutes,
            totalPrice: elapsedMinutes * reading.pricePerMinute,
            paymentStatus: 'paid',
            updatedAt: now,
          })
          .where(eq(readings.id, reading.id));
      } catch (err) {
        logger.error({ err, readingId: reading.id }, 'Failed to recover reading');
      }
    }

    logger.info('Billing recovery completed');
  } catch (err) {
    logger.error({ err }, 'Billing recovery failed');
  }
};

// Start billing for a reading
export const startBilling = (
  readingId: number,
  clientId: number,
  readerId: number,
  pricePerMinute: number
): void => {
  // Check if already billing (prevent double billing)
  if (billingSessions.has(readingId)) {
    logger.warn({ readingId }, 'Billing already started for this reading');
    return;
  }

  logger.info({ readingId, clientId, readerId, pricePerMinute }, 'Starting billing');

  const session: BillingSession = {
    readingId,
    timerId: setInterval(() => billingTick(readingId), TICK_INTERVAL_MS),
    clientId,
    readerId,
    pricePerMinute,
    lastTickAt: new Date(),
  };

  billingSessions.set(readingId, session);
};

// Billing tick - runs every 60 seconds
const billingTick = async (readingId: number): Promise<void> => {
  const session = billingSessions.get(readingId);
  if (!session) {
    logger.warn({ readingId }, 'Billing tick called for non-existent session');
    return;
  }

  try {
    // Fetch current reading status
    const [reading] = await db
      .select({ status: readings.status, billedMinutes: readings.billedMinutes })
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (!reading || reading.status !== 'in_progress') {
      logger.info({ readingId, status: reading?.status }, 'Reading not in progress, stopping billing');
      stopBilling(readingId);
      return;
    }

    // Fetch client balance
    const [client] = await db
      .select({ accountBalance: users.accountBalance })
      .from(users)
      .where(eq(users.id, session.clientId))
      .limit(1);

    if (!client) {
      logger.error({ readingId, clientId: session.clientId }, 'Client not found');
      return;
    }

    // Check if client has sufficient balance
    if (client.accountBalance < session.pricePerMinute) {
      logger.info({ readingId, balance: client.accountBalance }, 'Insufficient balance, ending session');
      await handleInsufficientBalance(readingId, session, reading.billedMinutes);
      return;
    }

    // Calculate reader share (70%)
    const readerShare = Math.floor(session.pricePerMinute * 0.70);
    const platformShare = session.pricePerMinute - readerShare;

    // Perform billing in transaction
    await db.transaction(async (trx) => {
      // Deduct from client
      await trx
        .update(users)
        .set({
          accountBalance: sql`${users.accountBalance} - ${session.pricePerMinute}`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, session.clientId));

      // Credit reader (70%)
      await trx
        .update(users)
        .set({
          accountBalance: sql`${users.accountBalance} + ${readerShare}`,
          updatedAt: new Date(),
        })
        .where(eq(users.id, session.readerId));

      // Update reading
      const newBilledMinutes = (reading.billedMinutes || 0) + 1;
      await trx
        .update(readings)
        .set({
          billedMinutes: newBilledMinutes,
          duration: newBilledMinutes,
          totalPrice: newBilledMinutes * session.pricePerMinute,
          updatedAt: new Date(),
        })
        .where(eq(readings.id, readingId));

      // Log client transaction
      await trx.insert(transactions).values({
        userId: session.clientId,
        type: 'reading_charge',
        amount: -session.pricePerMinute,
        balanceBefore: client.accountBalance,
        balanceAfter: client.accountBalance - session.pricePerMinute,
        readingId,
        createdAt: new Date(),
      });

      // Log reader transaction
      await trx.insert(transactions).values({
        userId: session.readerId,
        type: 'reading_charge',
        amount: readerShare,
        balanceBefore: 0, // Will be fetched from DB
        balanceAfter: 0,
        readingId,
        createdAt: new Date(),
      });
    });

    // Notify participants
    const [updatedReading] = await db
      .select({ billedMinutes: readings.billedMinutes, totalPrice: readings.totalPrice })
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    notifyReadingUpdate(session.clientId, {
      type: 'billing_tick',
      readingId,
      billedMinutes: updatedReading.billedMinutes,
      totalCharged: updatedReading.totalPrice,
      newBalance: client.accountBalance - session.pricePerMinute,
    });

    notifyReadingUpdate(session.readerId, {
      type: 'billing_tick',
      readingId,
      billedMinutes: updatedReading.billedMinutes,
      totalEarned: Math.floor(updatedReading.totalPrice * 0.70),
    });

    // Check for low balance warning (< 2 minutes remaining)
    const remainingBalance = client.accountBalance - session.pricePerMinute;
    const remainingMinutes = Math.floor(remainingBalance / session.pricePerMinute);

    if (remainingMinutes < 2) {
      notifyReadingUpdate(session.clientId, {
        type: 'low_balance_warning',
        readingId,
        remainingBalance,
        remainingMinutes,
        warning: remainingMinutes < 1 ? 'final' : 'low',
      });
    }

    session.lastTickAt = new Date();
    logger.debug({ readingId, minute: updatedReading.billedMinutes }, 'Billing tick completed');
  } catch (err) {
    logger.error({ err, readingId }, 'Billing tick error - will retry next tick');
  }
};

// Handle insufficient balance
const handleInsufficientBalance = async (
  readingId: number,
  session: BillingSession,
  billedMinutes: number
): Promise<void> => {
  try {
    const now = new Date();
    const totalPrice = billedMinutes * session.pricePerMinute;

    // Stop billing
    stopBilling(readingId);

    // Finalize reading
    await db
      .update(readings)
      .set({
        status: 'completed',
        completedAt: now,
        duration: billedMinutes,
        totalPrice,
        paymentStatus: 'paid',
        updatedAt: now,
      })
      .where(eq(readings.id, readingId));

    // Notify participants
    notifyReadingUpdate(session.clientId, {
      type: 'session_ended',
      readingId,
      reason: 'insufficient_balance',
      totalCharged: totalPrice,
      duration: billedMinutes,
    });

    notifyReadingUpdate(session.readerId, {
      type: 'session_ended',
      readingId,
      reason: 'client_balance_exhausted',
      totalEarned: Math.floor(totalPrice * 0.70),
      duration: billedMinutes,
    });

    logger.info({ readingId, billedMinutes, totalPrice }, 'Session ended due to insufficient balance');
  } catch (err) {
    logger.error({ err, readingId }, 'Failed to handle insufficient balance');
  }
};

// Stop billing for a reading
export const stopBilling = (readingId: number): void => {
  const session = billingSessions.get(readingId);
  if (session) {
    clearInterval(session.timerId);
    if (session.gracePeriodTimerId) {
      clearTimeout(session.gracePeriodTimerId);
    }
    billingSessions.delete(readingId);
    logger.info({ readingId }, 'Billing stopped');
  }
};

// End billing and finalize
export const endBilling = async (readingId: number): Promise<{ duration: number; totalPrice: number; readerEarnings: number }> => {
  const session = billingSessions.get(readingId);
  let duration = 0;
  let totalPrice = 0;
  let readerEarnings = 0;

  try {
    const [reading] = await db
      .select({ billedMinutes: readings.billedMinutes, pricePerMinute: readings.pricePerMinute })
      .from(readings)
      .where(eq(readings.id, readingId))
      .limit(1);

    if (reading) {
      duration = reading.billedMinutes || 0;
      totalPrice = duration * reading.pricePerMinute;
      readerEarnings = Math.floor(totalPrice * 0.70);
    }
  } catch (err) {
    logger.error({ err, readingId }, 'Failed to get reading details for finalization');
  }

  stopBilling(readingId);
  return { duration, totalPrice, readerEarnings };
};

// Handle disconnection - start grace period
export const handleDisconnection = async (
  readingId: number,
  disconnectedUserId: number,
  reason?: string
): Promise<void> => {
  const session = billingSessions.get(readingId);
  if (!session) {
    return;
  }

  // Check if grace period already started
  if (session.gracePeriodStartedAt) {
    return;
  }

  logger.info({ readingId, disconnectedUserId, reason }, 'Starting grace period');

  session.gracePeriodStartedAt = new Date();

  // Notify other participant
  const otherUserId = disconnectedUserId === session.clientId ? session.readerId : session.clientId;
  notifyReadingUpdate(otherUserId, {
    type: 'participant_disconnected',
    readingId,
    disconnectedUserId,
    graceSeconds: GRACE_PERIOD_SECONDS,
  });

  // Start grace period timer
  session.gracePeriodTimerId = setTimeout(async () => {
    try {
      // Grace period expired - end session
      const [reading] = await db
        .select({ billedMinutes: readings.billedMinutes, pricePerMinute: readings.pricePerMinute })
        .from(readings)
        .where(eq(readings.id, readingId))
        .limit(1);

      if (reading) {
        const now = new Date();
        const duration = reading.billedMinutes || 0;
        const totalPrice = duration * reading.pricePerMinute;

        // Finalize reading (grace period time is NOT billed)
        await db
          .update(readings)
          .set({
            status: 'completed',
            completedAt: now,
            gracePeriodStartedAt: session.gracePeriodStartedAt,
            gracePeriodEndedAt: now,
            disconnectionReason: 'grace_period_expired',
            updatedAt: now,
          })
          .where(eq(readings.id, readingId));

        stopBilling(readingId);

        // Notify both parties
        notifyReadingUpdate(session.clientId, {
          type: 'session_ended',
          readingId,
          reason: 'disconnection_timeout',
          duration,
          totalCharged: totalPrice,
        });

        notifyReadingUpdate(session.readerId, {
          type: 'session_ended',
          readingId,
          reason: 'disconnection_timeout',
          duration,
          totalEarned: Math.floor(totalPrice * 0.70),
        });

        logger.info({ readingId, duration }, 'Session ended due to grace period expiration');
      }
    } catch (err) {
      logger.error({ err, readingId }, 'Failed to handle grace period expiration');
    }
  }, GRACE_PERIOD_SECONDS * 1000);
};

// Handle reconnection - resume session
export const handleReconnect = async (
  readingId: number,
  userId: number
): Promise<{ success: boolean; message?: string }> => {
  const session = billingSessions.get(readingId);
  if (!session) {
    return { success: false, message: 'Session not found' };
  }

  // Check if we're in grace period
  if (!session.gracePeriodStartedAt) {
    return { success: true, message: 'Session already active' };
  }

  // Verify user is participant
  if (userId !== session.clientId && userId !== session.readerId) {
    return { success: false, message: 'Not a participant' };
  }

  // Clear grace period
  if (session.gracePeriodTimerId) {
    clearTimeout(session.gracePeriodTimerId);
    session.gracePeriodTimerId = undefined;
  }
  session.gracePeriodStartedAt = undefined;

  // Update reading
  await db
    .update(readings)
    .set({
      gracePeriodEndedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(readings.id, readingId));

  logger.info({ readingId, userId }, 'Session resumed after reconnection');

  return { success: true, message: 'Session resumed' };
};
