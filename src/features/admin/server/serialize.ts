import type { AdminRecipeDetail, AdminRecipeRow, AdminUserRow } from '@/features/admin/types';

/**
 * Lean documents -> the admin contract (`@/features/admin/types`). Every DTO field is built by hand: a document is never
 * spread into a response, so a password hash / refresh hash / future private field can never leak by accident.
 * Lean documents have no virtuals and no schema defaults, hence the explicit fallbacks (legacy users have no `blocked`).
 */

type IdLike = { toString(): string };
type DateLike = Date | string | null | undefined;

function iso(value: DateLike): string | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export interface UserRowSource {
  _id: IdLike;
  name?: string;
  email?: string;
  role?: string;
  blocked?: boolean;
  blockedAt?: DateLike;
  createdAt?: DateLike;
  security?: { lastLoginAt?: DateLike } | null;
}

export function toAdminUserRow(doc: UserRowSource, recipeCount: number): AdminUserRow {
  return {
    id: String(doc._id),
    name: doc.name ?? '',
    email: doc.email ?? '',
    role: doc.role === 'admin' ? 'admin' : 'user',
    blocked: doc.blocked === true,
    blockedAt: doc.blocked === true ? iso(doc.blockedAt) : null,
    createdAt: iso(doc.createdAt) ?? new Date(0).toISOString(),
    lastLoginAt: iso(doc.security?.lastLoginAt),
    recipeCount,
  };
}

/** What the recipe aggregation pipeline in `recipes.ts` projects (counts are computed server-side, no big arrays). */
export interface RecipeRowSource {
  _id: IdLike;
  title?: string;
  description?: string;
  imageUrl?: string | null;
  category?: string;
  dietType?: string;
  difficulty?: string;
  cuisine?: string | null;
  source?: string;
  author?: IdLike | null;
  createdAt?: DateLike;
  likeCount?: number;
  commentCount?: number;
}

export interface RecipeDetailSource extends RecipeRowSource {
  ingredients?: Array<{ name?: string; quantity?: string }> | null;
  steps?: Array<{ stepNumber?: number; instruction?: string }> | null;
  prepTime?: number;
  cookTime?: number;
  servings?: number;
  tags?: string[] | null;
}

/** Shown when the author account no longer exists (deleting a user also deletes their recipes, so this is a safety net). */
export const UNKNOWN_AUTHOR = 'Unknown author';

export function toAdminRecipeRow(doc: RecipeRowSource, authorName: string | undefined): AdminRecipeRow {
  return {
    id: String(doc._id),
    title: doc.title ?? '',
    description: doc.description ?? '',
    imageUrl: doc.imageUrl ?? '',
    category: doc.category ?? '',
    dietType: doc.dietType ?? '',
    difficulty: doc.difficulty ?? '',
    cuisine: doc.cuisine ? doc.cuisine : null,
    source: doc.source ?? 'user',
    authorId: doc.author ? String(doc.author) : '',
    authorName: authorName ?? UNKNOWN_AUTHOR,
    likeCount: doc.likeCount ?? 0,
    commentCount: doc.commentCount ?? 0,
    createdAt: iso(doc.createdAt) ?? new Date(0).toISOString(),
  };
}

export function toAdminRecipeDetail(doc: RecipeDetailSource, authorName: string | undefined): AdminRecipeDetail {
  return {
    ...toAdminRecipeRow(doc, authorName),
    ingredients: (doc.ingredients ?? []).map((i) => ({ name: i.name ?? '', quantity: i.quantity ?? '' })),
    steps: (doc.steps ?? []).map((s, idx) => ({ stepNumber: s.stepNumber ?? idx + 1, instruction: s.instruction ?? '' })),
    prepTime: doc.prepTime ?? 0,
    cookTime: doc.cookTime ?? 0,
    servings: doc.servings ?? 1,
    tags: [...(doc.tags ?? [])],
  };
}

export function paginationOf(total: number, page: number, limit: number): { page: number; limit: number; total: number; pages: number } {
  return { page, limit, total, pages: Math.ceil(total / limit) };
}
