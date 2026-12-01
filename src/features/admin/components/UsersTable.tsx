import { Ban, CheckCircle2, Trash2 } from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import type { AdminUserRow } from '../types';
import { formatCount, formatDate } from '../lib/format';
import { ResponsiveTable, type Column } from './shared';

/** Why the row's actions are unavailable (the server enforces the same rules and answers 403/409 anyway). */
export function lockReason(row: AdminUserRow, currentUserId?: string | null): string | null {
  if (row.role === 'admin') return 'Administrator accounts cannot be blocked or deleted here';
  if (currentUserId && row.id === currentUserId) return 'You cannot block or delete your own account';
  return null;
}

export interface UsersTableProps {
  rows: AdminUserRow[];
  /** the signed-in admin's id: that row is protected too */
  currentUserId?: string | null;
  /** id of the row with a request in flight */
  busyId?: string | null;
  onToggleBlock: (row: AdminUserRow) => void;
  onDelete: (row: AdminUserRow) => void;
}

/** Users list: table on desktop, stacked cards on phones. Every string is rendered as text (names and e-mails are user supplied). */
export default function UsersTable({ rows, currentUserId, busyId, onToggleBlock, onDelete }: UsersTableProps) {
  const columns: Column<AdminUserRow>[] = [
    {
      id: 'name',
      header: 'Name',
      noLabel: true,
      render: (u) => (
        <span className="flex flex-wrap items-center gap-2 font-medium text-savora-brown-800">
          <span className="min-w-0 break-words">{u.name}</span>
          {currentUserId && u.id === currentUserId && <Badge variant="beige">You</Badge>}
        </span>
      ),
    },
    { id: 'email', header: 'Email', className: 'lg:max-w-[16rem]', render: (u) => <span className="break-all text-savora-brown-600">{u.email}</span> },
    {
      id: 'role',
      header: 'Role',
      render: (u) => <Badge variant={u.role === 'admin' ? 'violet' : 'beige'}>{u.role === 'admin' ? 'Admin' : 'User'}</Badge>,
    },
    {
      id: 'status',
      header: 'Status',
      render: (u) => (
        <Badge variant={u.blocked ? 'red' : 'green'} data-testid="admin-user-status" data-status={u.blocked ? 'blocked' : 'active'}>
          {u.blocked ? 'Blocked' : 'Active'}
        </Badge>
      ),
    },
    { id: 'joined', header: 'Joined', render: (u) => <span className="whitespace-nowrap text-savora-brown-500">{formatDate(u.createdAt)}</span> },
    {
      id: 'lastLogin',
      header: 'Last login',
      render: (u) => <span className="whitespace-nowrap text-savora-brown-500">{formatDate(u.lastLoginAt, 'Never')}</span>,
    },
    { id: 'recipes', header: 'Recipes', render: (u) => <span className="tabular-nums">{formatCount(u.recipeCount)}</span> },
    {
      id: 'actions',
      header: 'Actions',
      noLabel: true,
      srOnlyHeader: true,
      render: (u) => {
        const locked = lockReason(u, currentUserId);
        const busy = busyId === u.id;
        const blockLabel = u.blocked ? 'Unblock' : 'Block';
        return (
          <span className="flex flex-wrap justify-end gap-2 lg:justify-start">
            {/* the tooltip sits on a wrapper: browsers do not show `title` on a disabled button */}
            <span title={locked ?? undefined} className="inline-flex">
              <Button
                size="sm"
                variant="outline"
                className="!px-3 !py-1.5"
                disabled={Boolean(locked) || busy}
                loading={busy}
                onClick={() => onToggleBlock(u)}
                aria-label={`${blockLabel} ${u.name}`}
                data-testid="admin-user-block"
                leftIcon={u.blocked ? <CheckCircle2 className="h-4 w-4" aria-hidden /> : <Ban className="h-4 w-4" aria-hidden />}
              >
                {blockLabel}
              </Button>
            </span>
            <span title={locked ?? undefined} className="inline-flex">
              <Button
                size="sm"
                variant="danger"
                className="!px-3 !py-1.5"
                disabled={Boolean(locked) || busy}
                onClick={() => onDelete(u)}
                aria-label={`Delete ${u.name}`}
                data-testid="admin-user-delete"
                leftIcon={<Trash2 className="h-4 w-4" aria-hidden />}
              >
                Delete
              </Button>
            </span>
          </span>
        );
      },
    },
  ];

  return (
    <ResponsiveTable
      caption="Registered users"
      columns={columns}
      rows={rows}
      rowKey={(u) => u.id}
      rowAttrs={(u) => ({ 'data-testid': 'admin-user-row', 'data-email': u.email, 'data-user-id': u.id })}
    />
  );
}
