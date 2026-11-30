import type { Metadata } from 'next';
import PantryClient from '@/features/pantry/components/PantryClient';

export const metadata: Metadata = {
  title: 'Pantry | SAVORA',
  description: 'Track what you have, cook it before it expires, and see how much food and money you save.',
};

export default function PantryPage() {
  return <PantryClient />;
}
