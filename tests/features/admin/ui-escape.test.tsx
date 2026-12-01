import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { FALLBACK_IMAGE } from '@/components/ui';
import ConfirmDeleteModal from '@/features/admin/components/ConfirmDeleteModal';
import { CartView } from '@/features/admin/components/CartTab';
import { OverviewView } from '@/features/admin/components/OverviewTab';
import RecipeForm from '@/features/admin/components/RecipeForm';
import RecipesTable from '@/features/admin/components/RecipesTable';
import { ErrorState } from '@/features/admin/components/shared';
import UsersTable from '@/features/admin/components/UsersTable';
import { valuesFromDetail } from '@/features/admin/lib/recipe-form';
import { cart, IMG, overview, recipe, recipeDetail, user } from './data';

/**
 * Second-order XSS: every string the admin panel shows (names, e-mails, titles, descriptions, ingredient names, item names)
 * was typed by an untrusted user. These tests feed hostile markup through every component and prove it is rendered as inert
 * text: only `&lt;` escaped copies appear, no live <script>, no <img src=x>, no event-handler attribute, no javascript: URL.
 */

const IMG_PAYLOAD = '<img src=x onerror=alert(1)>';
const SCRIPT_PAYLOAD = '<script>alert(1)</script>';
const SVG_PAYLOAD = '<svg onload=alert(1)>';
const ESCAPED_IMG = '&lt;img src=x onerror=alert(1)&gt;';
const ESCAPED_SCRIPT = '&lt;script&gt;alert(1)&lt;/script&gt;';

