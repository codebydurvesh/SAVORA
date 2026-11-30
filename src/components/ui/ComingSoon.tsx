'use client';

import { motion } from 'framer-motion';
import { ArrowLeft, Sparkles, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { buttonClasses } from './Button';

export interface ComingSoonProps {
  title: string;
  description: string;
  icon: LucideIcon;
  /** bullet list of what the feature will do */
  highlights?: string[];
}

/** Polished placeholder shown on feature routes until the feature agent replaces the page. */
export default function ComingSoon({ title, description, icon: Icon, highlights = [] }: ComingSoonProps) {
  return (
    <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5 }}
        className="card text-center"
      >
        <div className="mx-auto mb-6 flex h-20 w-20 items-center justify-center rounded-2xl bg-savora-green-50">
          <Icon className="h-10 w-10 text-savora-green-600" aria-hidden />
        </div>
        <span className="mb-4 inline-flex items-center gap-1.5 rounded-full bg-savora-beige-100 px-3 py-1 text-xs font-medium text-savora-brown-600">
          <Sparkles className="h-3.5 w-3.5" aria-hidden /> Coming soon
        </span>
        <h1 className="mb-3 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">{title}</h1>
        <p className="mx-auto mb-8 max-w-xl leading-relaxed text-savora-brown-500">{description}</p>

        {highlights.length > 0 && (
          <ul className="mx-auto mb-8 max-w-md space-y-3 text-left">
            {highlights.map((h) => (
              <li key={h} className="flex items-start gap-3 text-savora-brown-600">
                <span className="mt-2 h-2 w-2 shrink-0 rounded-full bg-savora-green-500" />
                <span>{h}</span>
              </li>
            ))}
          </ul>
        )}

        <Link href="/" className={buttonClasses('secondary', 'md', 'gap-2')}>
          <ArrowLeft className="h-4 w-4" /> Back to home
        </Link>
      </motion.div>
    </div>
  );
}
