import { pgTable, serial, varchar, text, integer, boolean, timestamp, jsonb, index, primaryKey } from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// User roles
export type UserRole = 'client' | 'reader' | 'admin';
export type ReadingType = 'chat' | 'voice' | 'video';
export type ReadingStatus = 'pending' | 'accepted' | 'in_progress' | 'completed' | 'cancelled';
export type TransactionType = 'top_up' | 'reading_charge' | 'paid_message' | 'payout' | 'adjustment';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';
export type ForumCategory = 'General' | 'Readings' | 'Spiritual Growth' | 'Ask a Reader' | 'Announcements';

// Users table - both clients and readers
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  auth0Id: varchar('auth0_id', { length: 255 }).notNull().unique(),
  email: varchar('email', { length: 255 }).notNull().unique(),
  username: varchar('username', { length: 100 }).unique(),
  fullName: varchar('full_name', { length: 255 }),
  role: varchar('role', { length: 20 }).notNull().$type<UserRole>().default('client'),
  bio: text('bio'),
  specialties: text('specialties').array(),
  profileImage: varchar('profile_image', { length: 500 }),
  
  // Pricing (for readers)
  pricingChat: integer('pricing_chat').default(0), // cents per minute
  pricingVoice: integer('pricing_voice').default(0),
  pricingVideo: integer('pricing_video').default(0),
  
  // Account balance in cents (integer only - never float for money)
  accountBalance: integer('account_balance').notNull().default(0),
  
  // Reader status
  isOnline: boolean('is_online').default(false),
  lastOnlineAt: timestamp('last_online_at', { withTimezone: true }),
  
  // Default reply settings (for readers)
  defaultReplyType: varchar('default_reply_type', { length: 10 }).default('free'),
  defaultReplyPrice: integer('default_reply_price').default(0),
  
  // Stripe
  stripeAccountId: varchar('stripe_account_id', { length: 255 }),
  stripeCustomerId: varchar('stripe_customer_id', { length: 255 }),
  
  // Rating (for readers)
  rating: integer('rating'), // average rating 1-5
  ratingCount: integer('rating_count').default(0),
  
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  auth0IdIdx: index('users_auth0_id_idx').on(table.auth0Id),
  roleIdx: index('users_role_idx').on(table.role),
  isOnlineIdx: index('users_is_online_idx').on(table.isOnline),
}));

// Readings table - pay-per-minute sessions
export const readings = pgTable('readings', {
  id: serial('id').primaryKey(),
  readerId: integer('reader_id').notNull().references(() => users.id),
  clientId: integer('client_id').notNull().references(() => users.id),
  type: varchar('type', { length: 10 }).notNull().$type<ReadingType>(),
  status: varchar('status', { length: 20 }).notNull().$type<ReadingStatus>().default('pending'),
  
  // Pricing at time of session
  pricePerMinute: integer('price_per_minute').notNull(),
  
  // Agora channel name
  channelName: varchar('channel_name', { length: 100 }).notNull(),
  
  // Session timing
  startedAt: timestamp('started_at', { withTimezone: true }),
  completedAt: timestamp('completed_at', { withTimezone: true }),
  
  // Billing (in minutes, integer math only)
  duration: integer('duration').default(0), // in minutes
  billedMinutes: integer('billed_minutes').default(0),
  totalPrice: integer('total_price').default(0), // total in cents
  paymentStatus: varchar('payment_status', { length: 20 }).$type<PaymentStatus>().default('pending'),
  
  // Chat transcript (for chat readings)
  chatTranscript: jsonb('chat_transcript').$type<Array<{
    senderId: number;
    senderName: string;
    content: string;
    timestamp: string;
  }>>().default([]),
  
  // Rating and review (client rates reader)
  rating: integer('rating'), // 1-5
  review: text('review'),
  ratedAt: timestamp('rated_at', { withTimezone: true }),
  
  // Disconnection handling
  gracePeriodStartedAt: timestamp('grace_period_started_at', { withTimezone: true }),
  gracePeriodEndedAt: timestamp('grace_period_ended_at', { withTimezone: true }),
  disconnectionReason: varchar('disconnection_reason', { length: 50 }),
  
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  readerIdIdx: index('readings_reader_id_idx').on(table.readerId),
  clientIdIdx: index('readings_client_id_idx').on(table.clientId),
  statusIdx: index('readings_status_idx').on(table.status),
  channelNameIdx: index('readings_channel_name_idx').on(table.channelName),
}));

// Transactions - all financial operations
export const transactions = pgTable('transactions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  type: varchar('type', { length: 30 }).notNull().$type<TransactionType>(),
  amount: integer('amount').notNull(), // in cents, positive for credit, negative for debit
  
  // Balance tracking for audit
  balanceBefore: integer('balance_before').notNull(),
  balanceAfter: integer('balance_after').notNull(),
  
  // Related records
  readingId: integer('reading_id').references(() => readings.id),
  messageId: integer('message_id').references(() => messages.id),
  stripeId: varchar('stripe_id', { length: 255 }), // payment intent or transfer id
  
  // Metadata
  note: text('note'),
  
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  userIdIdx: index('transactions_user_id_idx').on(table.userId),
  typeIdx: index('transactions_type_idx').on(table.type),
  readingIdIdx: index('transactions_reading_id_idx').on(table.readingId),
  createdAtIdx: index('transactions_created_at_idx').on(table.createdAt),
}));

