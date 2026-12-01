import { createElement as h, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ search: '' }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => '/admin',
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { _id: 'me-1', name: 'Admin', email: 'admin@savora.test', role: 'admin' }, loading: false }),
}));
const gate = vi.hoisted(() => ({ ready: true, user: { role: 'admin' } as { role: string } | null }));
vi.mock('@/hooks/useRequireAuth', () => ({ useRequireAuth: () => ({ ready: gate.ready, user: gate.user }) }));

import { ToastProvider } from '@/components/ui';
import AdminGate from '@/features/security/components/AdminGate';
import AdminDashboard, { ADMIN_TABS, parseTab } from '@/features/admin/components/AdminDashboard';
import AdminTabs from '@/features/admin/components/AdminTabs';
import { CartView } from '@/features/admin/components/CartTab';
import { OverviewView } from '@/features/admin/components/OverviewTab';
import RecipesTable from '@/features/admin/components/RecipesTable';
import { ErrorState, Pagination, ResponsiveTable, SkeletonRows } from '@/features/admin/components/shared';
import UsersTable, { lockReason } from '@/features/admin/components/UsersTable';
import { NAV_GROUPS, activeHrefFor } from '@/components/layout/nav-config';
import { cart, EMPTY_CART, overview, recipe, user } from './data';

const noop = () => undefined;
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const count = (html: string, needle: string) => html.split(needle).length - 1;
const withToasts = (el: ReactElement) => h(ToastProvider, null, el);

beforeEach(() => {
  nav.search = '';
  gate.ready = true;
  gate.user = { role: 'admin' };
});

describe('AdminGate copy', () => {
  it('/security renders exactly as before (default area, one text node)', () => {
    gate.user = { role: 'user' };
    const html = renderToStaticMarkup(h(AdminGate, { children: h('p', null, 'secret') }));
    expect(html).toContain('<p class="text-savora-brown-500">You need an administrator account to view the security center.</p>');
    expect(html).toContain('Admins only');
    expect(html).not.toContain('secret');
  });

  it('the admin panel names itself; admins see the children; a pending session shows the spinner', () => {
    gate.user = { role: 'user' };
    expect(renderToStaticMarkup(h(AdminGate, { area: 'admin panel', children: h('p', null, 'secret') }))).toContain('You need an administrator account to view the admin panel.');
    gate.user = { role: 'admin' };
    expect(renderToStaticMarkup(h(AdminGate, { area: 'admin panel', children: h('p', null, 'secret') }))).toContain('secret');
    gate.ready = false;
    const pending = renderToStaticMarkup(h(AdminGate, { children: h('p', null, 'secret') }));
    expect(pending).toContain('role="status"');
    expect(pending).not.toContain('secret');
  });
});

describe('navigation', () => {
  it('has an admin-only Admin group with the panel link, next to the unchanged Security group', () => {
    const admin = NAV_GROUPS.find((g) => g.id === 'admin');
    expect(admin).toMatchObject({ label: 'Admin', adminOnly: true });
    expect(admin?.items).toEqual([expect.objectContaining({ href: '/admin', label: 'Admin Panel' })]);
    expect(NAV_GROUPS.find((g) => g.id === 'security')).toMatchObject({ adminOnly: true, items: [expect.objectContaining({ href: '/security' })] });
    expect(activeHrefFor('/admin', NAV_GROUPS)).toBe('/admin');
    expect(NAV_GROUPS.filter((g) => !g.adminOnly).map((g) => g.id)).not.toContain('admin');
  });
});