function expectInert(html: string) {
  expect(html).not.toMatch(/<script/i);
  expect(html).not.toContain('<img src=x');
  expect(html).not.toContain('<img src="x"');
  expect(html).not.toMatch(/<svg[^>]*\son[a-z]+=/i); // (lucide icons are legitimate <svg> elements; none may carry a handler)
  expect(html).not.toMatch(/<iframe/i);
  expect(html).not.toMatch(/src="javascript:/i);
  expect(html).not.toMatch(/href="javascript:/i);
  // no tag carries an inline event handler (attribute VALUES are blanked first: escaped payloads inside alt/title are fine)
  for (const tag of html.match(/<[a-z][^>]*>/gi) ?? []) {
    const withoutValues = tag.replace(/"[^"]*"/g, '""');
    expect(withoutValues, tag).not.toMatch(/\son[a-z]+\s*=/i);
  }
}

describe('hostile strings in the Users table', () => {
  const rows = [
    user({ id: 'a1', name: IMG_PAYLOAD, email: SCRIPT_PAYLOAD }),
    user({ id: 'a2', name: SVG_PAYLOAD, email: `"><${'img'} src=x onerror=alert(2)>@evil.example` }),
  ];

  it('names and e-mails are escaped text, in text nodes, titles, aria-labels and data attributes', () => {
    const html = renderToStaticMarkup(h(UsersTable, { rows, currentUserId: 'someone-else', onToggleBlock: () => undefined, onDelete: () => undefined }));
    expectInert(html);
    expect(html).toContain(ESCAPED_IMG);
    expect(html).toContain(ESCAPED_SCRIPT);
    expect(html).toContain(`data-email="${ESCAPED_SCRIPT}"`);
    expect(html).toContain('aria-label="Block &lt;img src=x onerror=alert(1)&gt;"');
    expect(html.match(/data-testid="admin-user-row"/g)).toHaveLength(2); // exactly one element per row (no desktop + mobile duplicates)
  });
});

describe('hostile strings in the Recipes table', () => {
  it('titles, authors and image URLs are inert: text, alt, data-title; a javascript: image URL never reaches src', () => {
    const rows = [
      recipe({ id: 'r1', title: IMG_PAYLOAD, authorName: SCRIPT_PAYLOAD, imageUrl: 'javascript:alert(1)' }),
      recipe({ id: 'r2', title: SVG_PAYLOAD, authorName: 'x', imageUrl: 'x" onerror="alert(1)' }),
      recipe({ id: 'r3', title: 'Fine', authorName: 'y', imageUrl: 'data:text/html,<script>alert(1)</script>' }),
    ];
    const html = renderToStaticMarkup(h(RecipesTable, { rows, onEdit: () => undefined, onDelete: () => undefined }));
    expectInert(html);
    expect(html).toContain(ESCAPED_IMG);
    expect(html).toContain(ESCAPED_SCRIPT);
    expect(html).toContain(`alt="${ESCAPED_IMG}"`);
    expect(html).toContain(`data-title="${ESCAPED_IMG}"`);
    // every thumbnail fell back to SmartImage's own default image
    const srcs = [...html.matchAll(/<img\b[^>]*\bsrc="([^"]*)"/g)].map((m) => m[1]);
    expect(srcs).toHaveLength(3);
    for (const src of srcs) expect(src).toBe(FALLBACK_IMAGE);
  });

  it('an https image URL passes through unchanged', () => {
    const html = renderToStaticMarkup(h(RecipesTable, { rows: [recipe()], onEdit: () => undefined, onDelete: () => undefined }));
    expect(html).toContain(`src="${IMG.replace(/&/g, '&amp;')}"`);
    expect(html).toContain('alt="Dal Tadka"');
  });
});

describe('hostile strings on the Overview and Cart tabs', () => {
  it('recent users / recipes and the category chart text alternatives are escaped', () => {
    const html = renderToStaticMarkup(
      h(OverviewView, {
        data: overview({
          recentUsers: [user({ name: IMG_PAYLOAD, email: SCRIPT_PAYLOAD })],
          recentRecipes: [recipe({ title: SCRIPT_PAYLOAD, authorName: IMG_PAYLOAD, imageUrl: 'javascript:alert(1)' })],
          recipesByCategory: [{ category: IMG_PAYLOAD, count: 3 }],
        }),
      })
    );
    expectInert(html);
    expect(html).toContain(ESCAPED_IMG);
    expect(html).toContain(ESCAPED_SCRIPT);
    expect(html).toContain('aria-label="Bar chart of recipes per category: &lt;img src=x onerror=alert(1)&gt; 3"');
  });

  it('popular item names, categories and shopper names are escaped', () => {
    const data = cart();
    data.popularItems[0] = { ...data.popularItems[0], name: IMG_PAYLOAD, category: SCRIPT_PAYLOAD, imageUrl: 'javascript:alert(1)' };
    data.cartValue.topCarts[0] = { ...data.cartValue.topCarts[0], userName: SCRIPT_PAYLOAD };
    const html = renderToStaticMarkup(h(CartView, { data, days: 30 }));
    expectInert(html);
    expect(html).toContain(ESCAPED_IMG);
    expect(html).toContain(ESCAPED_SCRIPT);
  });
});

describe('hostile strings in dialogs, the form and error banners', () => {
  it('the delete confirmation names the subject as text', () => {
    const html = renderToStaticMarkup(
      h(ConfirmDeleteModal, { open: true, title: 'Delete this user?', subject: `${IMG_PAYLOAD} (${SCRIPT_PAYLOAD})`, confirmLabel: 'Delete user', onCancel: () => undefined, onConfirm: () => undefined, children: h('p', null, 'Everything goes.') })
    );
    expectInert(html);
    expect(html).toContain(`${ESCAPED_IMG} (${ESCAPED_SCRIPT})`);
    expect(html).toContain('data-testid="admin-confirm-delete"');
  });

  it('the edit form pre-fills hostile recipe data as input values, never as markup', () => {
    const detail = recipeDetail({
      title: IMG_PAYLOAD,
      description: `${SCRIPT_PAYLOAD}</textarea><img src=x onerror=alert(3)>`,
      cuisine: SVG_PAYLOAD,
      tags: [IMG_PAYLOAD],
      ingredients: [{ name: IMG_PAYLOAD, quantity: SCRIPT_PAYLOAD }],
      steps: [{ stepNumber: 1, instruction: `</textarea>${SCRIPT_PAYLOAD}` }],
      imageUrl: 'javascript:alert(1)',
    });
    const html = renderToStaticMarkup(
      h(RecipeForm, { mode: 'edit', initial: valuesFromDetail(detail), currentImage: { url: detail.imageUrl, title: detail.title }, onSave: async () => undefined, onCancel: () => undefined })
    );
    expectInert(html);
    expect(html).toContain(`value="${ESCAPED_IMG}"`);
    expect(html).toContain(ESCAPED_SCRIPT);
    expect(html).toContain('data-testid="admin-recipe-form"');
    expect(html).not.toContain('<img'); // a javascript: current image is not even previewed
  });

  it('the current image preview uses the recipe title as alt text, escaped', () => {
    const detail = recipeDetail({ title: IMG_PAYLOAD });
    const html = renderToStaticMarkup(
      h(RecipeForm, { mode: 'edit', initial: valuesFromDetail(detail), currentImage: { url: IMG, title: detail.title }, onSave: async () => undefined, onCancel: () => undefined })
    );
    expectInert(html);
    expect(html).toContain(`alt="Current image of ${ESCAPED_IMG}"`);
  });

  it('server error messages are escaped too', () => {
    const html = renderToStaticMarkup(h(ErrorState, { message: IMG_PAYLOAD, onRetry: () => undefined }));
    expectInert(html);
    expect(html).toContain(ESCAPED_IMG);
    expect(html).toContain('Retry');
  });
});
