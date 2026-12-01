import { Heart, MessageCircle, Pencil, Trash2 } from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import type { AdminRecipeRow } from '../types';
import { formatCount, formatDate } from '../lib/format';
import { ResponsiveTable, Thumb, type Column } from './shared';

export interface RecipesTableProps {
  rows: AdminRecipeRow[];
  busyId?: string | null;
  onEdit: (row: AdminRecipeRow) => void;
  onDelete: (row: AdminRecipeRow) => void;
}

/** Recipes list: table on desktop, stacked cards on phones. Titles / authors are user supplied: text children and `alt` only. */
export default function RecipesTable({ rows, busyId, onEdit, onDelete }: RecipesTableProps) {
  const columns: Column<AdminRecipeRow>[] = [
    {
      id: 'image',
      header: 'Image',
      noLabel: true,
      className: 'lg:w-16',
      render: (r) => <Thumb src={r.imageUrl} alt={r.title} />,
    },
    {
      id: 'title',
      header: 'Title',
      noLabel: true,
      className: 'lg:max-w-[18rem]',
      render: (r) => (
        <span className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-words font-medium text-savora-brown-800" data-testid="admin-recipe-title-cell">
            {r.title}
          </span>
          {r.source === 'ai' && <Badge variant="violet">AI</Badge>}
        </span>
      ),
    },
    { id: 'category', header: 'Category', render: (r) => <Badge variant="green">{r.category}</Badge> },
    { id: 'author', header: 'Author', render: (r) => <span className="text-savora-brown-600">{r.authorName}</span> },
    {
      id: 'engagement',
      header: 'Likes / comments',
      render: (r) => (
        <span className="inline-flex items-center gap-3 tabular-nums text-savora-brown-600">
          <span className="inline-flex items-center gap-1" title="Likes">
            <Heart className="h-3.5 w-3.5 text-savora-brown-400" aria-hidden />
            <span className="sr-only">Likes</span>
            {formatCount(r.likeCount)}
          </span>
          <span className="inline-flex items-center gap-1" title="Comments">
            <MessageCircle className="h-3.5 w-3.5 text-savora-brown-400" aria-hidden />
            <span className="sr-only">Comments</span>
            {formatCount(r.commentCount)}
          </span>
        </span>
      ),
    },
    { id: 'created', header: 'Created', render: (r) => <span className="whitespace-nowrap text-savora-brown-500">{formatDate(r.createdAt)}</span> },
    {
      id: 'actions',
      header: 'Actions',
      noLabel: true,
      srOnlyHeader: true,
      render: (r) => {
        const busy = busyId === r.id;
        return (
          <span className="flex flex-wrap justify-end gap-2 lg:justify-start">
            <Button
              size="sm"
              variant="outline"
              className="!px-3 !py-1.5"
              disabled={busy}
              onClick={() => onEdit(r)}
              aria-label={`Edit ${r.title}`}
              data-testid="admin-recipe-edit"
              leftIcon={<Pencil className="h-4 w-4" aria-hidden />}
            >
              Edit
            </Button>
            <Button
              size="sm"
              variant="danger"
              className="!px-3 !py-1.5"
              disabled={busy}
              loading={busy}
              onClick={() => onDelete(r)}
              aria-label={`Delete ${r.title}`}
              data-testid="admin-recipe-delete"
              leftIcon={<Trash2 className="h-4 w-4" aria-hidden />}
            >
              Delete
            </Button>
          </span>
        );
      },
    },
  ];

  return (
    <ResponsiveTable
      caption="Recipes"
      columns={columns}
      rows={rows}
      rowKey={(r) => r.id}
      rowAttrs={(r) => ({ 'data-testid': 'admin-recipe-row', 'data-title': r.title, 'data-recipe-id': r.id })}
    />
  );
}
