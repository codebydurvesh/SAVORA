import { Spinner } from '@/components/ui';

/** Shown while the recipe is read for cook mode. */
export default function Loading() {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-savora-cream">
      <Spinner size="lg" label="Preparing cook mode" />
    </div>
  );
}
