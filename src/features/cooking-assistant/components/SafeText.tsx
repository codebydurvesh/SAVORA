import Link from 'next/link';
import type { ReactNode } from 'react';

const INLINE_RE = /\*\*([^*]+)\*\*|\[([^\]]+)\]\((\/(?!\/)[^)\s]*)\)/g;

/** `**bold**` and `[label](/internal/path)` -> React nodes. Anything else (including HTML) stays plain text. */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const start = m.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    if (m[1] !== undefined) out.push(<strong key={`${keyBase}-b${i}`}>{m[1]}</strong>);
    else
      out.push(
        <Link key={`${keyBase}-l${i}`} href={m[3]} className="font-medium text-savora-green-600 underline underline-offset-2 hover:text-savora-green-700">
          {m[2]}
        </Link>
      );
    last = start + m[0].length;
    i++;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * Tiny safe renderer for assistant text: paragraphs, "-" / "1." lists, **bold** and internal links only.
 * It never uses dangerouslySetInnerHTML and only allows links that start with a single "/" (no external URLs, no javascript:).
 */
export default function SafeText({ text, className }: { text: string; className?: string }) {
  const lines = text.replace(/\r/g, '').split('\n');
  const blocks: ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  let para: string[] = [];

  const flushPara = () => {
    if (para.length) {
      const k = blocks.length;
      blocks.push(
        <p key={`p${k}`} className="whitespace-pre-wrap">
          {inline(para.join('\n'), `p${k}`)}
        </p>
      );
      para = [];
    }
  };
  const flushList = () => {
    if (list) {
      const k = blocks.length;
      const Tag = list.ordered ? 'ol' : 'ul';
      blocks.push(
        <Tag key={`l${k}`} className={list.ordered ? 'list-decimal space-y-1 pl-5' : 'list-disc space-y-1 pl-5'}>
          {list.items.map((it, j) => (
            <li key={j}>{inline(it, `l${k}-${j}`)}</li>
          ))}
        </Tag>
      );
      list = null;
    }
  };

  for (const line of lines) {
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      flushPara();
      const ordered = !bullet;
      if (list && list.ordered !== ordered) flushList();
      list ??= { ordered, items: [] };
      list.items.push((bullet ?? numbered)![1]);
    } else if (line.trim() === '') {
      flushPara();
      flushList();
    } else {
      flushList();
      para.push(line);
    }
  }
  flushPara();
  flushList();

  return <div className={`space-y-2 ${className ?? ''}`}>{blocks}</div>;
}
