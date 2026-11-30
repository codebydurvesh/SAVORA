'use client';

import { Archive, ArchiveRestore, Check, Copy, Pencil, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Badge, Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import type { ShoppingListDTO } from '../types';

interface Props {
  list: ShoppingListDTO;
  shopMode: boolean;
  onShopMode: (v: boolean) => void;
  onRename: (name: string) => Promise<void>;
  onArchiveToggle: () => Promise<void>;
  onDuplicate: () => Promise<void>;
  onDelete: () => void;
}

const SOURCE_LABEL = { manual: 'Blank list', meal_plan: 'From a meal plan', recipes: 'From recipes' } as const;

/** Title (renamable), source, status and the list-level actions. */
export default function ListHeader({ list, shopMode, onShopMode, onRename, onArchiveToggle, onDuplicate, onDelete }: Props) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(list.name);
  const [busy, setBusy] = useState<string | null>(null);

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try {
      await fn();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-center gap-3">
        {editing ? (
          <form
            className="flex flex-1 items-center gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (name.trim() && name.trim() !== list.name) void run('rename', () => onRename(name.trim())).then(() => setEditing(false));
              else setEditing(false);
            }}
          >
            <input autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} aria-label="List name" className="input !py-2 font-serif text-xl" />
            <Button type="submit" size="sm" loading={busy === 'rename'} aria-label="Save name" leftIcon={<Check className="h-4 w-4" />}>
              Save
            </Button>
            <Button type="button" size="sm" variant="ghost" aria-label="Cancel rename" onClick={() => setEditing(false)}>
              <X className="h-4 w-4" />
            </Button>
          </form>
        ) : (
          <>
            <h2 className="min-w-0 truncate font-serif text-2xl font-bold text-savora-brown-800">{list.name}</h2>
            <button
              type="button"
              aria-label="Rename list"
              onClick={() => {
                setName(list.name);
                setEditing(true);
              }}
              className="rounded-lg p-1.5 text-savora-brown-400 hover:bg-savora-beige-100 hover:text-savora-brown-600"
            >
              <Pencil className="h-4 w-4" />
            </button>
            {list.status !== 'active' && <Badge variant={list.status === 'completed' ? 'green' : 'beige'}>{list.status === 'completed' ? 'Finished' : 'Archived'}</Badge>}
          </>
        )}
      </div>
      <p className="mt-1 text-sm text-savora-brown-500">
        {SOURCE_LABEL[list.source.type]}
        {list.servings.length > 0 && ` · ${list.servings.map((s) => s.title).slice(0, 3).join(', ')}${list.servings.length > 3 ? ` +${list.servings.length - 3}` : ''}`}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          role="switch"
          aria-checked={shopMode}
          onClick={() => onShopMode(!shopMode)}
          className={cn('rounded-full border px-3 py-1.5 text-sm font-medium transition-colors', shopMode ? 'border-savora-green-500 bg-savora-green-500 text-white' : 'border-savora-beige-300 text-savora-brown-600 hover:bg-savora-beige-100')}
        >
          Shop mode
        </button>
        <Button size="sm" variant="ghost" loading={busy === 'dup'} onClick={() => void run('dup', onDuplicate)} leftIcon={<Copy className="h-4 w-4" />}>
          Duplicate
        </Button>
        <Button size="sm" variant="ghost" loading={busy === 'arch'} onClick={() => void run('arch', onArchiveToggle)} leftIcon={list.status === 'archived' ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}>
          {list.status === 'archived' ? 'Restore' : 'Archive'}
        </Button>
        <Button size="sm" variant="danger" onClick={onDelete} leftIcon={<Trash2 className="h-4 w-4" />}>
          Delete
        </Button>
      </div>
    </div>
  );
}
