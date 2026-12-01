'use client';

import { BookOpen, Plus, Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Button, Card, EmptyState, Input, Select, useToast } from '@/components/ui';
import useDebounce from '@/hooks/useDebounce';
import { RECIPE_CATEGORIES } from '@/lib/constants';
import { deleteAdminRecipe, dropRecipeDetails, revalidateAdmin } from '../client';
import { useAdminRecipes } from '../hooks/useAdminData';
import { errorMessage } from '../lib/format';
import type { AdminRecipeRow } from '../types';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import RecipeFormModal from './RecipeFormModal';
import RecipesTable from './RecipesTable';
import { ErrorState, Pagination, SkeletonRows } from './shared';

/** Recipes tab: search + category filter, paginated list, and the shared add / edit dialog plus a confirmed delete. */
export default function RecipesTab() {
  const toast = useToast();
  const [searchText, setSearchText] = useState('');
  const search = useDebounce(searchText.trim(), 350);
  const [category, setCategory] = useState('');
  const [page, setPage] = useState(1);
  /** `null` = dialog closed; `{ id: null }` = add; `{ id }` = edit */
  const [form, setForm] = useState<{ id: string | null } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AdminRecipeRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, error, isLoading, isValidating, mutate } = useAdminRecipes({ search, category, page });

  useEffect(() => {
    if (data && data.items.length === 0 && page > 1) setPage(Math.max(1, Math.min(page - 1, data.pagination.pages || 1)));
  }, [data, page]);

  const closeForm = useCallback(() => setForm(null), []);
  const cancelDelete = useCallback(() => setPendingDelete(null), []);

  const onSaved = useCallback(
    async (recipe: AdminRecipeRow, mode: 'create' | 'edit') => {
      toast.success(mode === 'edit' ? 'Recipe updated' : 'Recipe created', recipe.title);
      setForm(null);
      if (mode === 'create') setPage(1); // newest first: that is where the new recipe is
      await dropRecipeDetails();
      await revalidateAdmin('admin-recipes', 'admin-overview');
    },
    [toast]
  );

  const confirmDelete = useCallback(async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteAdminRecipe(pendingDelete.id);
      toast.success('Recipe deleted', pendingDelete.title);
      setPendingDelete(null);
      await dropRecipeDetails();
      await revalidateAdmin('admin-recipes', 'admin-overview');
    } catch (err) {
      toast.error('Could not delete the recipe', errorMessage(err));
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  }, [pendingDelete, toast]);

  const filtered = search !== '' || category !== '';

  return (
    <Card className="!p-4 sm:!p-6">
      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-end">
        <div className="flex-1">
          <Input
            label="Search recipes"
            type="search"
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              setPage(1);
            }}
            placeholder="Title or description"
            maxLength={100}
            icon={<Search className="h-4 w-4" aria-hidden />}
            data-testid="admin-recipes-search"
            autoComplete="off"
          />
        </div>
        <div className="lg:w-52">
          <Select
            label="Category"
            value={category}
            onChange={(e) => {
              setCategory(e.target.value);
              setPage(1);
            }}
            placeholder="All categories"
            options={[...RECIPE_CATEGORIES]}
            data-testid="admin-recipes-category"
          />
        </div>
        <Button onClick={() => setForm({ id: null })} leftIcon={<Plus className="h-4 w-4" aria-hidden />} data-testid="admin-recipe-add">
          Add recipe
        </Button>
      </div>

      {error && !data ? (
        <ErrorState title="Could not load recipes" message={errorMessage(error)} onRetry={() => void mutate()} />
      ) : isLoading || !data ? (
        <SkeletonRows label="Loading recipes" />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={BookOpen}
          title={filtered ? 'No recipes match' : 'No recipes yet'}
          description={filtered ? 'Try a different title or category.' : 'Add the first recipe with the button above.'}
          className="!py-10"
        />
      ) : (
        <div className={isValidating ? 'opacity-70 transition-opacity' : 'transition-opacity'} aria-busy={isValidating}>
          {error && <ErrorState title="Showing older data" message={errorMessage(error)} onRetry={() => void mutate()} />}
          <RecipesTable
            rows={data.items}
            busyId={deleting ? pendingDelete?.id : null}
            onEdit={(r) => setForm({ id: r.id })}
            onDelete={setPendingDelete}
          />
          <Pagination page={data.pagination.page} pages={data.pagination.pages} total={data.pagination.total} onPage={setPage} busy={isValidating} />
        </div>
      )}

      <RecipeFormModal open={form !== null} recipeId={form?.id ?? null} onClose={closeForm} onSaved={onSaved} />

      <ConfirmDeleteModal
        open={pendingDelete !== null}
        title="Delete this recipe?"
        subject={pendingDelete?.title ?? ''}
        confirmLabel="Delete recipe"
        busy={deleting}
        onCancel={cancelDelete}
        onConfirm={confirmDelete}
      >
        <p>
          The recipe is removed for good, together with its comments and likes. It also disappears from every user&apos;s favourites,
          and an uploaded image is deleted from storage.
        </p>
      </ConfirmDeleteModal>
    </Card>
  );
}
