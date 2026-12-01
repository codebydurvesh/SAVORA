import type {
  AdminOverview,
  AdminRecipeDetail,
  AdminRecipeRow,
  AdminUserRow,
  CartAnalytics,
} from '@/features/admin/types';

/** Sample API payloads for the admin UI tests (shapes from the frozen contract in src/features/admin/types.ts). */

export const IMG = 'https://images.pexels.com/photos/1640777/pexels-photo-1640777.jpeg?auto=compress&cs=tinysrgb&w=800';

export function user(over: Partial<AdminUserRow> = {}): AdminUserRow {
  return {
    id: '65f0000000000000000000a1',
    name: 'Asha Rao',
    email: 'asha@example.com',
    role: 'user',
    blocked: false,
    blockedAt: null,
    createdAt: '2026-11-20T08:30:00.000Z',
    lastLoginAt: '2026-11-28T18:05:00.000Z',
    recipeCount: 3,
    ...over,
  };
}

export function recipe(over: Partial<AdminRecipeRow> = {}): AdminRecipeRow {
  return {
    id: '65f0000000000000000000b1',
    title: 'Dal Tadka',
    description: 'Yellow lentils with a smoky tempering',
    imageUrl: IMG,
    category: 'Dinner',
    dietType: 'Balanced',
    difficulty: 'Easy',
    cuisine: 'Indian',
    source: 'user',
    authorId: '65f0000000000000000000a1',
    authorName: 'Asha Rao',
    likeCount: 12,
    commentCount: 4,
    createdAt: '2026-11-25T10:00:00.000Z',
    ...over,
  };
}

export function recipeDetail(over: Partial<AdminRecipeDetail> = {}): AdminRecipeDetail {
  return {
    ...recipe(),
    ingredients: [
      { name: 'Toor dal', quantity: '1 cup' },
      { name: 'Ghee', quantity: '2 tbsp' },
    ],
    steps: [
      { stepNumber: 2, instruction: 'Temper with cumin and garlic' },
      { stepNumber: 1, instruction: 'Pressure cook the dal' },
    ],
    prepTime: 10,
    cookTime: 25,
    servings: 4,
    tags: ['comfort', 'protein'],
    ...over,
  };
}

export function overview(over: Partial<AdminOverview> = {}): AdminOverview {
  return {
    totals: { users: 1234, recipes: 56, categories: 6, posts: 78 },
    recipesByCategory: [
      { category: 'Breakfast', count: 8 },
      { category: 'Lunch', count: 14 },
      { category: 'Dinner', count: 20 },
      { category: 'Snack', count: 6 },
      { category: 'Dessert', count: 5 },
      { category: 'Beverage', count: 3 },
    ],
    extras: { admins: 2, blockedUsers: 1, newUsersLast7d: 9, newRecipesLast7d: 4, likes: 321 },
    recentUsers: [user()],
    recentRecipes: [recipe()],
    ...over,
  };
}

export function cart(over: Partial<CartAnalytics> = {}): CartAnalytics {
  return {
    days: 30,
    popularItems: [
      { ingredientId: 'i1', name: 'Basmati Rice', imageUrl: IMG, category: 'Grains', added: 40, purchased: 25, removed: 3, users: 12 },
      { ingredientId: 'i2', name: 'Paneer', imageUrl: IMG, category: 'Dairy', added: 22, purchased: 10, removed: 1, users: 1 },
    ],
    trends: {
      totals: { added: 62, purchased: 35, removed: 4 },
      daily: [
        { date: '2026-11-29', added: 10, purchased: 5, removed: 1 },
        { date: '2026-11-30', added: 0, purchased: 0, removed: 0 },
        { date: '2026-12-01', added: 52, purchased: 30, removed: 3 },
      ],
    },
    cartValue: {
      activeCarts: 3,
      totalValue: 125000,
      averageValue: 41666.67,
      largestValue: 99999.5,
      topCarts: [{ userId: 'u1', userName: 'Asha Rao', itemCount: 7, value: 99999.5, updatedAt: '2026-11-30T12:00:00.000Z' }],
    },
    ...over,
  };
}

export const EMPTY_CART: CartAnalytics = {
  days: 7,
  popularItems: [],
  trends: { totals: { added: 0, purchased: 0, removed: 0 }, daily: [{ date: '2026-12-01', added: 0, purchased: 0, removed: 0 }] },
  cartValue: { activeCarts: 0, totalValue: 0, averageValue: 0, largestValue: 0, topCarts: [] },
};
