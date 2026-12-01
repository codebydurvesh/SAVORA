'use client';

import { useCallback, useEffect, useState } from 'react';
import { Modal, Spinner } from '@/components/ui';
import { createAdminRecipe, updateAdminRecipe } from '../client';
import { useAdminRecipe } from '../hooks/useAdminData';
import { errorMessage } from '../lib/format';
import { emptyRecipeValues, valuesFromDetail, type RecipeFormValues } from '../lib/recipe-form';
import type { AdminRecipeRow } from '../types';
import RecipeForm from './RecipeForm';
import { ErrorState } from './shared';

export interface RecipeFormModalProps {
  open: boolean;
  /** `null` = add a new recipe, otherwise edit this one */
  recipeId: string | null;
  /** MUST be stable (useCallback): Modal re-runs its focus effect whenever it changes */
  onClose: () => void;
  onSaved: (recipe: AdminRecipeRow, mode: 'create' | 'edit') => void;
}

interface Loaded {
  values: RecipeFormValues;
  image: { url: string; title: string };
}

/** Edit: loads `GET /api/admin/recipes/:id` once, then freezes it as the form's starting point (later refetches never wipe typing). */
function EditLoader({ id, onClose, onSaved }: { id: string; onClose: () => void; onSaved: RecipeFormModalProps['onSaved'] }) {
  const { data, error, isValidating, mutate } = useAdminRecipe(id);
  const [loaded, setLoaded] = useState<Loaded | null>(null);

  useEffect(() => {
    if (loaded || !data || isValidating) return; // wait for the fresh copy, not a cached one
    setLoaded({ values: valuesFromDetail(data.recipe), image: { url: data.recipe.imageUrl, title: data.recipe.title } });
  }, [data, isValidating, loaded]);

  const save = useCallback(
    async (body: FormData) => {
      const res = await updateAdminRecipe(id, body);
      onSaved(res.recipe, 'edit');
    },
    [id, onSaved]
  );

  if (loaded) return <RecipeForm mode="edit" initial={loaded.values} currentImage={loaded.image} onSave={save} onCancel={onClose} />;
  if (error) return <ErrorState title="Could not load the recipe" message={errorMessage(error)} onRetry={() => void mutate()} />;
  return <Spinner size="lg" label="Loading recipe" className="py-16" />;
}

/** One dialog for both "Add recipe" and "Edit". Closed = nothing mounted, so every open starts from a clean form. */
export default function RecipeFormModal({ open, recipeId, onClose, onSaved }: RecipeFormModalProps) {
  const editing = recipeId !== null;

  const create = useCallback(
    async (body: FormData) => {
      const res = await createAdminRecipe(body);
      onSaved(res.recipe, 'create');
    },
    [onSaved]
  );

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={editing ? 'Edit recipe' : 'Add recipe'}
      description={editing ? 'Change anything below. Leave the image alone to keep the current one.' : 'Publish a recipe as the SAVORA team.'}
    >
      {editing ? (
        <EditLoader key={recipeId} id={recipeId} onClose={onClose} onSaved={onSaved} />
      ) : (
        <RecipeForm mode="create" initial={emptyRecipeValues()} onSave={create} onCancel={onClose} />
      )}
    </Modal>
  );
}