// Messages - direct messaging between clients and readers
export const messages = pgTable('messages', {
  id: serial('id').primaryKey(),
  senderId: integer('sender_id').notNull().references(() => users.id),
  receiverId: integer('receiver_id').notNull().references(() => users.id),
  content: text('content').notNull(),
  
  // Paid reply settings
  isPaid: boolean('is_paid').default(false),
  price: integer('price'), // in cents if paid
  readerAmount: integer('reader_amount'), // 70% to reader
  platformAmount: integer('platform_amount'), // 30% to platform
  
  // Unlock status
  isUnlocked: boolean('is_unlocked').default(true), // false if paid and not yet unlocked
  unlockedAt: timestamp('unlocked_at', { withTimezone: true }),
  unlockedBy: integer('unlocked_by').references(() => users.id),
  
  // Read tracking
  isRead: boolean('is_read').default(false),
  readAt: timestamp('read_at', { withTimezone: true }),
  
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  senderIdIdx: index('messages_sender_id_idx').on(table.senderId),
  receiverIdIdx: index('messages_receiver_id_idx').on(table.receiverId),
  conversationIdx: index('messages_conversation_idx').on(table.senderId, table.receiverId),
  createdAtIdx: index('messages_created_at_idx').on(table.createdAt),
  isUnlockedIdx: index('messages_is_unlocked_idx').on(table.isUnlocked),
}));

// Forum posts
export const forumPosts = pgTable('forum_posts', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull().references(() => users.id),
  title: varchar('title', { length: 200 }).notNull(),
  content: text('content').notNull(),
  category: varchar('category', { length: 50 }).notNull().$type<ForumCategory>().default('General'),
  flagCount: integer('flag_count').default(0),
  isDeleted: boolean('is_deleted').default(false),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: integer('deleted_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  userIdIdx: index('forum_posts_user_id_idx').on(table.userId),
  categoryIdx: index('forum_posts_category_idx').on(table.category),
  createdAtIdx: index('forum_posts_created_at_idx').on(table.createdAt),
  flagCountIdx: index('forum_posts_flag_count_idx').on(table.flagCount),
}));

// Forum comments
export const forumComments = pgTable('forum_comments', {
  id: serial('id').primaryKey(),
  postId: integer('post_id').notNull().references(() => forumPosts.id),
  userId: integer('user_id').notNull().references(() => users.id),
  content: text('content').notNull(),
  flagCount: integer('flag_count').default(0),
  isDeleted: boolean('is_deleted').default(false),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
  deletedBy: integer('deleted_by').references(() => users.id),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  postIdIdx: index('forum_comments_post_id_idx').on(table.postId),
  userIdIdx: index('forum_comments_user_id_idx').on(table.userId),
  flagCountIdx: index('forum_comments_flag_count_idx').on(table.flagCount),
}));

// Forum flags (for moderation)
export const forumFlags = pgTable('forum_flags', {
  id: serial('id').primaryKey(),
  postId: integer('post_id').references(() => forumPosts.id),
  commentId: integer('comment_id').references(() => forumComments.id),
  reporterId: integer('reporter_id').notNull().references(() => users.id),
  reason: text('reason'),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
  reviewedBy: integer('reviewed_by').references(() => users.id),
  isResolved: boolean('is_resolved').default(false),
  resolution: varchar('resolution', { length: 50 }), // 'removed', 'kept', 'warning'
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  postIdIdx: index('forum_flags_post_id_idx').on(table.postId),
  commentIdIdx: index('forum_flags_comment_id_idx').on(table.commentId),
  reporterIdIdx: index('forum_flags_reporter_id_idx').on(table.reporterId),
  isResolvedIdx: index('forum_flags_is_resolved_idx').on(table.isResolved),
}));

// Relations
export const usersRelations = relations(users, ({ many }) => ({
  clientReadings: many(readings, { relationName: 'clientReadings' }),
  readerReadings: many(readings, { relationName: 'readerReadings' }),
  sentMessages: many(messages, { relationName: 'sentMessages' }),
  receivedMessages: many(messages, { relationName: 'receivedMessages' }),
  transactions: many(transactions),
  forumPosts: many(forumPosts),
  forumComments: many(forumComments),
  forumFlags: many(forumFlags),
}));

export const readingsRelations = relations(readings, ({ one }) => ({
  reader: one(users, { fields: [readings.readerId], references: [users.id], relationName: 'readerReadings' }),
  client: one(users, { fields: [readings.clientId], references: [users.id], relationName: 'clientReadings' }),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  sender: one(users, { fields: [messages.senderId], references: [users.id], relationName: 'sentMessages' }),
  receiver: one(users, { fields: [messages.receiverId], references: [users.id], relationName: 'receivedMessages' }),
}));

export const transactionsRelations = relations(transactions, ({ one }) => ({
  user: one(users, { fields: [transactions.userId], references: [users.id] }),
  reading: one(readings, { fields: [transactions.readingId], references: [readings.id] }),
}));

export const forumPostsRelations = relations(forumPosts, ({ one, many }) => ({
  author: one(users, { fields: [forumPosts.userId], references: [users.id] }),
  comments: many(forumComments),
  flags: many(forumFlags),
}));

export const forumCommentsRelations = relations(forumComments, ({ one, many }) => ({
  post: one(forumPosts, { fields: [forumComments.postId], references: [forumPosts.id] }),
  author: one(users, { fields: [forumComments.userId], references: [users.id] }),
  flags: many(forumFlags),
}));

export const forumFlagsRelations = relations(forumFlags, ({ one }) => ({
  post: one(forumPosts, { fields: [forumFlags.postId], references: [forumPosts.id] }),
  comment: one(forumComments, { fields: [forumFlags.commentId], references: [forumComments.id] }),
  reporter: one(users, { fields: [forumFlags.reporterId], references: [users.id] }),
  reviewer: one(users, { fields: [forumFlags.reviewedBy], references: [users.id] }),
}));
