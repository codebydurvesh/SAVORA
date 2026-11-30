'use client';

import { LockOpen } from 'lucide-react';
import { useState } from 'react';
import useSWR from 'swr';
import { Badge, Button, Card, Modal, useToast } from '@/components/ui';
import { fetchLocks, unlockLock } from '../client';
import type { LockDTO } from '../types';

const KIND_LABEL: Record<LockDTO['kind'], string> = { pair: 'Account + IP', ip: 'IP cool-down', device: 'Trusted device' };

function remaining(lockUntil: string): string {
  const s = Math.max(0, Math.round((Date.parse(lockUntil) - Date.now()) / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

/** Active smart-lockout locks with an audited Unlock action. */
export default function LockoutsPanel({ paused }: { paused: boolean }) {
  const toast = useToast();
  const { data, error, mutate } = useSWR('security-locks', fetchLocks, {
    refreshInterval: paused ? 0 : 10_000,
    revalidateOnFocus: false,
    shouldRetryOnError: false,
  });
  const [target, setTarget] = useState<LockDTO | null>(null);
  const [busy, setBusy] = useState(false);

  const confirm = async () => {
    if (!target) return;
    setBusy(true);
    try {
      await unlockLock(target.id);
      toast.success('Lock removed', `${target.emailMasked ?? target.ip ?? 'The client'} can try again now.`);
      setTarget(null);
      await mutate();
    } catch (err) {
      toast.error('Could not unlock', err instanceof Error ? err.message : undefined);
    } finally {
      setBusy(false);
    }
  };

  const locks = data?.locks ?? [];
  return (
    <Card>
      <div className="mb-4 flex items-center justify-between">
        <h2 className="font-serif text-xl font-semibold text-savora-brown-800">Active lockouts</h2>
        <Badge variant={locks.length ? 'amber' : 'green'}>{locks.length ? `${locks.length} active` : 'none'}</Badge>
      </div>
      <p className="mb-3 text-xs text-savora-brown-500">
        Locks are keyed per (account, IP): an attacker locks only their own address, never the real owner (trusted devices are exempt).
      </p>
      {error ? (
        <p className="rounded-xl bg-red-50 p-3 text-sm text-red-600">Could not load lockouts.</p>
      ) : locks.length === 0 ? (
        <p className="py-4 text-center text-sm text-savora-brown-400">No active lockouts.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-savora-brown-400">
              <tr>
                <th className="pb-2 pr-3 font-medium">Scope</th>
                <th className="pb-2 pr-3 font-medium">Account</th>
                <th className="pb-2 pr-3 font-medium">IP</th>
                <th className="pb-2 pr-3 font-medium">Strikes</th>
                <th className="pb-2 pr-3 font-medium">Unlocks in</th>
                <th className="pb-2" />
              </tr>
            </thead>
            <tbody>
              {locks.map((l) => (
                <tr key={l.id} className="border-t border-savora-beige-200">
                  <td className="py-2 pr-3">{KIND_LABEL[l.kind]}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{l.emailMasked ?? '-'}</td>
                  <td className="py-2 pr-3 font-mono text-xs">{l.ip ?? '-'}</td>
                  <td className="py-2 pr-3">{l.strikes}</td>
                  <td className="py-2 pr-3 text-savora-brown-500">{remaining(l.lockUntil)}</td>
                  <td className="py-2 text-right">
                    <Button size="sm" variant="outline" leftIcon={<LockOpen className="h-4 w-4" aria-hidden />} onClick={() => setTarget(l)}>
                      Unlock
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <Modal open={!!target} onClose={() => setTarget(null)} title="Unlock this client?" size="sm">
        <p className="mb-5 text-sm text-savora-brown-600">
          This forgets the lock and its strike history for {target?.emailMasked ?? target?.ip}. The action is recorded in the audit log.
        </p>
        <div className="flex justify-end gap-3">
          <Button variant="ghost" onClick={() => setTarget(null)}>
            Cancel
          </Button>
          <Button loading={busy} onClick={confirm}>
            Unlock
          </Button>
        </div>
      </Modal>
    </Card>
  );
}
