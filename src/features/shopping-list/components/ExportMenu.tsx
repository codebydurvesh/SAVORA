'use client';

import { Copy, Download, MessageCircle, Printer, Share2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button, useToast } from '@/components/ui';
import { toCSV, toPlainText, toWhatsAppUrl } from '../lib/exporters';
import type { ShoppingListDTO } from '../types';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }
}

/** Print, copy as text, CSV download, WhatsApp share. */
export default function ExportMenu({ list }: { list: ShoppingListDTO }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  const text = () => toPlainText(list);
  const item = 'flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm text-savora-brown-700 hover:bg-savora-beige-100';

  return (
    <div ref={ref} className="relative">
      <Button variant="outline" size="sm" onClick={() => setOpen((v) => !v)} aria-haspopup="menu" aria-expanded={open} leftIcon={<Share2 className="h-4 w-4" />}>
        Export
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-2 w-56 overflow-hidden rounded-xl border border-savora-beige-200 bg-white py-1 shadow-soft-lg">
          <button
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              window.print();
            }}
          >
            <Printer className="h-4 w-4" aria-hidden /> Print
          </button>
          <button
            role="menuitem"
            className={item}
            onClick={async () => {
              setOpen(false);
              if (await copyText(text())) toast.success('Copied', 'Paste the list anywhere.');
              else toast.error('Could not copy', 'Your browser blocked clipboard access.');
            }}
          >
            <Copy className="h-4 w-4" aria-hidden /> Copy as text
          </button>
          <button
            role="menuitem"
            className={item}
            onClick={() => {
              setOpen(false);
              const blob = new Blob(['\uFEFF', toCSV(list)], { type: 'text/csv;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `${list.name.replace(/[^\w-]+/g, '-').slice(0, 40) || 'shopping-list'}.csv`;
              a.click();
              URL.revokeObjectURL(url);
            }}
          >
            <Download className="h-4 w-4" aria-hidden /> Download CSV
          </button>
          <a role="menuitem" className={item} href={toWhatsAppUrl(text())} target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>
            <MessageCircle className="h-4 w-4" aria-hidden /> Share on WhatsApp
          </a>
        </div>
      )}
    </div>
  );
}
