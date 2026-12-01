'use client';

import { BookOpen, LayoutGrid, MessageSquare, Users } from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge, Button, Card, StatCard } from '@/components/ui';
import { useAdminOverview } from '../hooks/useAdminData';
import { errorMessage, formatCount, formatDate } from '../lib/format';
import type { AdminOverview, AdminRecipeRow, AdminUserRow } from '../types';
import { RecipesByCategoryChart } from './charts';
import { ErrorState, Skeleton, Thumb } from './shared';

export type OverviewTarget = 'users' | 'recipes';

/** The number inside a stat tile: the test id sits on the value itself so its text is only the number. */
function Value({ id, value }: { id: string; value: number | undefined }) {
  return (
    <span data-testid={id}>
      {value === undefined ? <span aria-hidden className="inline-block h-7 w-14 animate-pulse rounded-lg bg-savora-beige-100 align-middle" /> : formatCount(value)}
    </span>
  );
}

function Extra({ label, value, testId }: { label: string; value: number | undefined; testId: string }) {
  return (
    <div className="rounded-xl bg-savora-beige-50 px-4 py-3">
      <dt className="text-xs uppercase tracking-wide text-savora-brown-400">{label}</dt>
      <dd className="mt-1 text-xl font-semibold tabular-nums text-savora-brown-800" data-testid={testId}>
        {value === undefined ? <span aria-hidden className="inline-block h-6 w-10 animate-pulse rounded bg-savora-beige-100 align-middle" /> : formatCount(value)}
      </dd>
    </div>
  );
}

export function RecentUsers({ users, onViewAll }: { users: AdminUserRow[]; onViewAll?: () => void }) {
  return (
    <Card data-testid="admin-recent-users">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-xl font-semibold text-savora-brown-800">Newest users</h2>
        {onViewAll && (
          <Button size="sm" variant="ghost" className="!px-2 !py-1" onClick={onViewAll}>
            View all
          </Button>
        )}
      </div>
      {users.length === 0 ? (
        <p className="py-4 text-center text-sm text-savora-brown-400">No users yet.</p>
      ) : (
        <ul className="divide-y divide-savora-beige-200">
          {users.map((u) => (
            <li key={u.id} data-testid="admin-recent-user" className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="break-words font-medium text-savora-brown-800">{u.name}</p>
                <p className="break-all text-sm text-savora-brown-500">{u.email}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-savora-brown-400">
                <span>{formatDate(u.createdAt)}</span>
                {u.blocked ? <Badge variant="red">Blocked</Badge> : u.role === 'admin' && <Badge variant="violet">Admin</Badge>}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function RecentRecipes({ recipes, onViewAll }: { recipes: AdminRecipeRow[]; onViewAll?: () => void }) {
  return (
    <Card data-testid="admin-recent-recipes">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-serif text-xl font-semibold text-savora-brown-800">Newest recipes</h2>
        {onViewAll && (
          <Button size="sm" variant="ghost" className="!px-2 !py-1" onClick={onViewAll}>
            View all
          </Button>
        )}
      </div>
      {recipes.length === 0 ? (
        <p className="py-4 text-center text-sm text-savora-brown-400">No recipes yet.</p>
      ) : (
        <ul className="divide-y divide-savora-beige-200">
          {recipes.map((r) => (
            <li key={r.id} data-testid="admin-recent-recipe" className="flex items-center gap-3 py-3">
              <Thumb src={r.imageUrl} alt={r.title} />
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-savora-brown-800">{r.title}</p>
                <p className="break-words text-sm text-savora-brown-500">{`${r.category} by `}{r.authorName}</p>
              </div>
              <span className="shrink-0 text-xs text-savora-brown-400">{formatDate(r.createdAt)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

/** Everything the Overview tab shows, from plain data (`undefined` = still loading), so it can be rendered without SWR. */
export function OverviewView({ data, onNavigate }: { data: AdminOverview | undefined; onNavigate?: (tab: OverviewTarget) => void }) {
  const tiles: Array<{ id: string; label: string; icon: typeof Users; value: number | undefined; tone: string }> = [
    { id: 'admin-stat-users', label: 'Users', icon: Users, value: data?.totals.users, tone: 'bg-savora-green-50 text-savora-green-600' },
    { id: 'admin-stat-recipes', label: 'Recipes', icon: BookOpen, value: data?.totals.recipes, tone: 'bg-amber-50 text-amber-700' },
    { id: 'admin-stat-categories', label: 'Categories', icon: LayoutGrid, value: data?.totals.categories, tone: 'bg-sky-50 text-sky-700' },
    { id: 'admin-stat-posts', label: 'Community posts', icon: MessageSquare, value: data?.totals.posts, tone: 'bg-violet-50 text-violet-700' },
  ];
  const extras = data?.extras;

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {tiles.map((t) => (
          <StatCard key={t.id} label={t.label} icon={t.icon} iconClassName={t.tone} value={<Value id={t.id} value={t.value} />} />
        ))}
      </div>

      <Card data-testid="admin-extras">
        <h2 className="mb-3 font-serif text-xl font-semibold text-savora-brown-800">At a glance</h2>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <Extra label="Admins" value={extras?.admins} testId="admin-extra-admins" />
          <Extra label="Blocked users" value={extras?.blockedUsers} testId="admin-extra-blocked" />
          <Extra label="New users (7 days)" value={extras?.newUsersLast7d} testId="admin-extra-new-users" />
          <Extra label="New recipes (7 days)" value={extras?.newRecipesLast7d} testId="admin-extra-new-recipes" />
          <Extra label="Recipe likes" value={extras?.likes} testId="admin-extra-likes" />
        </dl>
      </Card>

      <Card>
        <h2 className="mb-4 font-serif text-xl font-semibold text-savora-brown-800">Recipes per category</h2>
        {data ? <RecipesByCategoryChart data={data.recipesByCategory} /> : <Skeleton className="h-56" label="Loading chart" />}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        {data ? (
          <>
            <RecentUsers users={data.recentUsers} onViewAll={onNavigate && (() => onNavigate('users'))} />
            <RecentRecipes recipes={data.recentRecipes} onViewAll={onNavigate && (() => onNavigate('recipes'))} />
          </>
        ) : (
          <>
            <Skeleton className="h-64" label="Loading newest users" />
            <Skeleton className="h-64" label="Loading newest recipes" />
          </>
        )}
      </div>
    </div>
  );
}

/** Overview tab: totals, chart, extras and the newest users / recipes. */
export default function OverviewTab({ onNavigate }: { onNavigate?: (tab: OverviewTarget) => void }): ReactNode {
  const { data, error, mutate } = useAdminOverview();
  if (error && !data) return <ErrorState title="Could not load the overview" message={errorMessage(error)} onRetry={() => void mutate()} />;
  return <OverviewView data={data} onNavigate={onNavigate} />;
}