describe('Admin dashboard shell', () => {
  it('renders the page, four tabs and the overview skeleton by default', () => {
    const html = renderToStaticMarkup(withToasts(h(AdminDashboard)));
    expect(html).toContain('data-testid="admin-page"');
    expect(html).toContain('>Admin Panel</h1>');
    for (const id of ADMIN_TABS) expect(html).toContain(`data-testid="admin-tab-${id}"`);
    expect(html).toMatch(/data-testid="admin-tab-overview"[^>]*aria-selected="true"|aria-selected="true"[^>]*data-testid="admin-tab-overview"/);
    for (const stat of ['users', 'recipes', 'categories', 'posts']) expect(html).toContain(`data-testid="admin-stat-${stat}"`);
    expect(html).toContain('role="tabpanel"');
  });

  it.each([
    ['tab=users', 'admin-users-search'],
    ['tab=recipes', 'admin-recipe-add'],
    ['tab=cart', 'admin-cart-popular'],
    ['tab=cart', 'admin-cart-trends'],
    ['tab=cart', 'admin-cart-value'],
    ['tab=overview', 'admin-stat-users'],
    ['tab=%3Cscript%3E', 'admin-stat-users'], // junk in ?tab= falls back to the overview
    ['', 'admin-stat-users'],
  ])('?%s shows %s', (search, testId) => {
    nav.search = search;
    expect(renderToStaticMarkup(withToasts(h(AdminDashboard)))).toContain(`data-testid="${testId}"`);
  });

  it('parseTab only accepts the four known tabs', () => {
    expect(ADMIN_TABS).toEqual(['overview', 'users', 'recipes', 'cart']);
    expect(parseTab('cart')).toBe('cart');
    expect(parseTab('users')).toBe('users');
    for (const junk of [null, undefined, '', 'Users', '__proto__', '<script>', 'users&tab=cart']) expect(parseTab(junk)).toBe('overview');
  });

  it('the tab bar is an accessible tablist with one selected tab, arrow-key roving tabindex and test ids', () => {
    const html = renderToStaticMarkup(h(AdminTabs, { tabs: [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }], active: 'b', onChange: noop }));
    expect(html).toContain('role="tablist"');
    expect(count(html, 'role="tab"')).toBe(2);
    expect(count(html, 'aria-selected="true"')).toBe(1);
    expect(html).toContain('data-testid="admin-tab-a"');
    expect(html).toContain('aria-controls="admin-tab-panel-b"');
    expect(html).toMatch(/tabindex="-1"/);
  });
});

describe('Overview', () => {
  it('shows the four totals (en-IN grouping) inside the test ids, the extras and the chart with a text alternative', () => {
    const html = renderToStaticMarkup(h(OverviewView, { data: overview() }));
    expect(html).toContain('data-testid="admin-stat-users">1,234<');
    expect(html).toContain('data-testid="admin-stat-recipes">56<');
    expect(html).toContain('data-testid="admin-stat-categories">6<');
    expect(html).toContain('data-testid="admin-stat-posts">78<');
    expect(html).toContain('Community posts');
    for (const id of ['admins', 'blocked', 'new-users', 'new-recipes', 'likes']) expect(html).toContain(`data-testid="admin-extra-${id}"`);
    expect(html).toContain('role="img" aria-label="Bar chart of recipes per category: Breakfast 8, Lunch 14, Dinner 20, Snack 6, Dessert 5, Beverage 3"');
    expect(html).toContain('<caption>Recipes per category</caption>');
    expect(count(html, 'data-testid="admin-recent-user"')).toBe(1);
    expect(count(html, 'data-testid="admin-recent-recipe"')).toBe(1);
    expect(html).toContain('alt="Dal Tadka"');
  });

  it('while loading: placeholders instead of numbers, no chart', () => {
    const html = renderToStaticMarkup(h(OverviewView, { data: undefined }));
    expect(html).toContain('data-testid="admin-stat-users"><span aria-hidden');
    expect(html).toContain('aria-label="Loading chart"');
    expect(html).not.toContain('admin-chart-categories');
  });

  it('an empty catalogue shows an explanation instead of a flat chart', () => {
    const html = renderToStaticMarkup(h(OverviewView, { data: overview({ recipesByCategory: [{ category: 'Lunch', count: 0 }], recentUsers: [], recentRecipes: [] }) }));
    expect(html).toContain('No recipes yet');
    expect(html).toContain('No users yet.');
  });
});

