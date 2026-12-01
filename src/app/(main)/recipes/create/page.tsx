'use client';

import { motion } from 'framer-motion';
import { ArrowLeft, Clock, Minus, Plus, Upload } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Spinner } from '@/components/ui';
import { useRequireAuth } from '@/hooks/useRequireAuth';
import { RECIPE_CATEGORIES, RECIPE_DIET_TYPES, RECIPE_DIFFICULTIES } from '@/lib/constants';
import { ApiClientError, apiFetch } from '@/lib/client/api';
import type { RecipeDTO } from '@/types/recipe';

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

interface FormState {
  title: string;
  description: string;
  category: string;
  dietType: string;
  prepTime: number;
  cookTime: number;
  servings: number;
  difficulty: string;
  image: File | null;
  ingredients: { name: string; quantity: string }[];
  steps: { stepNumber: number; instruction: string }[];
}

/** Create Recipe page: form to add a new recipe (multipart upload). */
export default function CreateRecipePage() {
  const router = useRouter();
  const { ready } = useRequireAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imagePreview, setImagePreview] = useState<string | null>(null);

  const [formData, setFormData] = useState<FormState>({
    title: '',
    description: '',
    category: 'Lunch',
    dietType: 'Balanced',
    prepTime: 15,
    cookTime: 30,
    servings: 2,
    difficulty: 'Medium',
    image: null,
    ingredients: [{ name: '', quantity: '' }],
    steps: [{ stepNumber: 1, instruction: '' }],
  });

  if (!ready) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  const handleChange = (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: type === 'number' ? parseInt(value, 10) || 0 : value,
    }));
  };

  const handleImageChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      setError('Image must be a JPEG, PNG or WebP file');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError('Image must be 4 MB or smaller');
      return;
    }
    setError(null);
    setFormData((prev) => ({ ...prev, image: file }));
    const reader = new FileReader();
    reader.onloadend = () => setImagePreview(reader.result as string);
    reader.readAsDataURL(file);
  };

  const handleIngredientChange = (index: number, field: 'name' | 'quantity', value: string) => {
    const next = [...formData.ingredients];
    next[index] = { ...next[index], [field]: value };
    setFormData((prev) => ({ ...prev, ingredients: next }));
  };

  const addIngredient = () =>
    setFormData((prev) => ({ ...prev, ingredients: [...prev.ingredients, { name: '', quantity: '' }] }));

  const removeIngredient = (index: number) => {
    if (formData.ingredients.length > 1) {
      setFormData((prev) => ({ ...prev, ingredients: prev.ingredients.filter((_, i) => i !== index) }));
    }
  };

  const handleStepChange = (index: number, value: string) => {
    const next = [...formData.steps];
    next[index] = { stepNumber: index + 1, instruction: value };
    setFormData((prev) => ({ ...prev, steps: next }));
  };

  const addStep = () =>
    setFormData((prev) => ({
      ...prev,
      steps: [...prev.steps, { stepNumber: prev.steps.length + 1, instruction: '' }],
    }));

  const removeStep = (index: number) => {
    if (formData.steps.length > 1) {
      const next = formData.steps.filter((_, i) => i !== index).map((s, i) => ({ ...s, stepNumber: i + 1 }));
      setFormData((prev) => ({ ...prev, steps: next }));
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!formData.title.trim()) return setError('Please enter a recipe title');
    if (!formData.description.trim()) return setError('Please enter a description');
    if (!formData.image) return setError('Please upload a recipe image');
    if (formData.ingredients.some((i) => !i.name.trim() || !i.quantity.trim())) {
      return setError('Please fill in all ingredients');
    }
    if (formData.steps.some((s) => !s.instruction.trim())) return setError('Please fill in all steps');

    try {
      setLoading(true);
      const body = new FormData();
      body.append('title', formData.title);
      body.append('description', formData.description);
      body.append('category', formData.category);
      body.append('dietType', formData.dietType);
      body.append('prepTime', String(formData.prepTime));
      body.append('cookTime', String(formData.cookTime));
      body.append('servings', String(formData.servings));
      body.append('difficulty', formData.difficulty);
      body.append('image', formData.image);
      body.append('ingredients', JSON.stringify(formData.ingredients));
      body.append('steps', JSON.stringify(formData.steps));

      const data = await apiFetch<{ recipe: RecipeDTO }>('/recipes', { method: 'POST', formData: body });
      router.push(`/recipes/${data.recipe._id}`);
    } catch (err) {
      console.error('Failed to create recipe:', err);
      setError(err instanceof ApiClientError ? err.message : 'Failed to create recipe');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <Link
        href="/recipes"
        className="mb-6 inline-flex items-center gap-2 text-savora-brown-500 transition-colors hover:text-savora-green-600"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to recipes
      </Link>

      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <h1 className="mb-2 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">Create Recipe</h1>
        <p className="mb-8 text-savora-brown-500">Share your culinary creations with the community</p>

        {error && (
          <div role="alert" className="mb-6 rounded-xl border border-red-200 bg-red-50 p-4 text-red-600">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-8">
          {/* Image upload */}
          <div className="card">
            <h2 className="mb-4 text-lg font-serif font-semibold text-savora-brown-800">Recipe Image</h2>
            <div className="relative">
              {imagePreview ? (
                <div className="relative">
                  <img src={imagePreview} alt={formData.title.trim() ? `Preview of the photo for ${formData.title.trim()}` : 'Preview of the selected recipe photo'} className="h-64 w-full rounded-xl object-cover" />
                  <button
                    type="button"
                    onClick={() => {
                      setImagePreview(null);
                      setFormData((prev) => ({ ...prev, image: null }));
                    }}
                    className="absolute right-4 top-4 rounded-lg bg-white/90 px-3 py-1 text-sm text-savora-brown-600"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <label className="flex h-64 w-full cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-savora-beige-300 transition-colors hover:border-savora-green-400">
                  <Upload className="mb-4 h-12 w-12 text-savora-brown-300" />
                  <span className="text-savora-brown-500">Click to upload image</span>
                  <span className="mt-1 text-sm text-savora-brown-400">JPG, PNG or WebP up to 4MB</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={handleImageChange}
                    className="hidden"
                    aria-label="Recipe image"
                  />
                </label>
              )}
            </div>
          </div>

          {/* Basic info */}
          <div className="card">
            <h2 className="mb-4 text-lg font-serif font-semibold text-savora-brown-800">Basic Information</h2>
            <div className="space-y-4">
              <div>
                <label htmlFor="title" className="mb-2 block text-sm font-medium text-savora-brown-700">
                  Recipe Title
                </label>
                <input
                  id="title"
                  type="text"
                  name="title"
                  value={formData.title}
                  onChange={handleChange}
                  placeholder="e.g., Mediterranean Quinoa Bowl"
                  maxLength={100}
                  className="input"
                />
              </div>

              <div>
                <label htmlFor="description" className="mb-2 block text-sm font-medium text-savora-brown-700">
                  Description
                </label>
                <textarea
                  id="description"
                  name="description"
                  value={formData.description}
                  onChange={handleChange}
                  placeholder="Describe your recipe..."
                  maxLength={500}
                  className="input min-h-24"
                />
              </div>

              <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <div>
                  <label htmlFor="category" className="mb-2 block text-sm font-medium text-savora-brown-700">
                    Category
                  </label>
                  <select id="category" name="category" value={formData.category} onChange={handleChange} className="input">
                    {RECIPE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="dietType" className="mb-2 block text-sm font-medium text-savora-brown-700">
                    Diet Type
                  </label>
                  <select id="dietType" name="dietType" value={formData.dietType} onChange={handleChange} className="input">
                    {RECIPE_DIET_TYPES.map((diet) => (
                      <option key={diet} value={diet}>
                        {diet}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="difficulty" className="mb-2 block text-sm font-medium text-savora-brown-700">
                    Difficulty
                  </label>
                  <select
                    id="difficulty"
                    name="difficulty"
                    value={formData.difficulty}
                    onChange={handleChange}
                    className="input"
                  >
                    {RECIPE_DIFFICULTIES.map((diff) => (
                      <option key={diff} value={diff}>
                        {diff}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="servings" className="mb-2 block text-sm font-medium text-savora-brown-700">
                    Servings
                  </label>
                  <input
                    id="servings"
                    type="number"
                    name="servings"
                    value={formData.servings}
                    onChange={handleChange}
                    min={1}
                    max={100}
                    className="input"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label htmlFor="prepTime" className="mb-2 block text-sm font-medium text-savora-brown-700">
                    <Clock className="mr-1 inline h-4 w-4" />
                    Prep Time (min)
                  </label>
                  <input
                    id="prepTime"
                    type="number"
                    name="prepTime"
                    value={formData.prepTime}
                    onChange={handleChange}
                    min={0}
                    className="input"
                  />
                </div>

                <div>
                  <label htmlFor="cookTime" className="mb-2 block text-sm font-medium text-savora-brown-700">
                    <Clock className="mr-1 inline h-4 w-4" />
                    Cook Time (min)
                  </label>
                  <input
                    id="cookTime"
                    type="number"
                    name="cookTime"
                    value={formData.cookTime}
                    onChange={handleChange}
                    min={0}
                    className="input"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Ingredients */}
          <div className="card">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-serif font-semibold text-savora-brown-800">Ingredients</h2>
              <button
                type="button"
                onClick={addIngredient}
                className="flex items-center gap-1 text-sm text-savora-green-600 hover:text-savora-green-700"
              >
                <Plus className="h-4 w-4" />
                Add
              </button>
            </div>
            <div className="space-y-3">
              {formData.ingredients.map((ingredient, index) => (
                <div key={index} className="flex gap-3">
                  <input
                    type="text"
                    value={ingredient.quantity}
                    onChange={(e) => handleIngredientChange(index, 'quantity', e.target.value)}
                    placeholder="Quantity (e.g., 1 cup)"
                    aria-label={`Ingredient ${index + 1} quantity`}
                    maxLength={60}
                    className="input w-1/3"
                  />
                  <input
                    type="text"
                    value={ingredient.name}
                    onChange={(e) => handleIngredientChange(index, 'name', e.target.value)}
                    placeholder="Ingredient name"
                    aria-label={`Ingredient ${index + 1} name`}
                    maxLength={100}
                    className="input flex-1"
                  />
                  {formData.ingredients.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeIngredient(index)}
                      aria-label={`Remove ingredient ${index + 1}`}
                      className="flex h-10 w-10 items-center justify-center text-savora-brown-400 hover:text-red-500"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Steps */}
          <div className="card">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-serif font-semibold text-savora-brown-800">Instructions</h2>
              <button
                type="button"
                onClick={addStep}
                className="flex items-center gap-1 text-sm text-savora-green-600 hover:text-savora-green-700"
              >
                <Plus className="h-4 w-4" />
                Add Step
              </button>
            </div>
            <div className="space-y-4">
              {formData.steps.map((step, index) => (
                <div key={index} className="flex gap-3">
                  <span className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full bg-savora-green-500 text-sm font-semibold text-white">
                    {step.stepNumber}
                  </span>
                  <textarea
                    value={step.instruction}
                    onChange={(e) => handleStepChange(index, e.target.value)}
                    placeholder={`Step ${step.stepNumber} instructions...`}
                    aria-label={`Step ${step.stepNumber} instructions`}
                    maxLength={1000}
                    className="input min-h-20 flex-1"
                  />
                  {formData.steps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeStep(index)}
                      aria-label={`Remove step ${step.stepNumber}`}
                      className="flex h-10 w-10 items-center justify-center text-savora-brown-400 hover:text-red-500"
                    >
                      <Minus className="h-4 w-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Submit */}
          <div className="flex justify-end gap-4">
            <Link href="/recipes" className="btn-secondary">
              Cancel
            </Link>
            <button type="submit" className="btn-primary inline-flex items-center disabled:opacity-50" disabled={loading}>
              {loading ? (
                <>
                  <Spinner size="sm" />
                  <span className="ml-2">Creating...</span>
                </>
              ) : (
                'Create Recipe'
              )}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
