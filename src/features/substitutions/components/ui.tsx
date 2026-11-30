/**
 * Adapter over the shared UI primitives: the substitutions components import ONLY from here, so a change in a
 * primitive's props is fixed in one file. Also hosts the few small pieces this feature needs on top of them.
 */
export { Button, Badge, AiBadge, Card, Spinner, EmptyState, Tabs, PageHeader, Select, Input, useToast } from '@/components/ui';
export type { TabItem } from '@/components/ui';
export { cn as cx, formatCurrency } from '@/lib/utils';

import { Badge, AiBadge } from '@/components/ui';

/** "AI" vs "Smart rules" provenance badge (ARCHITECTURE 8). */
export function EngineBadge({ engine, className }: { engine: 'ai' | 'rules'; className?: string }) {
  if (engine === 'ai') return <AiBadge className={className} />;
  return (
    <Badge variant="beige" className={className} title="Computed by SAVORA's deterministic substitution engine">
      Smart rules
    </Badge>
  );
}
