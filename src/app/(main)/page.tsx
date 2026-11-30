'use client';

import { motion } from 'framer-motion';
import {
  Apple,
  ArrowRight,
  CalendarDays,
  Compass,
  ListChecks,
  MessageCircle,
  Refrigerator,
  Repeat,
  ShoppingBag,
  Sparkles,
  UserCog,
  Utensils,
} from 'lucide-react';
import Link from 'next/link';
import HomeRecommendations from '@/features/recommendations/components/HomeRecommendations';

const FEATURES = [
  {
    icon: Utensils,
    title: 'Discover Recipes',
    description: 'Explore curated recipes for every taste and occasion',
  },
  {
    icon: CalendarDays,
    title: 'Plan Your Meals',
    description: 'Organize your weekly meals with our smart planner',
  },
  {
    icon: ShoppingBag,
    title: 'Shop Ingredients',
    description: 'Get fresh ingredients delivered to your doorstep',
  },
];

const SMART_FEATURES = [
  {
    href: '/discover',
    icon: Compass,
    title: 'Smart Discovery',
    description: 'Recipe picks tuned to your taste, diet and what you already cook.',
  },
  {
    href: '/substitutions',
    icon: Repeat,
    title: 'Ingredient Substitutions',
    description: 'Out of something? Get the best swap with the right ratio.',
  },
  {
    href: '/pantry',
    icon: Refrigerator,
    title: 'Pantry & Food Waste',
    description: 'Track what you have and cook it before it expires.',
  },
  {
    href: '/nutrition',
    icon: Apple,
    title: 'Nutrition Insights',
    description: 'Calories, macros and daily goals for every recipe and meal.',
  },
  {
    href: '/meal-planner',
    icon: CalendarDays,
    title: 'Weekly Meal Planner',
    description: 'Balanced weekly plans that respect your budget and targets.',
  },
  {
    href: '/dietary',
    icon: UserCog,
    title: 'Dietary Profile',
    description: 'Diet type, allergies and goals that personalise everything.',
  },
  {
    href: '/shopping-list',
    icon: ListChecks,
    title: 'Smart Shopping Lists',
    description: 'One tap from plan to list, grouped by aisle and pantry-aware.',
  },
  {
    href: '/assistant',
    icon: MessageCircle,
    title: 'Cooking Assistant',
    description: 'A friendly chat companion for tips, timings and troubleshooting.',
  },
];

/** Home page: minimal, premium landing page with a welcome message. */
export default function HomePage() {
  return (
    <div className="relative">
      {/* Hero Section */}
      <section className="relative flex min-h-[80vh] items-center justify-center bg-grid">
        {/* Subtle gradient overlay */}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-savora-cream via-savora-beige-50/50 to-savora-cream" />

        <div className="relative z-10 mx-auto max-w-4xl px-4 text-center sm:px-6 lg:px-8">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.8, ease: 'easeOut' }}
          >
            <h1 className="mb-6 text-5xl font-serif font-bold text-savora-brown-800 sm:text-6xl md:text-7xl">Welcome.</h1>

            {/* Tagline with dots */}
            <div className="mb-8 flex items-center justify-center space-x-4">
              <span className="text-lg font-medium text-savora-brown-600 sm:text-xl">cook</span>
              <span className="h-1.5 w-1.5 rounded-full bg-savora-green-500" />
              <span className="text-lg font-medium text-savora-brown-600 sm:text-xl">plan</span>
              <span className="h-1.5 w-1.5 rounded-full bg-savora-green-500" />
              <span className="text-lg font-medium text-savora-brown-600 sm:text-xl">eat</span>
            </div>

            <p className="mx-auto mb-10 max-w-2xl text-lg leading-relaxed text-savora-brown-500">
              Your personal recipe manager and meal planner. Discover delicious recipes, organize your weekly meals,
              and shop for fresh ingredients—all in one place.
            </p>

            <div className="flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Link href="/recipes" className="btn-primary group inline-flex items-center gap-2">
                Explore Recipes
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </Link>
              <Link href="/meal-planner" className="btn-secondary inline-flex items-center gap-2">
                Start Planning
              </Link>
            </div>
          </motion.div>
        </div>

        <div className="pointer-events-none absolute bottom-0 left-0 right-0 h-32 bg-gradient-to-t from-savora-cream to-transparent" />
      </section>

      {/* Personalised recommendations (feature slot - renders nothing until the feature is enabled) */}
      <HomeRecommendations />

      {/* Features Section */}
      <section className="px-4 py-20 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-6xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
            className="mb-16 text-center"
          >
            <h2 className="mb-4 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">Everything you need</h2>
            <p className="mx-auto max-w-xl text-savora-brown-500">
              From recipe discovery to meal planning and ingredient shopping, we&apos;ve got you covered.
            </p>
          </motion.div>

          <div className="grid gap-8 md:grid-cols-3">
            {FEATURES.map((feature, index) => (
              <motion.div
                key={feature.title}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.6, delay: index * 0.1 }}
                className="card transition-shadow duration-300 hover:shadow-soft-lg"
              >
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-savora-green-50">
                  <feature.icon className="h-6 w-6 text-savora-green-600" />
                </div>
                <h3 className="mb-2 text-xl font-serif font-semibold text-savora-brown-800">{feature.title}</h3>
                <p className="leading-relaxed text-savora-brown-500">{feature.description}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Smart features showcase */}
      <section className="bg-savora-beige-50 px-4 py-20 sm:px-6 lg:px-8" aria-labelledby="smart-heading">
        <div className="mx-auto max-w-6xl">
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true }}
            transition={{ duration: 0.6 }}
            className="mb-14 text-center"
          >
            <span className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-savora-green-50 px-3 py-1 text-xs font-medium text-savora-green-600">
              <Sparkles className="h-3.5 w-3.5" aria-hidden /> Smart kitchen
            </span>
            <h2 id="smart-heading" className="mb-4 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">
              Eight smart ways to cook better
            </h2>
            <p className="mx-auto max-w-2xl text-savora-brown-500">
              Personalised tools that work with the food you already love - from nutrition and allergies to pantry and
              planning.
            </p>
          </motion.div>

          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {SMART_FEATURES.map((f, index) => (
              <motion.div
                key={f.href}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ duration: 0.5, delay: (index % 4) * 0.08 }}
              >
                <Link
                  href={f.href}
                  className="card group flex h-full flex-col transition-all duration-300 hover:-translate-y-0.5 hover:shadow-soft-lg"
                >
                  <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-savora-green-50 transition-colors group-hover:bg-savora-green-100">
                    <f.icon className="h-5 w-5 text-savora-green-600" aria-hidden />
                  </div>
                  <h3 className="mb-1.5 text-lg font-serif font-semibold text-savora-brown-800">{f.title}</h3>
                  <p className="mb-4 flex-1 text-sm leading-relaxed text-savora-brown-500">{f.description}</p>
                  <span className="inline-flex items-center gap-1 text-sm font-medium text-savora-green-600">
                    Open
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" aria-hidden />
                  </span>
                </Link>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Bottom CTA */}
      <section className="bg-savora-beige-100 px-4 py-20 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
          className="mx-auto max-w-3xl text-center"
        >
          <h2 className="mb-4 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">Ready to start cooking?</h2>
          <p className="mb-8 text-savora-brown-500">Join SAVORA today and transform the way you cook and plan meals.</p>
          <Link href="/signup" className="btn-primary inline-flex items-center gap-2">
            Get Started Free
          </Link>
        </motion.div>
      </section>
    </div>
  );
}
