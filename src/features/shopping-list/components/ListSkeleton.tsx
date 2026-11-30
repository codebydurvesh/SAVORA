import { Card } from '@/components/ui';

/** Loading placeholder shown while the page / a list loads. */
export default function ListSkeleton() {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8" aria-busy="true" aria-label="Loading your shopping lists">
      <div className="mb-8 space-y-3">
        <div className="skeleton h-10 w-64" />
        <div className="skeleton h-4 w-96 max-w-full" />
      </div>
      <div className="grid gap-6 lg:grid-cols-[18rem_1fr_20rem]">
        <Card className="hidden space-y-3 lg:block">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-14 w-full" />
          ))}
        </Card>
        <Card className="space-y-3">
          <div className="skeleton h-8 w-1/2" />
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="skeleton h-12 w-full" />
          ))}
        </Card>
        <Card className="hidden space-y-3 lg:block">
          <div className="skeleton h-10 w-1/2" />
          <div className="skeleton h-3 w-full" />
          <div className="skeleton h-24 w-full" />
        </Card>
      </div>
    </div>
  );
}
