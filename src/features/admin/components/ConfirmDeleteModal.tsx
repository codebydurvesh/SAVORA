'use client';

import { AlertTriangle } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button, Modal } from '@/components/ui';

export interface ConfirmDeleteModalProps {
  open: boolean;
  /** static heading, e.g. "Delete this user?" */
  title: string;
  /** the entity being deleted, shown in bold (user supplied text: rendered as a React child only) */
  subject: string;
  /** what else disappears with it */
  children: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  /** MUST be stable (useCallback): Modal re-runs its focus effect whenever it changes */
  onCancel: () => void;
  onConfirm: () => void;
}

/** Styled confirmation dialog (replaces `window.confirm`, which the admin panel never uses). */
export default function ConfirmDeleteModal({ open, title, subject, children, confirmLabel, busy, onCancel, onConfirm }: ConfirmDeleteModalProps) {
  return (
    <Modal open={open} onClose={onCancel} title={title} size="sm">
      <div data-testid="admin-confirm-dialog" className="mt-3">
        <p className="flex items-start gap-2 rounded-xl bg-red-50 p-3 text-sm text-red-700">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>This cannot be undone.</span>
        </p>
        <p className="mt-4 break-words font-semibold text-savora-brown-800" data-testid="admin-confirm-subject">
          {subject}
        </p>
        <div className="mt-2 text-sm text-savora-brown-600">{children}</div>
        <div className="mt-6 flex justify-end gap-3">
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={busy} data-testid="admin-confirm-cancel">
            Cancel
          </Button>
          <Button
            size="sm"
            loading={busy}
            onClick={onConfirm}
            data-testid="admin-confirm-delete"
            className="!bg-red-600 !text-white hover:!bg-red-700 focus-visible:!ring-red-300"
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
