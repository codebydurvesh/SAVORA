'use client';

import { motion } from 'framer-motion';
import { Minus, Plus, RefreshCw, Search, ShoppingBag } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { EmptyState, SmartImage, Spinner } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import { useCart } from '@/contexts/CartContext';
import { INGREDIENT_CATEGORIES } from '@/lib/constants';
import { apiFetch } from '@/lib/client/api';
import type { IngredientDTO } from '@/types/recipe';

const FALLBACK =
  'https://images.pexels.com/photos/1640777/pexels-photo-1640777.jpeg?auto=compress&cs=tinysrgb&w=400';

/** Ingredient card with quantity selector / cart controls. */
function IngredientCard({ ingredient }: { ingredient: IngredientDTO }) {
  const { addToCart, getCartItem, incrementQuantity, decrementQuantity } = useCart();
  const [quantity, setQuantity] = useState(1);

  const cartItem = getCartItem(ingredient._id);
  const isInCart = !!cartItem;

  const handleAddToCart = () => {
    addToCart(ingredient, quantity);
    setQuantity(1);
  };

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className="card flex flex-col transition-all duration-300 hover:shadow-soft-lg"
    >
      <div className="relative -mx-6 -mt-6 mb-4 h-40">
        <SmartImage
          src={ingredient.image?.url}
          fallback={FALLBACK}
          alt={ingredient.name}
          className="h-full w-full rounded-t-2xl object-cover"
        />
        <span className="absolute left-3 top-3 rounded-full bg-white/90 px-2 py-1 text-xs font-medium text-savora-green-600 backdrop-blur-sm">
          {ingredient.category}
        </span>
      </div>

      <div className="flex flex-1 flex-col">
        <h3 className="mb-1 font-serif font-semibold text-savora-brown-800">{ingredient.name}</h3>
        <p className="mb-2 text-sm text-savora-brown-500">
          ₹{ingredient.pricePerUnit} per {ingredient.unit}
        </p>

        {ingredient.description && (
          <p className="mb-4 line-clamp-2 flex-1 text-xs text-savora-brown-400">{ingredient.description}</p>
        )}

        <div className="mt-auto">
          {isInCart ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => decrementQuantity(ingredient._id)}
                  aria-label={`Decrease ${ingredient.name}`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-savora-beige-100 transition-colors hover:bg-savora-beige-200"
                >
                  <Minus className="h-4 w-4 text-savora-brown-600" />
                </button>
                <span className="w-8 text-center font-medium text-savora-brown-800">{cartItem.quantity}</span>
                <button
                  type="button"
                  onClick={() => incrementQuantity(ingredient._id)}
                  aria-label={`Increase ${ingredient.name}`}
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-savora-beige-100 transition-colors hover:bg-savora-beige-200"
                >
                  <Plus className="h-4 w-4 text-savora-brown-600" />
                </button>
              </div>
              <span className="text-sm font-medium text-savora-green-600">In cart</span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setQuantity(Math.max(1, quantity - 1))}
                  aria-label="Decrease quantity"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-savora-beige-100 transition-colors hover:bg-savora-beige-200"
                >
                  <Minus className="h-4 w-4 text-savora-brown-600" />
                </button>
                <span className="w-8 text-center font-medium text-savora-brown-800">{quantity}</span>
                <button
                  type="button"
                  onClick={() => setQuantity(quantity + 1)}
                  aria-label="Increase quantity"
                  className="flex h-8 w-8 items-center justify-center rounded-lg bg-savora-beige-100 transition-colors hover:bg-savora-beige-200"
                >
                  <Plus className="h-4 w-4 text-savora-brown-600" />
                </button>
              </div>

              <button type="button" onClick={handleAddToCart} className="btn-primary min-w-[5rem] flex-1 py-2 text-sm">
                Add
              </button>
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
}

/** Shopping (store) page: browse and add ingredients to the cart. */
export default function ShoppingPage() {
  const { user } = useAuth();
  const [ingredients, setIngredients] = useState<IngredientDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [error, setError] = useState<string | null>(null);

  const fetchIngredients = useCallback(
    async (searchTerm?: string) => {
      try {
        setLoading(true);
        setError(null);
        const data = await apiFetch<{ ingredients: IngredientDTO[] }>('/ingredients', {
          query: { category, search: searchTerm ?? search },
        });
        setIngredients(data.ingredients);
      } catch (err) {
        console.error('Failed to fetch ingredients:', err);
        setError('Failed to load ingredients. Please try again.');
        setIngredients([]);
      } finally {
        setLoading(false);
      }
    },
    // search is read on submit only
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [category]
  );

  useEffect(() => {
    fetchIngredients();
  }, [fetchIngredients]);

  const handleSeedIngredients = async () => {
    try {
      setSeeding(true);
      await apiFetch('/ingredients/seed', { method: 'POST' });
      await fetchIngredients();
    } catch (err) {
      console.error('Failed to seed ingredients:', err);
      setError('Failed to seed ingredients.');
    } finally {
      setSeeding(false);
    }
  };

  const handleSearch = (e: FormEvent) => {
    e.preventDefault();
    fetchIngredients(search);
  };

  const isAdmin = user?.role === 'admin';

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8">
        <h1 className="mb-2 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">Shopping</h1>
        <p className="text-savora-brown-500">Fresh ingredients delivered to your doorstep</p>
      </div>

      <div className="card mb-8">
        <form onSubmit={handleSearch} className="flex flex-col gap-4 sm:flex-row" role="search">
          <div className="relative flex-1">
            <Search className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ingredients..."
              aria-label="Search ingredients"
              maxLength={100}
              className="input pl-12"
            />
          </div>

          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            aria-label="Category"
            className="input sm:w-48"
          >
            <option value="">All Categories</option>
            {INGREDIENT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <button type="submit" className="btn-primary">
            Search
          </button>
        </form>
      </div>

      {loading ? (
        <div className="flex justify-center py-12">
          <Spinner size="lg" />
        </div>
      ) : error ? (
        <EmptyState
          icon={ShoppingBag}
          title={error}
          action={
            <button type="button" onClick={() => fetchIngredients()} className="btn-primary mt-4">
              Try Again
            </button>
          }
        />
      ) : ingredients.length === 0 ? (
        <EmptyState
          icon={ShoppingBag}
          title="No ingredients found"
          description={
            category || search
              ? 'Try adjusting your search or filters'
              : isAdmin
                ? 'Click below to load sample ingredients'
                : 'The store is being stocked. Please check back soon.'
          }
          action={
            !category && !search && isAdmin ? (
              <button
                type="button"
                onClick={handleSeedIngredients}
                disabled={seeding}
                className="btn-primary inline-flex items-center gap-2"
              >
                <RefreshCw className={`h-4 w-4 ${seeding ? 'animate-spin' : ''}`} />
                {seeding ? 'Loading ingredients...' : 'Load Sample Ingredients'}
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 sm:gap-6 lg:grid-cols-4">
          {ingredients.map((ingredient) => (
            <IngredientCard key={ingredient._id} ingredient={ingredient} />
          ))}
        </div>
      )}
    </div>
  );
}