describe('Users table', () => {
  const rows = [
    user({ id: 'u1', name: 'Plain User', email: 'plain@example.com' }),
    user({ id: 'u2', name: 'Blocked User', email: 'blocked@example.com', blocked: true, lastLoginAt: null }),
    user({ id: 'u3', name: 'Other Admin', email: 'admin2@example.com', role: 'admin' }),
    user({ id: 'me-1', name: 'Me Myself', email: 'me@example.com', role: 'user' }),
  ];

  it('one row per user with the contract test ids, status and role badges, and "Never" for no login', () => {
    const html = renderToStaticMarkup(h(UsersTable, { rows, currentUserId: 'me-1', onToggleBlock: noop, onDelete: noop }));
    expect(count(html, 'data-testid="admin-user-row"')).toBe(4);
    expect(html).toContain('data-email="plain@example.com"');
    expect(count(html, 'data-testid="admin-user-block"')).toBe(4);
    expect(count(html, 'data-testid="admin-user-delete"')).toBe(4);
    expect(html).toContain('>Unblock<');
    expect(html).toContain('data-status="blocked"');
    expect(html).toContain('>Blocked<');
    expect(html).toContain('>Never<');
    expect(html).toContain('>You<');
    expect(html).toContain('<caption class="sr-only">Registered users</caption>');
  });

  it('admin rows and the signed-in admin are locked with an explanation; ordinary users are not', () => {
    const html = renderToStaticMarkup(h(UsersTable, { rows, currentUserId: 'me-1', onToggleBlock: noop, onDelete: noop }));
    expect(count(html, ' disabled=""')).toBe(2 * 2); // block + delete on the two protected rows
    expect(html).toContain('title="Administrator accounts cannot be blocked or deleted here"');
    expect(html).toContain('title="You cannot block or delete your own account"');
    expect(lockReason(rows[0], 'me-1')).toBeNull();
    expect(lockReason(rows[2], 'me-1')).toMatch(/Administrator/);
    expect(lockReason(rows[3], 'me-1')).toMatch(/your own/);
    expect(lockReason(user({ id: 'me-1', role: 'admin' }), 'me-1')).toMatch(/Administrator/); // the admin rule comes first
    expect(lockReason(rows[1], undefined)).toBeNull(); // blocked users can still be unblocked or deleted
  });

  it('a row with a request in flight disables both of its actions', () => {
    const html = renderToStaticMarkup(h(UsersTable, { rows: [rows[0]], busyId: 'u1', onToggleBlock: noop, onDelete: noop }));
    expect(count(html, ' disabled=""')).toBe(2);
  });

  it('is ONE markup that reflows (table from lg, stacked cards below), so nothing can overflow a phone and ids never duplicate', () => {
    const html = renderToStaticMarkup(h(UsersTable, { rows: [rows[0]], onToggleBlock: noop, onDelete: noop }));
    expect(html).toContain('lg:table');
    expect(html).toContain('before:content-[attr(data-label)]');
    expect(html).toContain('data-label="Email"');
    expect(count(html, '<table')).toBe(1);
  });
});

describe('Recipes table', () => {
  it('shows thumbnail, title, category, author, likes / comments, date and the edit / delete test ids', () => {
    const html = renderToStaticMarkup(h(RecipesTable, { rows: [recipe(), recipe({ id: 'r2', title: 'Chai', source: 'ai' })], onEdit: noop, onDelete: noop }));
    expect(count(html, 'data-testid="admin-recipe-row"')).toBe(2);
    expect(html).toContain('data-title="Dal Tadka"');
    expect(html).toContain('alt="Dal Tadka"');
    expect(count(html, 'data-testid="admin-recipe-edit"')).toBe(2);
    expect(count(html, 'data-testid="admin-recipe-delete"')).toBe(2);
    expect(html).toContain('>Dinner<');
    expect(html).toContain('Asha Rao');
    expect(html).toMatch(/12\s*<\/span>/);
    expect(html).toContain('>AI<');
  });
});

