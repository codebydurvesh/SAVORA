/**
 * Admin panel contract: the JSON shapes returned by `/api/admin/**` (inside the usual `{ success, data }` envelope) and
 * the cart-tracking payloads sent by the storefront. The server routes and the admin UI are built against THIS file.
 * Dates travel as ISO strings. Every route below requires `auth: 'admin'` (apiHandler) - the UI gate is cosmetic.
 *
 *  GET    /api/admin/overview                       -> AdminOverview
 *  GET    /api/admin/users?search&status&page&limit -> AdminUserList
 *  PATCH  /api/admin/users/:id        { blocked }   -> { user: AdminUserRow }
 *  DELETE /api/admin/users/:id                      -> {}            (cascade via account-delete)
 *  GET    /api/admin/recipes?search&category&page&limit -> AdminRecipeList
 *  POST   /api/admin/recipes          multipart     -> { recipe: AdminRecipeRow }   (201)
 *  GET    /api/admin/recipes/:id                    -> { recipe: AdminRecipeDetail }
 *  PUT    /api/admin/recipes/:id      multipart     -> { recipe: AdminRecipeRow }
 *  DELETE /api/admin/recipes/:id                    -> {}
 *  GET    /api/admin/cart-analytics?days=30         -> CartAnalytics
 *
 *  POST   /api/cart/track  (any signed-in user)     body CartTrackBody -> { recorded: number }
 */

export interface Paginated<T> {
  items: T[];
  pagination: { page: number; limit: number; total: number; pages: number };
}

// ---------------------------------------------------------------------------------------------------------------- overview

export interface AdminOverview {
  totals: {
    users: number;
    recipes: number;
    /** recipe categories that currently hold at least one recipe */
    categories: number;
    /** community posts = recipe comments */
    posts: number;
  };
  /** recipes per category (every category in RECIPE_CATEGORIES, zero-filled) */
  recipesByCategory: Array<{ category: string; count: number }>;
  /** extra context for the overview cards */
  extras: { admins: number; blockedUsers: number; newUsersLast7d: number; newRecipesLast7d: number; likes: number };
  recentUsers: AdminUserRow[]; // newest 5
  recentRecipes: AdminRecipeRow[]; // newest 5
}

// ------------------------------------------------------------------------------------------------------------------- users

export interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
  blocked: boolean;
  blockedAt: string | null;
  createdAt: string;
  lastLoginAt: string | null;
  recipeCount: number;
}

export type AdminUserList = Paginated<AdminUserRow>;

// ----------------------------------------------------------------------------------------------------------------- recipes

export interface AdminRecipeRow {
  id: string;
  title: string;
  description: string;
  imageUrl: string;
  category: string;
  dietType: string;
  difficulty: string;
  cuisine: string | null;
  source: string;
  authorId: string;
  authorName: string;
  likeCount: number;
  commentCount: number;
  createdAt: string;
}

export interface AdminRecipeDetail extends AdminRecipeRow {
  ingredients: Array<{ name: string; quantity: string }>;
  steps: Array<{ stepNumber: number; instruction: string }>;
  prepTime: number;
  cookTime: number;
  servings: number;
  tags: string[];
}

export type AdminRecipeList = Paginated<AdminRecipeRow>;

// -------------------------------------------------------------------------------------------------------- cart analytics

export const CART_ACTIONS = ['add', 'remove', 'purchase'] as const;
export type CartAction = (typeof CART_ACTIONS)[number];

/** One storefront cart event. The server IGNORES any client price and re-reads it from the Ingredient collection. */
export interface CartTrackEvent {
  ingredientId: string;
  action: CartAction;
  /** units added / removed / purchased, 1..999 */
  quantity: number;
}

/** What the storefront sends: the events since the last flush + the whole current cart (for the cart-value snapshot). */
export interface CartTrackBody {
  events: CartTrackEvent[]; // 0..50
  cart: Array<{ ingredientId: string; quantity: number }>; // 0..100; replaces the user's stored snapshot
}

export interface PopularCartItem {
  ingredientId: string;
  name: string;
  imageUrl: string;
  category: string;
  /** units added in the window (add events) */
  added: number;
  purchased: number;
  removed: number;
  /** distinct users who added it */
  users: number;
}

export interface CartTrendPoint {
  /** `YYYY-MM-DD` (UTC), zero-filled for every day of the window */
  date: string;
  added: number;
  purchased: number;
  removed: number;
}

export interface CartValueRow {
  userId: string;
  userName: string;
  itemCount: number;
  /** subtotal + GST, INR */
  value: number;
  updatedAt: string;
}

export interface CartAnalytics {
  days: number;
  /** most frequently added items, best first (max 10) */
  popularItems: PopularCartItem[];
  trends: {
    totals: { added: number; purchased: number; removed: number };
    daily: CartTrendPoint[];
  };
  cartValue: {
    /** carts that currently hold at least one item */
    activeCarts: number;
    /** sum of every active cart (subtotal + GST, INR) */
    totalValue: number;
    averageValue: number;
    largestValue: number;
    /** biggest active carts, best first (max 10) */
    topCarts: CartValueRow[];
  };
}
