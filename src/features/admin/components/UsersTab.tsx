'use client';

import { Search, Users } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Card, EmptyState, Input, Select, useToast } from '@/components/ui';
import { useAuth } from '@/contexts/AuthContext';
import useDebounce from '@/hooks/useDebounce';
import { deleteAdminUser, revalidateAdmin, setUserBlocked, type UserStatusFilter } from '../client';
import { useAdminUsers } from '../hooks/useAdminData';
import { errorMessage } from '../lib/format';
import type { AdminUserRow } from '../types';
import ConfirmDeleteModal from './ConfirmDeleteModal';
import { ErrorState, Pagination, SkeletonRows } from './shared';
import UsersTable from './UsersTable';

const STATUS_OPTIONS = [
  { value: 'all', label: 'All users' },
  { value: 'active', label: 'Active only' },
  { value: 'blocked', label: 'Blocked only' },
];

/** Users tab: debounced search, status filter, paginated table, block / unblock and a confirmed delete. */
export default function UsersTab() {
  const toast = useToast();
  const { user: me } = useAuth();
  const [searchText, setSearchText] = useState('');
  const search = useDebounce(searchText.trim(), 350);
  const [status, setStatus] = useState<UserStatusFilter>('all');
  const [page, setPage] = useState(1);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<AdminUserRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const { data, error, isLoading, isValidating, mutate } = useAdminUsers({ search, status, page });

  // the last row of the last page was removed: step back instead of showing an empty page
  useEffect(() => {
    if (data && data.items.length === 0 && page > 1) setPage(Math.max(1, Math.min(page - 1, data.pagination.pages || 1)));
  }, [data, page]);

  const toggleBlock = useCallback(
    async (row: AdminUserRow) => {
      setBusyId(row.id);
      try {
        await setUserBlocked(row.id, !row.blocked);
        toast.success(row.blocked ? 'User unblocked' : 'User blocked', row.name);
        await revalidateAdmin('admin-users', 'admin-overview');
      } catch (err) {
        toast.error('Could not update the user', errorMessage(err));
      } finally {
        setBusyId(null);
      }
    },
    [toast]
  );

  const cancelDelete = useCallback(() => setPendingDelete(null), []);

  const confirmDelete = useCallback(async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await deleteAdminUser(pendingDelete.id);
      toast.success('User deleted', pendingDelete.name);
      setPendingDelete(null);
      await revalidateAdmin('admin-users', 'admin-overview', 'admin-recipes');
    } catch (err) {
      toast.error('Could not delete the user', errorMessage(err));
      setPendingDelete(null);
    } finally {
      setDeleting(false);
    }
  }, [pendingDelete, toast]);

  const filtered = search !== '' || status !== 'all';

  return (
    <Card className="!p-4 sm:!p-6">
      <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <Input
            label="Search users"
            type="search"
            value={searchText}
            onChange={(e) => {
              setSearchText(e.target.value);
              setPage(1);
            }}
            placeholder="Name or email"
            maxLength={100}
            icon={<Search className="h-4 w-4" aria-hidden />}
            data-testid="admin-users-search"
            autoComplete="off"
          />
        </div>
        <div className="sm:w-48">
          <Select
            label="Status"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value as UserStatusFilter);
              setPage(1);
            }}
            options={STATUS_OPTIONS}
            data-testid="admin-users-status"
          />
        </div>
      </div>

      {error && !data ? (
        <ErrorState title="Could not load users" message={errorMessage(error)} onRetry={() => void mutate()} />
      ) : isLoading || !data ? (
        <SkeletonRows label="Loading users" />
      ) : data.items.length === 0 ? (
        <EmptyState
          icon={Users}
          title={filtered ? 'No users match' : 'No users yet'}
          description={filtered ? 'Try a different name, email or status.' : 'Accounts appear here as people sign up.'}
          className="!py-10"
        />
      ) : (
        <div className={isValidating ? 'opacity-70 transition-opacity' : 'transition-opacity'} aria-busy={isValidating}>
          {error && <ErrorState title="Showing older data" message={errorMessage(error)} onRetry={() => void mutate()} />}
          <UsersTable rows={data.items} currentUserId={me?._id} busyId={busyId} onToggleBlock={toggleBlock} onDelete={setPendingDelete} />
          <Pagination page={data.pagination.page} pages={data.pagination.pages} total={data.pagination.total} onPage={setPage} busy={isValidating} />
        </div>
      )}

      <ConfirmDeleteModal
        open={pendingDelete !== null}
        title="Delete this user?"
        subject={pendingDelete ? `${pendingDelete.name} (${pendingDelete.email})` : ''}
        confirmLabel="Delete user"
        busy={deleting}
        onCancel={cancelDelete}
        onConfirm={confirmDelete}
      >
        <p>
          The account is removed together with everything it owns: their recipes (and the recipe images), comments and likes,
          favourites, meal plans, pantry, shopping lists, food log, chat history and every signed-in session.
        </p>
        {pendingDelete && pendingDelete.recipeCount > 0 && (
          <p className="mt-2 font-medium text-red-700">{`This includes ${pendingDelete.recipeCount.toLocaleString('en-IN')} published recipe${pendingDelete.recipeCount === 1 ? '' : 's'}.`}</p>
        )}
      </ConfirmDeleteModal>
    </Card>
  );
}
