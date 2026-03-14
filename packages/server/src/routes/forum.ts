import { Router } from 'express';
import { db } from '../db/index.js';
import { users, forumPosts, forumComments, forumFlags } from '@soulseer/shared';
import { eq, and, desc, sql } from 'drizzle-orm';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { createError } from '../middleware/errorHandler.js';
import { createPostSchema, createCommentSchema, flagContentSchema, paginationSchema, forumFiltersSchema } from '@soulseer/shared';

const router = Router();

// GET /api/forum/posts - Public paginated post list
router.get('/posts', async (req, res, next) => {
  try {
    const filters = forumFiltersSchema.parse(req.query);
    const page = Math.max(1, parseInt(req.query.page as string) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit as string) || 10));
    const offset = (page - 1) * limit;

    // Build query conditions
    let conditions = eq(forumPosts.isDeleted, false);

    if (filters.category) {
      conditions = and(conditions, eq(forumPosts.category, filters.category)) as ReturnType<typeof and>;
    }

    // Get posts with comment count
    const posts = await db
      .select({
        id: forumPosts.id,
        userId: forumPosts.userId,
        title: forumPosts.title,
        content: forumPosts.content,
        category: forumPosts.category,
        flagCount: forumPosts.flagCount,
        createdAt: forumPosts.createdAt,
        updatedAt: forumPosts.updatedAt,
        authorName: users.username,
        authorFullName: users.fullName,
        commentCount: sql<number>`(SELECT count(*)::int FROM ${forumComments} WHERE ${forumComments.postId} = ${forumPosts.id} AND ${forumComments.isDeleted} = false)`,
      })
      .from(forumPosts)
      .innerJoin(users, eq(forumPosts.userId, users.id))
      .where(conditions)
      .orderBy(desc(forumPosts.createdAt))
      .limit(limit)
      .offset(offset);

    // Get total count
    const countResult = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(forumPosts)
      .where(conditions);

    const total = countResult[0]?.count || 0;

    res.json({
      success: true,
      data: {
        posts: posts.map(p => ({
          ...p,
          authorDisplayName: p.authorFullName || p.authorName || 'Anonymous',
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        },
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/forum/posts - Create post (authenticated)
router.post('/posts', requireAuth, async (req, res, next) => {
  try {
    const validated = createPostSchema.parse(req.body);
    const userId = req.userId!;

    // Check if Announcements category (admin only)
    if (validated.category === 'Announcements' && req.userRole !== 'admin') {
      throw createError('Only admins can create announcements', 403);
    }

    const [post] = await db
      .insert(forumPosts)
      .values({
        userId,
        title: validated.title,
        content: validated.content,
        category: validated.category,
      })
      .returning();

    res.status(201).json({
      success: true,
      data: post,
    });
  } catch (error) {
    next(error);
  }
});

// GET /api/forum/posts/:id - Single post with comments (public)
router.get('/posts/:id', async (req, res, next) => {
  try {
    const postId = parseInt(req.params.id);

    if (isNaN(postId)) {
      throw createError('Invalid post ID', 400);
    }

    // Get post
    const [post] = await db
      .select({
        id: forumPosts.id,
        userId: forumPosts.userId,
        title: forumPosts.title,
        content: forumPosts.content,
        category: forumPosts.category,
        flagCount: forumPosts.flagCount,
        createdAt: forumPosts.createdAt,
        updatedAt: forumPosts.updatedAt,
        authorName: users.username,
        authorFullName: users.fullName,
        authorImage: users.profileImage,
      })
      .from(forumPosts)
      .innerJoin(users, eq(forumPosts.userId, users.id))
      .where(and(
        eq(forumPosts.id, postId),
        eq(forumPosts.isDeleted, false)
      ))
      .limit(1);

    if (!post) {
      throw createError('Post not found', 404);
    }

    // Get comments
    const comments = await db
      .select({
        id: forumComments.id,
        userId: forumComments.userId,
        content: forumComments.content,
        createdAt: forumComments.createdAt,
        authorName: users.username,
        authorFullName: users.fullName,
      })
      .from(forumComments)
      .innerJoin(users, eq(forumComments.userId, users.id))
      .where(and(
        eq(forumComments.postId, postId),
        eq(forumComments.isDeleted, false)
      ))
      .orderBy(forumComments.createdAt);

    res.json({
      success: true,
      data: {
        post: {
          ...post,
          authorDisplayName: post.authorFullName || post.authorName || 'Anonymous',
        },
        comments: comments.map(c => ({
          ...c,
          authorDisplayName: c.authorFullName || c.authorName || 'Anonymous',
        })),
      },
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/forum/posts/:id/comments - Add comment (authenticated)
router.post('/posts/:id/comments', requireAuth, async (req, res, next) => {
  try {
    const postId = parseInt(req.params.id);
    const userId = req.userId!;
    const validated = createCommentSchema.parse(req.body);

    if (isNaN(postId)) {
      throw createError('Invalid post ID', 400);
    }

    // Verify post exists and is not deleted
    const [post] = await db
      .select({ id: forumPosts.id, isDeleted: forumPosts.isDeleted })
      .from(forumPosts)
      .where(eq(forumPosts.id, postId))
      .limit(1);

    if (!post || post.isDeleted) {
      throw createError('Post not found', 404);
    }

    const [comment] = await db
      .insert(forumComments)
      .values({
        postId,
        userId,
        content: validated.content,
      })
      .returning();

    res.status(201).json({
      success: true,
      data: comment,
    });
  } catch (error) {
    next(error);
  }
});

// POST /api/forum/posts/:id/flag - Flag post (authenticated)
router.post('/posts/:id/flag', requireAuth, async (req, res, next) => {
  try {
    const postId = parseInt(req.params.id);
    const reporterId = req.userId!;
    const validated = flagContentSchema.parse(req.body);

    if (isNaN(postId)) {
      throw createError('Invalid post ID', 400);
    }

    // Create flag
    await db.insert(forumFlags).values({
      postId,
      reporterId,
      reason: validated.reason,
    });

    // Increment post flag count
    await db
      .update(forumPosts)
      .set({
        flagCount: sql`${forumPosts.flagCount} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(forumPosts.id, postId));

    res.json({
      success: true,
      message: 'Content flagged for review',
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/forum/posts/:id - Delete post (admin only)
router.delete('/posts/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const postId = parseInt(req.params.id);
    const adminId = req.userId!;

    if (isNaN(postId)) {
      throw createError('Invalid post ID', 400);
    }

    await db
      .update(forumPosts)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: adminId,
        updatedAt: new Date(),
      })
      .where(eq(forumPosts.id, postId));

    res.json({
      success: true,
      message: 'Post deleted',
    });
  } catch (error) {
    next(error);
  }
});

// DELETE /api/forum/comments/:id - Delete comment (admin only)
router.delete('/comments/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const commentId = parseInt(req.params.id);
    const adminId = req.userId!;

    if (isNaN(commentId)) {
      throw createError('Invalid comment ID', 400);
    }

    await db
      .update(forumComments)
      .set({
        isDeleted: true,
        deletedAt: new Date(),
        deletedBy: adminId,
        updatedAt: new Date(),
      })
      .where(eq(forumComments.id, commentId));

    res.json({
      success: true,
      message: 'Comment deleted',
    });
  } catch (error) {
    next(error);
  }
});

export { router as forumRouter };