describe('shared building blocks', () => {
  it('ErrorState is an alert with a Retry button (only when a handler is given)', () => {
    const html = renderToStaticMarkup(h(ErrorState, { message: 'Network down', onRetry: noop }));
    expect(html).toContain('role="alert"');
    expect(html).toContain('Network down');
    expect(html).toContain('data-testid="admin-retry"');
    expect(renderToStaticMarkup(h(ErrorState, { message: 'x' }))).not.toContain('admin-retry');
  });

  it('SkeletonRows is announced once', () => {
    const html = renderToStaticMarkup(h(SkeletonRows, { rows: 3, label: 'Loading users' }));
    expect(count(html, 'role="status"')).toBe(1);
    expect(html).toContain('aria-label="Loading users"');
  });

  it('Pagination shows the page, total and disables Prev / Next at the ends', () => {
    const first = renderToStaticMarkup(h(Pagination, { page: 1, pages: 3, total: 25, onPage: noop }));
    expect(text(first)).toContain('Page 1 of 3 - 25 total');
    expect(first).toMatch(/aria-label="Previous page"[^>]*disabled|disabled=""[^>]*aria-label="Previous page"/);
    const last = renderToStaticMarkup(h(Pagination, { page: 3, pages: 3, total: 25, onPage: noop }));
    expect(last).toMatch(/aria-label="Next page"[^>]*disabled|disabled=""[^>]*aria-label="Next page"/);
    expect(text(renderToStaticMarkup(h(Pagination, { page: 1, pages: 0, total: 0, onPage: noop })))).toContain('Page 1 of 1 - 0 total');
  });

  it('ResponsiveTable labels every cell for the stacked layout and hides header text from sighted users only when asked', () => {
    const html = renderToStaticMarkup(
      h(ResponsiveTable<{ id: string; v: string }>, {
        caption: 'Demo',
        rows: [{ id: '1', v: 'x' }],
        rowKey: (r) => r.id,
        columns: [{ id: 'v', header: 'Value', render: (r) => r.v }, { id: 'a', header: 'Actions', srOnlyHeader: true, noLabel: true, render: () => 'go' }],
      })
    );
    expect(html).toContain('data-label="Value"');
    expect(html).toContain('<span class="sr-only">Actions</span>');
    expect(html).toContain('before:hidden');
  });
});

describe('Cart analytics', () => {
  it('renders the three sections with their test ids, INR formatting and text alternatives for the charts', () => {
    const html = renderToStaticMarkup(h(CartView, { data: cart(), days: 30 }));
    for (const id of ['admin-cart-popular', 'admin-cart-trends', 'admin-cart-value']) expect(count(html, `data-testid="${id}"`)).toBe(1);
    // popular items: ranked list + chart
    expect(count(html, 'data-testid="admin-cart-popular-item"')).toBe(2);
    expect(html).toContain('40 added');
    expect(html).toContain('12 shoppers');
    expect(html).toContain('1 shopper<'); // singular
    expect(html).toContain('alt="Basmati Rice"');
    expect(html).toContain('aria-label="Horizontal bar chart of the most added cart items: Basmati Rice 40 added, 25 purchased; Paneer 22 added, 10 purchased"');
    // trends: totals + chart label
    expect(html).toContain('62 added');
    expect(html).toContain('35 purchased');
    expect(html).toContain('4 removed');
    expect(html).toContain('aria-label="Area chart of cart activity per day over 3 days: 62 units added, 35 purchased, 4 removed"');
    // cart value: rupee sign and Indian digit grouping
    expect(html).toContain('data-testid="admin-cart-active">3<');
    expect(html).toContain('data-testid="admin-cart-total">₹1,25,000<');
    expect(html).toContain('data-testid="admin-cart-average">₹41,666.67<');
    expect(html).toContain('data-testid="admin-cart-largest">₹99,999.50<');
    expect(count(html, 'data-testid="admin-cart-row"')).toBe(1);
    expect(html).toContain('Biggest carts');
    expect(html).toContain('<caption>Cart activity per day</caption>');
  });

  it('with no data yet every section explains when numbers will appear', () => {
    const html = renderToStaticMarkup(h(CartView, { data: EMPTY_CART, days: 7 }));
    for (const id of ['admin-cart-popular', 'admin-cart-trends', 'admin-cart-value']) expect(html).toContain(`data-testid="${id}"`);
    expect(count(html, 'once signed-in shoppers start adding items')).toBe(3);
    expect(html).toContain('No cart activity yet');
    expect(html).toContain('No shopping activity in this window');
    expect(html).toContain('No open carts');
    expect(html).toContain('data-testid="admin-cart-total">₹0<');
  });

  it('while loading the three sections are still on the page as placeholders', () => {
    const html = renderToStaticMarkup(h(CartView, { data: undefined, days: 30 }));
    for (const id of ['admin-cart-popular', 'admin-cart-trends', 'admin-cart-value']) expect(html).toContain(`data-testid="${id}"`);
    expect(count(html, 'aria-busy="true"')).toBe(3);
  });
});
