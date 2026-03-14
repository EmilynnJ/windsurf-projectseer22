import { z } from 'zod';
// User validation schemas
export const createUserSchema = z.object({
    auth0Id: z.string().min(1),
    email: z.string().email(),
    username: z.string().min(3).max(100).optional(),
    fullName: z.string().max(255).optional(),
    role: z.enum(['client', 'reader', 'admin']).default('client'),
});
export const updateUserSchema = z.object({
    username: z.string().min(3).max(100).optional(),
    fullName: z.string().max(255).optional(),
    bio: z.string().max(2000).optional(),
    specialties: z.array(z.string().max(100)).max(20).optional(),
});
export const updateReaderPricingSchema = z.object({
    pricingChat: z.number().int().min(0).max(10000).optional(),
    pricingVoice: z.number().int().min(0).max(10000).optional(),
    pricingVideo: z.number().int().min(0).max(10000).optional(),
});
export const updateReaderStatusSchema = z.object({
    isOnline: z.boolean(),
});
export const updateReaderDefaultsSchema = z.object({
    defaultReplyType: z.enum(['free', 'paid']).optional(),
    defaultReplyPrice: z.number().int().min(100).max(50000).optional(),
});
// Reading validation schemas
export const createReadingSchema = z.object({
    readerId: z.number().int().positive(),
    type: z.enum(['chat', 'voice', 'video']),
});
export const updateReadingStatusSchema = z.object({
    status: z.enum(['accepted', 'in_progress', 'completed', 'cancelled']),
});
export const rateReadingSchema = z.object({
    rating: z.number().int().min(1).max(5),
    review: z.string().max(1000).optional(),
});
export const chatMessageSchema = z.object({
    content: z.string().min(1).max(2000),
});
// Message validation schemas
export const sendMessageSchema = z.object({
    content: z.string().min(1).max(2000),
});
export const replyMessageSchema = z.object({
    content: z.string().min(1).max(2000),
    isPaid: z.boolean().default(false),
    price: z.number().int().min(100).max(50000).optional(), // cents, $1-$500
});
// Forum validation schemas
export const createPostSchema = z.object({
    title: z.string().min(5).max(200),
    content: z.string().min(10).max(10000),
    category: z.enum(['General', 'Readings', 'Spiritual Growth', 'Ask a Reader', 'Announcements']),
});
export const createCommentSchema = z.object({
    content: z.string().min(1).max(2000),
});
export const flagContentSchema = z.object({
    reason: z.string().min(1).max(500),
});
// Payment validation schemas
export const createPaymentIntentSchema = z.object({
    amount: z.number().int().min(500).max(100000), // cents, $5-$1000
});
// Admin validation schemas
export const createReaderSchema = z.object({
    email: z.string().email(),
    fullName: z.string().min(2).max(255),
    username: z.string().min(3).max(100).optional(),
    bio: z.string().max(2000).optional(),
    specialties: z.array(z.string().max(100)).max(20).optional(),
    pricingChat: z.number().int().min(0).max(10000).default(100),
    pricingVoice: z.number().int().min(0).max(10000).default(150),
    pricingVideo: z.number().int().min(0).max(10000).default(200),
    initialPassword: z.string().min(8).max(100),
});
export const updateReaderAdminSchema = z.object({
    fullName: z.string().min(2).max(255).optional(),
    username: z.string().min(3).max(100).optional(),
    bio: z.string().max(2000).optional(),
    specialties: z.array(z.string().max(100)).max(20).optional(),
    pricingChat: z.number().int().min(0).max(10000).optional(),
    pricingVoice: z.number().int().min(0).max(10000).optional(),
    pricingVideo: z.number().int().min(0).max(10000).optional(),
});
export const manualBalanceAdjustmentSchema = z.object({
    userId: z.number().int().positive(),
    amount: z.number().int(), // can be positive or negative
    note: z.string().min(1).max(500),
});
// Pagination schemas
export const paginationSchema = z.object({
    page: z.number().int().min(1).default(1),
    limit: z.number().int().min(1).max(100).default(20),
});
// Query filter schemas
export const readerFiltersSchema = z.object({
    online: z.boolean().optional(),
    specialty: z.string().optional(),
    type: z.enum(['chat', 'voice', 'video']).optional(),
});
export const forumFiltersSchema = z.object({
    category: z.enum(['General', 'Readings', 'Spiritual Growth', 'Ask a Reader', 'Announcements']).optional(),
});
