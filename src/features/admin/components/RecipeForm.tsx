'use client';

import { Minus, Plus, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Button, Input, Select, Textarea } from '@/components/ui';
import { RECIPE_CATEGORIES, RECIPE_DIET_TYPES, RECIPE_DIFFICULTIES } from '@/lib/constants';
import { ApiClientError } from '@/lib/client/api';
import useDebounce from '@/hooks/useDebounce';
import { errorMessage, safeImageSrc } from '../lib/format';
import {
  ALLOWED_IMAGE_HOSTS,
  IMAGE_TYPES,
  MAX_ROWS,
  buildRecipeFormData,
  mapServerErrors,
  validateImageFile,
  validateImageUrl,
  validateRecipeValues,
  type FieldErrors,
  type FormMode,
  type ImageMode,
  type RecipeFormValues,
} from '../lib/recipe-form';

export interface RecipeFormProps {
  mode: FormMode;
  initial: RecipeFormValues;
  /** edit only: the picture the recipe has now */
  currentImage?: { url: string; title: string } | null;
  /** performs the request; throw (ApiClientError) to show server errors in the form */
  onSave: (body: FormData) => Promise<void>;
  onCancel: () => void;
}

/** Keeps a value that is no longer in the shared option list (older data) selectable instead of silently changing it. */
function withCurrent(options: readonly string[], current: string): string[] {
  return current && !options.includes(current) ? [current, ...options] : [...options];
}

function FieldError({ message }: { message?: string }) {
  return message ? (
    <p role="alert" className="mt-1.5 text-sm text-red-600">
      {message}
    </p>
  ) : null;
}

function SectionTitle({ children, action }: { children: string; action?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h3 className="font-serif text-lg font-semibold text-savora-brown-800">{children}</h3>
      {action}
    </div>
  );
}

