// Type definitions for SoulSeer

export type UserRole = 'client' | 'reader' | 'admin';
export type ReadingType = 'chat' | 'voice' | 'video';
export type ReadingStatus = 'pending' | 'accepted' | 'in_progress' | 'completed' | 'cancelled';
export type TransactionType = 'top_up' | 'reading_charge' | 'paid_message' | 'payout' | 'adjustment';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';
export type ForumCategory = 'General' | 'Readings' | 'Spiritual Growth' | 'Ask a Reader' | 'Announcements';

// Database model types (inferred from Drizzle schema)
export interface User {
  id: number;
  auth0Id: string;
  email: string;
  username: string | null;
  fullName: string | null;
  role: UserRole;
  bio: string | null;
  specialties: string[] | null;
  profileImage: string | null;
  pricingChat: number;
  pricingVoice: number;
  pricingVideo: number;
  accountBalance: number;
  isOnline: boolean;
  lastOnlineAt: Date | null;
  defaultReplyType: string;
  defaultReplyPrice: number;
  stripeAccountId: string | null;
  stripeCustomerId: string | null;
  rating: number | null;
  ratingCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface Reading {
  id: number;
  readerId: number;
  clientId: number;
  type: ReadingType;
  status: ReadingStatus;
  pricePerMinute: number;
  channelName: string;
  startedAt: Date | null;
  completedAt: Date | null;
  duration: number;
  billedMinutes: number;
  totalPrice: number;
  paymentStatus: PaymentStatus;
  chatTranscript: ChatMessage[] | null;
  rating: number | null;
  review: string | null;
  ratedAt: Date | null;
  gracePeriodStartedAt: Date | null;
  gracePeriodEndedAt: Date | null;
  disconnectionReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChatMessage {
  senderId: number;
  senderName: string;
  content: string;
  timestamp: string;
}

export interface Transaction {
  id: number;
  userId: number;
  type: TransactionType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  readingId: number | null;
  messageId: number | null;
  stripeId: string | null;
  note: string | null;
  createdAt: Date;
}

export interface Message {
  id: number;
  senderId: number;
  receiverId: number;
  content: string;
  isPaid: boolean;
  price: number | null;
  readerAmount: number | null;
  platformAmount: number | null;
  isUnlocked: boolean;
  unlockedAt: Date | null;
  unlockedBy: number | null;
  isRead: boolean;
  readAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ForumPost {
  id: number;
  userId: number;
  title: string;
  content: string;
  category: ForumCategory;
  flagCount: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  deletedBy: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ForumComment {
  id: number;
  postId: number;
  userId: number;
  content: string;
  flagCount: number;
  isDeleted: boolean;
  deletedAt: Date | null;
  deletedBy: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ForumFlag {
  id: number;
  postId: number | null;
  commentId: number | null;
  reporterId: number;
  reason: string | null;
  reviewedAt: Date | null;
  reviewedBy: number | null;
  isResolved: boolean;
  resolution: string | null;
  createdAt: Date;
}

// API Response types
export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

// WebSocket message types
export interface WebSocketMessage {
  type: string;
  [key: string]: unknown;
}

// Agora token response
export interface AgoraTokenResponse {
  rtcToken: string;
  rtmToken: string;
  channelName: string;
  uid: number;
  appId: string;
}

// Reader profile for public display
export interface ReaderProfile {
  id: number;
  username: string | null;
  fullName: string | null;
  bio: string | null;
  specialties: string[] | null;
  profileImage: string | null;
  pricingChat: number;
  pricingVoice: number;
  pricingVideo: number;
  isOnline: boolean;
  rating: number | null;
  ratingCount: number;
}

// Session state for billing
export interface BillingSession {
  readingId: number;
  timerId: ReturnType<typeof setInterval>;
  lastTickAt: Date;
  gracePeriodTimerId?: ReturnType<typeof setTimeout>;
}

// Conversation for messaging
export interface Conversation {
  userId: number;
  username: string | null;
  fullName: string | null;
  profileImage: string | null;
  lastMessageContent: string;
  lastMessageAt: Date;
  unreadCount: number;
}
