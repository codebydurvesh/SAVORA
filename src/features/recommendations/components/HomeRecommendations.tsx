'use client';

import { ArrowRight, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useForYou } from '../hooks/useRecommendations';
import RecCard, { RecCardSkeleton } from './RecCard';

/**
 * Home slot: "Picked for you" (personalised) or "Trending now" (guests / new users).
 * Renders nothing on error or when there is nothing to show, so it can never break the Home page.
 */
export default function HomeRecommendations() {
  const { data, error, isLoading } = useForYou({ mode: 'balanced', limit: 6 });

  if (error) return null;
  if (!isLoading && (!data || data.items.length === 0)) return null;

  const personalised = data?.meta.personalised ?? false;
  return (
    <section aria-labelledby="home-recs-title" className="px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-6xl">
        <div className="mb-6 flex items-end justify-between gap-4">
          <div>
            <h2
              id="home-recs-title"
              className="flex items-center gap-2 font-serif text-2xl font-bold text-savora-brown-800 sm:text-3xl"
            >
              <Sparkles className="h-6 w-6 text-savora-green-600" aria-hidden />
              {personalised ? 'Picked for you' : 'Trending now'}
            </h2>
            <p className="mt-1 text-sm text-savora-brown-500">
              {personalised ? 'Based on what you cook, like and keep in your pantry.' : 'What other cooks are making right now.'}
            </p>
          </div>
          <Link
            href="/discover"
            className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-savora-green-600 hover:text-savora-green-700"
          >
            See all <ArrowRight className="h-4 w-4" aria-hidden />
          </Link>
        </div>
        <div className="-mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-3 scrollbar-hide sm:mx-0 sm:px-0">
          {isLoading || !data
            ? Array.from({ length: 4 }, (_, i) => (
                <div key={i} className="w-64 shrink-0 snap-start">
                  <RecCardSkeleton compact />
                </div>
              ))
            : data.items.map((item) => (
                <div key={item.recipe._id} className="w-64 shrink-0 snap-start">
                  <RecCard item={item} source="home" compact className="h-full" />
                </div>
              ))}
        </div>
      </div>
    </section>
  );
}