/** Picture preview that degrades to a note instead of a broken image icon. Re-mount it (`key`) when `src` changes. */
function ImagePreview({ src, alt, caption }: { src: string; alt: string; caption: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="text-sm text-savora-brown-500">The preview could not be loaded. The image is checked again when you save.</p>;
  return (
    <figure>
      <img src={src} alt={alt} onError={() => setFailed(true)} className="h-40 w-full max-w-sm rounded-xl bg-savora-beige-100 object-cover" />
      <figcaption className="mt-1 text-xs text-savora-brown-400">{caption}</figcaption>
    </figure>
  );
}

const MODE_LABEL: Record<ImageMode, string> = { keep: 'Keep current', file: 'Upload file', url: 'Image URL' };

/**
 * Add / edit recipe form. State lives here (the modal re-mounts it per recipe). Field errors from the server
 * (`ApiClientError.errors`, keyed like `ingredients.0.name`) are shown on the matching input. The fields are the same ones
 * `recipes/create` posts; the picture is a file OR an `imageUrl`.
 */
export default function RecipeForm({ mode, initial, currentImage, onSave, onCancel }: RecipeFormProps) {
  const [values, setValues] = useState<RecipeFormValues>(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [general, setGeneral] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [filePreview, setFilePreview] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const debouncedUrl = useDebounce(values.imageUrl, 500);
  const urlPreview = values.imageMode === 'url' && debouncedUrl === values.imageUrl && validateImageUrl(debouncedUrl) === null ? debouncedUrl.trim() : null;

  // blob: previews must be revoked, and are allowed by the CSP (`img-src blob:`)
  useEffect(() => {
    if (!values.imageFile) {
      setFilePreview(null);
      return;
    }
    const url = URL.createObjectURL(values.imageFile);
    setFilePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [values.imageFile]);

  const set = <K extends keyof RecipeFormValues>(key: K, value: RecipeFormValues[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => omit(prev, key === 'imageUrl' ? 'image' : key));
  };

  const setIngredient = (index: number, field: 'name' | 'quantity', value: string) => {
    setValues((prev) => ({ ...prev, ingredients: prev.ingredients.map((row, i) => (i === index ? { ...row, [field]: value } : row)) }));
    setErrors((prev) => omit(prev, `ingredients.${index}.${field}`));
  };
  const setStep = (index: number, value: string) => {
    setValues((prev) => ({ ...prev, steps: prev.steps.map((s, i) => (i === index ? value : s)) }));
    setErrors((prev) => omit(prev, `steps.${index}.instruction`));
  };
  // row errors are keyed by index, so any structural change drops them (the server re-validates anyway)
  const dropRowErrors = (section: 'ingredients' | 'steps') =>
    setErrors((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== section && !k.startsWith(`${section}.`))));

  const changeImageMode = (next: ImageMode) => {
    setValues((prev) => ({ ...prev, imageMode: next }));
    setErrors((prev) => omit(prev, 'image'));
  };

  const pickFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    const problem = validateImageFile(file);
    if (problem) {
      e.target.value = '';
      setValues((prev) => ({ ...prev, imageFile: null }));
      setErrors((prev) => ({ ...prev, image: problem }));
      return;
    }
    setValues((prev) => ({ ...prev, imageFile: file }));
    setErrors((prev) => omit(prev, 'image'));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setGeneral([]);
    const found = validateRecipeValues(values, mode);
    if (Object.keys(found).length > 0) {
      setErrors(found);
      setFormError('Please fix the highlighted fields.');
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    setErrors({});
    setFormError(null);
    setSaving(true);
    try {
      await onSave(buildRecipeFormData(values));
    } catch (err) {
      if (err instanceof ApiClientError) {
        const mapped = mapServerErrors(err.errors);
        setErrors(mapped.fields);
        setGeneral(mapped.general);
        setFormError(Object.keys(mapped.fields).length > 0 ? 'The server rejected some fields. Please review them.' : err.message);
        requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      } else {
        setFormError(errorMessage(err, 'Could not save the recipe'));
      }
    } finally {
      setSaving(false);
    }
  };

  const keepSrc = safeImageSrc(currentImage?.url);
  const imageModes: ImageMode[] = mode === 'edit' ? ['keep', 'file', 'url'] : ['file', 'url'];
  const hosts = ALLOWED_IMAGE_HOSTS.join(', ');

  return (
    <form ref={formRef} onSubmit={submit} noValidate data-testid="admin-recipe-form" aria-label={mode === 'edit' ? 'Edit recipe' : 'Add recipe'}>
      {(formError || general.length > 0) && (
        <div role="alert" data-testid="admin-recipe-form-error" className="mb-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
          {formError && <p className="font-medium">{formError}</p>}
          {general.length > 0 && (
            <ul className="mt-1 list-disc pl-5">
              {general.map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="max-h-[58vh] space-y-6 overflow-y-auto px-1 pb-2">
        <section aria-label="Basic information" className="space-y-4">
          <Input
            label="Title"
            value={values.title}
            onChange={(e) => set('title', e.target.value)}
            maxLength={100}
            placeholder="e.g., Mediterranean Quinoa Bowl"
            error={errors.title}
            required
            data-testid="admin-recipe-title"
          />
          <Textarea
            label="Description"
            value={values.description}
            onChange={(e) => set('description', e.target.value)}
            maxLength={500}
            placeholder="A short, appetising description"
            error={errors.description}
            required
            data-testid="admin-recipe-description"
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Select
              label="Category"
              value={values.category}
              onChange={(e) => set('category', e.target.value)}
              options={withCurrent(RECIPE_CATEGORIES, values.category)}
              error={errors.category}
              data-testid="admin-recipe-category"
            />
            <Select
              label="Diet type"
              value={values.dietType}
              onChange={(e) => set('dietType', e.target.value)}
              options={withCurrent(RECIPE_DIET_TYPES, values.dietType)}
              error={errors.dietType}
              data-testid="admin-recipe-diet"
            />
            <Select
              label="Difficulty"
              value={values.difficulty}
              onChange={(e) => set('difficulty', e.target.value)}
              options={withCurrent(RECIPE_DIFFICULTIES, values.difficulty)}
              error={errors.difficulty}
              data-testid="admin-recipe-difficulty"
            />
            <Input
              label="Cuisine (optional)"
              value={values.cuisine}
              onChange={(e) => set('cuisine', e.target.value)}
              maxLength={60}
              placeholder="e.g., Indian"
              error={errors.cuisine}
              data-testid="admin-recipe-cuisine"
            />
          </div>
          <div className="grid grid-cols-3 gap-3 sm:gap-4">
            <Input
              label="Prep (min)"
              type="number"
              inputMode="numeric"
              min={0}
              max={1440}
              value={values.prepTime}
              onChange={(e) => set('prepTime', e.target.value)}
              error={errors.prepTime}
              data-testid="admin-recipe-prep"
            />
            <Input
              label="Cook (min)"
              type="number"
              inputMode="numeric"
              min={0}
              max={1440}
              value={values.cookTime}
              onChange={(e) => set('cookTime', e.target.value)}
              error={errors.cookTime}
              data-testid="admin-recipe-cook"
            />
            <Input
              label="Servings"
              type="number"
              inputMode="numeric"
              min={1}
              max={100}
              value={values.servings}
              onChange={(e) => set('servings', e.target.value)}
              error={errors.servings}
              data-testid="admin-recipe-servings"
            />
          </div>
          <Input
            label="Tags (optional)"
            value={values.tags}
            onChange={(e) => set('tags', e.target.value)}
            hint="Comma separated, up to 20 tags (e.g., quick, high-protein)"
            error={errors.tags}
            data-testid="admin-recipe-tags"
          />
        </section>

        <section aria-label="Image">
          <fieldset>
            <legend className="mb-3 font-serif text-lg font-semibold text-savora-brown-800">Image</legend>
            <div role="group" aria-label="Image source" className="mb-3 inline-flex flex-wrap gap-1 rounded-xl bg-savora-beige-100 p-1">
              {imageModes.map((m) => (
                <button
                  key={m}
                  type="button"
                  aria-pressed={values.imageMode === m}
                  onClick={() => changeImageMode(m)}
                  data-testid={`admin-recipe-image-mode-${m}`}
                  className={
                    values.imageMode === m
                      ? 'rounded-lg bg-white px-3 py-1.5 text-sm font-medium text-savora-green-700 shadow-soft'
                      : 'rounded-lg px-3 py-1.5 text-sm font-medium text-savora-brown-500 hover:text-savora-brown-700'
                  }
                >
                  {MODE_LABEL[m]}
                </button>
              ))}
            </div>

            {values.imageMode === 'keep' && keepSrc && currentImage && (
              <ImagePreview key={keepSrc} src={keepSrc} alt={`Current image of ${currentImage.title}`} caption="Current image - kept unless you choose another" />
            )}

            {values.imageMode === 'file' && (
              <div className="space-y-3">
                <label className="block cursor-pointer">
                  <input
                    type="file"
                    accept={IMAGE_TYPES.join(',')}
                    onChange={pickFile}
                    className="peer sr-only"
                    aria-label="Recipe image file"
                    data-testid="admin-recipe-image-file"
                  />
                  <span className="flex flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-savora-beige-300 px-4 py-6 text-center transition-colors hover:border-savora-green-400 peer-focus-visible:ring-2 peer-focus-visible:ring-savora-green-400">
                    <Upload className="h-8 w-8 text-savora-brown-300" aria-hidden />
                    <span className="break-all text-savora-brown-600">{values.imageFile ? values.imageFile.name : 'Click to choose an image'}</span>
                    <span className="text-sm text-savora-brown-400">JPG, PNG or WebP, up to 4 MB</span>
                  </span>
                </label>
                {filePreview && values.imageFile && (
                  <ImagePreview key={filePreview} src={filePreview} alt={`Preview of the selected image for ${values.title || 'this recipe'}`} caption="Selected image" />
                )}
              </div>
            )}

            {values.imageMode === 'url' && (
              <div className="space-y-3">
                <Input
                  label="Image URL"
                  type="url"
                  inputMode="url"
                  value={values.imageUrl}
                  onChange={(e) => set('imageUrl', e.target.value)}
                  placeholder="https://images.pexels.com/photos/..."
                  maxLength={1000}
                  autoComplete="off"
                  error={errors.image}
                  data-testid="admin-recipe-image-url"
                />
                <p className="text-sm text-savora-brown-400" data-testid="admin-recipe-image-hosts">
                  {`https only. Allowed hosts: ${hosts}. Local /images/... paths are not accepted by the API.`}
                </p>
                {urlPreview && <ImagePreview key={urlPreview} src={urlPreview} alt={`Preview of the image URL for ${values.title || 'this recipe'}`} caption="URL preview" />}
              </div>
            )}

            {values.imageMode !== 'url' && <FieldError message={errors.image} />}
          </fieldset>
        </section>

        <section aria-label="Ingredients">
          <SectionTitle
            action={
              <Button
                size="sm"
                variant="ghost"
                className="!px-2 !py-1"
                disabled={values.ingredients.length >= MAX_ROWS}
                onClick={() => setValues((prev) => ({ ...prev, ingredients: [...prev.ingredients, { name: '', quantity: '' }] }))}
                leftIcon={<Plus className="h-4 w-4" aria-hidden />}
                data-testid="admin-recipe-ingredient-add"
              >
                Add ingredient
              </Button>
            }
          >
            Ingredients
          </SectionTitle>
          <FieldError message={errors.ingredients} />
          <div className="space-y-3">
            {values.ingredients.map((row, i) => (
              <div key={i} className="flex flex-col gap-2 sm:flex-row sm:items-start">
                <div className="sm:w-1/3">
                  <Input
                    aria-label={`Ingredient ${i + 1} quantity`}
                    value={row.quantity}
                    onChange={(e) => setIngredient(i, 'quantity', e.target.value)}
                    placeholder="Quantity (e.g., 1 cup)"
                    maxLength={60}
                    error={errors[`ingredients.${i}.quantity`]}
                    data-testid={`admin-recipe-ingredient-qty-${i}`}
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <Input
                    aria-label={`Ingredient ${i + 1} name`}
                    value={row.name}
                    onChange={(e) => setIngredient(i, 'name', e.target.value)}
                    placeholder="Ingredient name"
                    maxLength={100}
                    error={errors[`ingredients.${i}.name`]}
                    data-testid={`admin-recipe-ingredient-name-${i}`}
                  />
                </div>
                {values.ingredients.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setValues((prev) => ({ ...prev, ingredients: prev.ingredients.filter((_, idx) => idx !== i) }));
                      dropRowErrors('ingredients');
                    }}
                    aria-label={`Remove ingredient ${i + 1}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center self-end rounded-xl text-savora-brown-400 hover:bg-red-50 hover:text-red-500 sm:self-auto"
                  >
                    <Minus className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        <section aria-label="Steps">
          <SectionTitle
            action={
              <Button
                size="sm"
                variant="ghost"
                className="!px-2 !py-1"
                disabled={values.steps.length >= MAX_ROWS}
                onClick={() => setValues((prev) => ({ ...prev, steps: [...prev.steps, ''] }))}
                leftIcon={<Plus className="h-4 w-4" aria-hidden />}
                data-testid="admin-recipe-step-add"
              >
                Add step
              </Button>
            }
          >
            Instructions
          </SectionTitle>
          <FieldError message={errors.steps} />
          <div className="space-y-3">
            {values.steps.map((step, i) => (
              <div key={i} className="flex items-start gap-2">
                <span className="mt-2 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-savora-green-500 text-sm font-semibold text-white" aria-hidden>
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <Textarea
                    aria-label={`Step ${i + 1} instructions`}
                    value={step}
                    onChange={(e) => setStep(i, e.target.value)}
                    placeholder={`Step ${i + 1} instructions...`}
                    maxLength={1000}
                    className="!min-h-20"
                    error={errors[`steps.${i}.instruction`]}
                    data-testid={`admin-recipe-step-${i}`}
                  />
                </div>
                {values.steps.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      setValues((prev) => ({ ...prev, steps: prev.steps.filter((_, idx) => idx !== i) }));
                      dropRowErrors('steps');
                    }}
                    aria-label={`Remove step ${i + 1}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-savora-brown-400 hover:bg-red-50 hover:text-red-500"
                  >
                    <Minus className="h-4 w-4" aria-hidden />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      <div className="mt-4 flex justify-end gap-3 border-t border-savora-beige-200 pt-4">
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={saving} data-testid="admin-recipe-cancel">
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={saving} data-testid="admin-recipe-submit">
          {mode === 'edit' ? 'Save changes' : 'Create recipe'}
        </Button>
      </div>
    </form>
  );
}

function omit<T extends Record<string, string>>(obj: T, key: string): T {
  if (!(key in obj)) return obj;
  const { [key]: _removed, ...rest } = obj;
  void _removed;
  return rest as T;
}
