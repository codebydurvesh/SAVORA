import {
  Apple,
  BookOpen,
  CalendarDays,
  ChefHat,
  Compass,
  LayoutDashboard,
  ListChecks,
  MessageCircle,
  PlusCircle,
  Refrigerator,
  Repeat,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  UserCog,
  type LucideIcon,
} from 'lucide-react';

export interface NavLinkItem {
  href: string;
  label: string;
  description?: string;
  icon: LucideIcon;
}

export interface NavGroup {
  id: string;
  label: string;
  items: NavLinkItem[];
  /** only shown to admins */
  adminOnly?: boolean;
}

/** Grouped navigation (ARCHITECTURE section 6). Feature agents never edit this - every feature route is linked already. */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'recipes',
    label: 'Recipes',
    items: [
      { href: '/recipes', label: 'Browse', description: 'Every recipe in one place', icon: BookOpen },
      { href: '/discover', label: 'Discover (AI)', description: 'Picks tuned to your taste', icon: Compass },
      { href: '/recipes/create', label: 'Create', description: 'Share your own recipe', icon: PlusCircle },
    ],
  },
  {
    id: 'plan',
    label: 'Plan',
    items: [
      { href: '/meal-planner', label: 'Meal Planner', description: 'Plan your week', icon: CalendarDays },
      { href: '/shopping-list', label: 'Shopping List', description: 'Smart lists by aisle', icon: ListChecks },
      { href: '/pantry', label: 'Pantry', description: 'Cook before it expires', icon: Refrigerator },
    ],
  },
  {
    id: 'smart',
    label: 'Smart Tools',
    items: [
      { href: '/nutrition', label: 'Nutrition', description: 'Track what you eat', icon: Apple },
      { href: '/substitutions', label: 'Substitutions', description: 'Swap any ingredient', icon: Repeat },
      { href: '/dietary', label: 'Dietary Profile', description: 'Diet, allergies, goals', icon: UserCog },
      { href: '/assistant', label: 'Cooking Assistant', description: 'Chat while you cook', icon: MessageCircle },
    ],
  },
  {
    id: 'shop',
    label: 'Shop',
    items: [
      { href: '/shopping', label: 'Store', description: 'Fresh ingredients', icon: ShoppingBag },
      { href: '/cart', label: 'Cart', description: 'Review your order', icon: ShoppingCart },
    ],
  },
  {
    id: 'admin',
    label: 'Admin',
    adminOnly: true,
    items: [{ href: '/admin', label: 'Admin Panel', description: 'Users, recipes and cart insights', icon: LayoutDashboard }],
  },
  {
    id: 'security',
    label: 'Security',
    adminOnly: true,
    items: [{ href: '/security', label: 'Security Center', description: 'Audit log and attack simulator', icon: ShieldCheck }],
  },
];

export const BRAND_ICONS = { ChefHat, Sparkles };

/** The link that best matches the current path (longest matching prefix). */
export function activeHrefFor(pathname: string, groups: NavGroup[]): string | null {
  let best: string | null = null;
  for (const g of groups) {
    for (const item of g.items) {
      const match = pathname === item.href || pathname.startsWith(`${item.href}/`);
      if (match && (!best || item.href.length > best.length)) best = item.href;
    }
  }
  return best;
}
