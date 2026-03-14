import { z } from 'zod';
export declare const createUserSchema: z.ZodObject<{
    auth0Id: z.ZodString;
    email: z.ZodString;
    username: z.ZodOptional<z.ZodString>;
    fullName: z.ZodOptional<z.ZodString>;
    role: z.ZodDefault<z.ZodEnum<["client", "reader", "admin"]>>;
}, "strip", z.ZodTypeAny, {
    auth0Id: string;
    email: string;
    role: "client" | "reader" | "admin";
    username?: string | undefined;
    fullName?: string | undefined;
}, {
    auth0Id: string;
    email: string;
    username?: string | undefined;
    fullName?: string | undefined;
    role?: "client" | "reader" | "admin" | undefined;
}>;
export declare const updateUserSchema: z.ZodObject<{
    username: z.ZodOptional<z.ZodString>;
    fullName: z.ZodOptional<z.ZodString>;
    bio: z.ZodOptional<z.ZodString>;
    specialties: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
}, "strip", z.ZodTypeAny, {
    username?: string | undefined;
    fullName?: string | undefined;
    bio?: string | undefined;
    specialties?: string[] | undefined;
}, {
    username?: string | undefined;
    fullName?: string | undefined;
    bio?: string | undefined;
    specialties?: string[] | undefined;
}>;
export declare const updateReaderPricingSchema: z.ZodObject<{
    pricingChat: z.ZodOptional<z.ZodNumber>;
    pricingVoice: z.ZodOptional<z.ZodNumber>;
    pricingVideo: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    pricingChat?: number | undefined;
    pricingVoice?: number | undefined;
    pricingVideo?: number | undefined;
}, {
    pricingChat?: number | undefined;
    pricingVoice?: number | undefined;
    pricingVideo?: number | undefined;
}>;
export declare const updateReaderStatusSchema: z.ZodObject<{
    isOnline: z.ZodBoolean;
}, "strip", z.ZodTypeAny, {
    isOnline: boolean;
}, {
    isOnline: boolean;
}>;
export declare const updateReaderDefaultsSchema: z.ZodObject<{
    defaultReplyType: z.ZodOptional<z.ZodEnum<["free", "paid"]>>;
    defaultReplyPrice: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    defaultReplyType?: "paid" | "free" | undefined;
    defaultReplyPrice?: number | undefined;
}, {
    defaultReplyType?: "paid" | "free" | undefined;
    defaultReplyPrice?: number | undefined;
}>;
export declare const createReadingSchema: z.ZodObject<{
    readerId: z.ZodNumber;
    type: z.ZodEnum<["chat", "voice", "video"]>;
}, "strip", z.ZodTypeAny, {
    readerId: number;
    type: "chat" | "voice" | "video";
}, {
    readerId: number;
    type: "chat" | "voice" | "video";
}>;
export declare const updateReadingStatusSchema: z.ZodObject<{
    status: z.ZodEnum<["accepted", "in_progress", "completed", "cancelled"]>;
}, "strip", z.ZodTypeAny, {
    status: "accepted" | "in_progress" | "completed" | "cancelled";
}, {
    status: "accepted" | "in_progress" | "completed" | "cancelled";
}>;
export declare const rateReadingSchema: z.ZodObject<{
    rating: z.ZodNumber;
    review: z.ZodOptional<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    rating: number;
    review?: string | undefined;
}, {
    rating: number;
    review?: string | undefined;
}>;
export declare const chatMessageSchema: z.ZodObject<{
    content: z.ZodString;
}, "strip", z.ZodTypeAny, {
    content: string;
}, {
    content: string;
}>;
export declare const sendMessageSchema: z.ZodObject<{
    content: z.ZodString;
}, "strip", z.ZodTypeAny, {
    content: string;
}, {
    content: string;
}>;
export declare const replyMessageSchema: z.ZodObject<{
    content: z.ZodString;
    isPaid: z.ZodDefault<z.ZodBoolean>;
    price: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    content: string;
    isPaid: boolean;
    price?: number | undefined;
}, {
    content: string;
    isPaid?: boolean | undefined;
    price?: number | undefined;
}>;
export declare const createPostSchema: z.ZodObject<{
    title: z.ZodString;
    content: z.ZodString;
    category: z.ZodEnum<["General", "Readings", "Spiritual Growth", "Ask a Reader", "Announcements"]>;
}, "strip", z.ZodTypeAny, {
    content: string;
    title: string;
    category: "General" | "Readings" | "Spiritual Growth" | "Ask a Reader" | "Announcements";
}, {
    content: string;
    title: string;
    category: "General" | "Readings" | "Spiritual Growth" | "Ask a Reader" | "Announcements";
}>;
export declare const createCommentSchema: z.ZodObject<{
    content: z.ZodString;
}, "strip", z.ZodTypeAny, {
    content: string;
}, {
    content: string;
}>;
export declare const flagContentSchema: z.ZodObject<{
    reason: z.ZodString;
}, "strip", z.ZodTypeAny, {
    reason: string;
}, {
    reason: string;
}>;
export declare const createPaymentIntentSchema: z.ZodObject<{
    amount: z.ZodNumber;
}, "strip", z.ZodTypeAny, {
    amount: number;
}, {
    amount: number;
}>;
export declare const createReaderSchema: z.ZodObject<{
    email: z.ZodString;
    fullName: z.ZodString;
    username: z.ZodOptional<z.ZodString>;
    bio: z.ZodOptional<z.ZodString>;
    specialties: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    pricingChat: z.ZodDefault<z.ZodNumber>;
    pricingVoice: z.ZodDefault<z.ZodNumber>;
    pricingVideo: z.ZodDefault<z.ZodNumber>;
    initialPassword: z.ZodString;
}, "strip", z.ZodTypeAny, {
    email: string;
    fullName: string;
    pricingChat: number;
    pricingVoice: number;
    pricingVideo: number;
    initialPassword: string;
    username?: string | undefined;
    bio?: string | undefined;
    specialties?: string[] | undefined;
}, {
    email: string;
    fullName: string;
    initialPassword: string;
    username?: string | undefined;
    bio?: string | undefined;
    specialties?: string[] | undefined;
    pricingChat?: number | undefined;
    pricingVoice?: number | undefined;
    pricingVideo?: number | undefined;
}>;
export declare const updateReaderAdminSchema: z.ZodObject<{
    fullName: z.ZodOptional<z.ZodString>;
    username: z.ZodOptional<z.ZodString>;
    bio: z.ZodOptional<z.ZodString>;
    specialties: z.ZodOptional<z.ZodArray<z.ZodString, "many">>;
    pricingChat: z.ZodOptional<z.ZodNumber>;
    pricingVoice: z.ZodOptional<z.ZodNumber>;
    pricingVideo: z.ZodOptional<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    username?: string | undefined;
    fullName?: string | undefined;
    bio?: string | undefined;
    specialties?: string[] | undefined;
    pricingChat?: number | undefined;
    pricingVoice?: number | undefined;
    pricingVideo?: number | undefined;
}, {
    username?: string | undefined;
    fullName?: string | undefined;
    bio?: string | undefined;
    specialties?: string[] | undefined;
    pricingChat?: number | undefined;
    pricingVoice?: number | undefined;
    pricingVideo?: number | undefined;
}>;
export declare const manualBalanceAdjustmentSchema: z.ZodObject<{
    userId: z.ZodNumber;
    amount: z.ZodNumber;
    note: z.ZodString;
}, "strip", z.ZodTypeAny, {
    userId: number;
    amount: number;
    note: string;
}, {
    userId: number;
    amount: number;
    note: string;
}>;
export declare const paginationSchema: z.ZodObject<{
    page: z.ZodDefault<z.ZodNumber>;
    limit: z.ZodDefault<z.ZodNumber>;
}, "strip", z.ZodTypeAny, {
    page: number;
    limit: number;
}, {
    page?: number | undefined;
    limit?: number | undefined;
}>;
export declare const readerFiltersSchema: z.ZodObject<{
    online: z.ZodOptional<z.ZodBoolean>;
    specialty: z.ZodOptional<z.ZodString>;
    type: z.ZodOptional<z.ZodEnum<["chat", "voice", "video"]>>;
}, "strip", z.ZodTypeAny, {
    type?: "chat" | "voice" | "video" | undefined;
    online?: boolean | undefined;
    specialty?: string | undefined;
}, {
    type?: "chat" | "voice" | "video" | undefined;
    online?: boolean | undefined;
    specialty?: string | undefined;
}>;
export declare const forumFiltersSchema: z.ZodObject<{
    category: z.ZodOptional<z.ZodEnum<["General", "Readings", "Spiritual Growth", "Ask a Reader", "Announcements"]>>;
}, "strip", z.ZodTypeAny, {
    category?: "General" | "Readings" | "Spiritual Growth" | "Ask a Reader" | "Announcements" | undefined;
}, {
    category?: "General" | "Readings" | "Spiritual Growth" | "Ask a Reader" | "Announcements" | undefined;
}>;
