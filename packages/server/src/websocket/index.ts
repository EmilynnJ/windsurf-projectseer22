import type { Server } from 'socket.io';
import type { Logger } from 'pino';
import jwt from 'jsonwebtoken';
import jwksRsa from 'jwks-rsa';
import { db } from '../db/index.js';
import { users } from '@soulseer/shared';
import { eq } from 'drizzle-orm';

const userSockets = new Map<number, string>(); // userId -> socketId
let io: Server;
let logger: Logger;

const jwksClient = jwksRsa({
  cache: true,
  rateLimit: true,
  jwksRequestsPerMinute: 5,
  jwksUri: `https://${process.env.AUTH0_DOMAIN}/.well-known/jwks.json`,
});

const getKey = (header: jwt.JwtHeader, callback: jwt.SigningKeyCallback): void => {
  jwksClient.getSigningKey(header.kid, (err, key) => {
    if (err) {
      callback(err);
      return;
    }
    const signingKey = key?.getPublicKey();
    callback(null, signingKey);
  });
};

export const initializeWebSocketHandlers = (socketIo: Server, pinoLogger: Logger): void => {
  io = socketIo;
  logger = pinoLogger;

  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token as string;

      if (!token) {
        return next(new Error('Authentication required'));
      }

      // Verify JWT
      const decoded = await new Promise<jwt.JwtPayload>((resolve, reject) => {
        jwt.verify(
          token,
          getKey,
          {
            audience: process.env.AUTH0_AUDIENCE,
            issuer: `https://${process.env.AUTH0_DOMAIN}/`,
            algorithms: ['RS256'],
          },
          (err, decoded) => {
            if (err) reject(err);
            else resolve(decoded as jwt.JwtPayload);
          }
        );
      });

      // Find user
      const [user] = await db
        .select({ id: users.id, role: users.role })
        .from(users)
        .where(eq(users.auth0Id, decoded.sub!))
        .limit(1);

      if (!user) {
        return next(new Error('User not found'));
      }

      // Attach user data to socket
      socket.data.userId = user.id;
      socket.data.userRole = user.role;

      next();
    } catch (err) {
      logger.error({ err }, 'WebSocket authentication failed');
      next(new Error('Authentication failed'));
    }
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId as number;
    
    logger.info({ userId, socketId: socket.id }, 'User connected');
    
    // Store socket mapping
    userSockets.set(userId, socket.id);

    // Send heartbeat every 30 seconds during active sessions
    const heartbeatInterval = setInterval(() => {
      socket.emit('ping');
    }, 30000);

    // Handle heartbeat response
    socket.on('pong', () => {
      // Heartbeat acknowledged
    });

    // Join user's personal room for targeted messages
    socket.join(`user:${userId}`);

    // Handle reading session join
    socket.on('join_reading', (readingId: number) => {
      socket.join(`reading:${readingId}`);
      logger.debug({ userId, readingId }, 'User joined reading room');
    });

    // Handle reading session leave
    socket.on('leave_reading', (readingId: number) => {
      socket.leave(`reading:${readingId}`);
      logger.debug({ userId, readingId }, 'User left reading room');
    });

    // Handle disconnection
    socket.on('disconnect', () => {
      logger.info({ userId, socketId: socket.id }, 'User disconnected');
      userSockets.delete(userId);
      clearInterval(heartbeatInterval);
      
      // If user is a reader, mark them offline
      if (socket.data.userRole === 'reader') {
        db.update(users)
          .set({ isOnline: false, lastOnlineAt: new Date() })
          .where(eq(users.id, userId))
          .then(() => {
            // Notify all clients that reader went offline
            io.emit('reader_status_changed', { readerId: userId, isOnline: false });
          })
          .catch((err) => logger.error({ err, userId }, 'Failed to update reader offline status'));
      }
    });
  });
};

// Send notification to specific user
export const notifyUser = (userId: number, event: string, data: unknown): void => {
  const socketId = userSockets.get(userId);
  if (socketId) {
    io.to(socketId).emit(event, data);
  }
  // Also try the user's room
  io.to(`user:${userId}`).emit(event, data);
};

// Send reading update to all participants
export const notifyReadingUpdate = (userId: number, data: unknown): void => {
  notifyUser(userId, 'reading_update', data);
};

// Broadcast to all connected clients
export const broadcastToAll = (event: string, data: unknown): void => {
  io.emit(event, data);
};

// Send to reading room
export const notifyReadingRoom = (readingId: number, event: string, data: unknown): void => {
  io.to(`reading:${readingId}`).emit(event, data);
};
