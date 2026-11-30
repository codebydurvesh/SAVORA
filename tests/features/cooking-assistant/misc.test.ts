import * as React from 'react';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// vitest compiles TSX with the classic JSX runtime (tsconfig has jsx: preserve), which expects a global React
(globalThis as { React?: unknown }).React = React;

// next/link needs no router for static markup, but keep the test hermetic
vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: unknown; className?: string }) => createElement('a', { href, className }, children as never),
}));

import GlossaryText from '@/features/cooking-assistant/components/GlossaryText';
import SafeText from '@/features/cooking-assistant/components/SafeText';
import { toAssistantProfile, toCookRecipe } from '@/features/cooking-assistant/lib/adapt';
import { baseMime, extForMime, isLikelyHallucination, sniffAudio } from '@/features/cooking-assistant/lib/audioGuard';
import { chunkForSpeech } from '@/features/cooking-assistant/hooks/useSpeechSynthesis';
import { extractTemperatures, extractTimers } from '@/features/cooking-assistant/lib/timerExtractor';

const html = (text: string) => renderToStaticMarkup(createElement(SafeText, { text }));

describe('SafeText', () => {
  it('renders paragraphs, bold, lists and internal links', () => {
    const out = html('Use **ghee** instead.\n\n- one\n- two\n\n1. first\n2. second\n\n[Full guide](/substitutions?ingredient=milk)');
    expect(out).toContain('<strong>ghee</strong>');
    expect(out).toContain('<ul');
    expect(out).toContain('<li>one</li>');
    expect(out).toContain('<ol');
    expect(out).toContain('href="/substitutions?ingredient=milk"');
  });
  it('escapes HTML and never links to external or javascript: URLs', () => {
    const out = html('<img src=x onerror=alert(1)> <script>alert(2)</script> [bad](javascript:alert(3)) [ext](https://evil.test) [proto](//evil.test)');
    expect(out).not.toContain('<img');
    expect(out).not.toContain('<script');
    expect(out).toContain('&lt;img');
    expect(out).not.toContain('href="javascript');
    expect(out).not.toContain('href="https://evil.test"');
    expect(out).not.toContain('href="//evil.test"');
  });
  it('handles empty text', () => expect(html('')).toBe('<div class="space-y-2 "></div>'));
});

describe('GlossaryText', () => {
  it('wraps glossary terms, timers and temperatures', () => {
    const text = 'Preheat to 350°F (175°C), then sauté the onions and simmer for 10 minutes.';
    const out = renderToStaticMarkup(createElement(GlossaryText, { text, timers: extractTimers(text), temps: extractTemperatures(text) }));
    expect(out).toContain('sauté');
    expect(out).toContain('aria-expanded="false"'); // the term buttons
    expect(out).toContain('175°C / 350°F');
    expect(out).toContain('10 minutes');
    expect(out.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ')).toContain('then sauté the onions and simmer for');
  });
  it('is plain text when nothing matches', () => {
    const out = renderToStaticMarkup(createElement(GlossaryText, { text: 'Mix everything.' }));
    expect(out).toContain('Mix everything.');
    expect(out).not.toContain('<button');
  });
});

describe('audioGuard', () => {
  const bytes = (...head: number[]) => {
    const b = new Uint8Array(64);
    b.set(head);
    return b;
  };
  it('sniffs real audio containers and rejects other data', () => {
    expect(sniffAudio(bytes(0x1a, 0x45, 0xdf, 0xa3))).toBe(true); // webm
    expect(sniffAudio(bytes(0x4f, 0x67, 0x67, 0x53))).toBe(true); // OggS
    expect(sniffAudio(bytes(0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70))).toBe(true); // mp4
    expect(sniffAudio(bytes(0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x41, 0x56, 0x45))).toBe(true); // wav
    expect(sniffAudio(bytes(0x49, 0x44, 0x33))).toBe(true); // mp3 id3
    expect(sniffAudio(bytes(0x4d, 0x5a, 0x90, 0))).toBe(false); // exe
    expect(sniffAudio(bytes(0x25, 0x50, 0x44, 0x46))).toBe(false); // pdf
    expect(sniffAudio(new Uint8Array(4))).toBe(false);
  });
  it('normalises mime types', () => {
    expect(baseMime('Audio/WebM;codecs=opus')).toBe('audio/webm');
    expect(extForMime('audio/mp4')).toBe('mp4');
    expect(extForMime('application/pdf')).toBeNull();
  });
  it('detects Whisper silence hallucinations', () => {
    for (const t of ['Thank you.', 'thanks for watching!', 'You', '', '  ...  ']) expect(isLikelyHallucination(t)).toBe(true);
    for (const t of ['next step', 'how much salt', 'thank you for the recipe chef']) expect(isLikelyHallucination(t)).toBe(false);
  });
});

describe('adapters', () => {
  it('adapts a lean recipe document and sorts steps', () => {
    const r = toCookRecipe({
      _id: '64b000000000000000000009',
      title: 'Test',
      servings: 0,
      steps: [{ stepNumber: 2, instruction: ' second ' }, { stepNumber: 1, instruction: 'first' }, { stepNumber: 3, instruction: '   ' }],
      ingredients: [{ name: ' Salt ', quantity: '1 tsp' }, { name: '', quantity: 'x' }],
      allergens: ['milk', 3 as unknown as string],
      image: { url: 'https://images.pexels.com/x.jpg' },
    });
    expect(r.id).toBe('64b000000000000000000009');
    expect(r.servings).toBe(1);
    expect(r.steps).toEqual([{ number: 1, text: 'first' }, { number: 2, text: 'second' }]);
    expect(r.ingredients).toEqual([{ name: 'Salt', quantity: '1 tsp', foodId: undefined, grams: undefined }]);
    expect(r.allergens).toEqual(['milk']);
    expect(r.imageUrl).toContain('pexels');
  });
  it('survives missing data', () => {
    const r = toCookRecipe({});
    expect(r.steps).toEqual([]);
    expect(r.ingredients).toEqual([]);
    expect(r.title).toBe('Recipe');
  });
  it('adapts profiles defensively', () => {
    expect(toAssistantProfile(null)).toMatchObject({ dietType: 'none', allergens: [], householdSize: 1 });
    expect(toAssistantProfile({ allergens: ['peanuts', 5], dietType: 'vegan', householdSize: 3 })).toMatchObject({ allergens: ['peanuts'], dietType: 'vegan', householdSize: 3 });
  });
});

describe('chunkForSpeech', () => {
  it('splits long text on sentences and keeps short text whole', () => {
    expect(chunkForSpeech('Short sentence.')).toEqual(['Short sentence.']);
    const long = Array.from({ length: 12 }, (_, i) => `This is sentence number ${i} of the long step.`).join(' ');
    const chunks = chunkForSpeech(long, 100);
    expect(chunks.length).toBeGreaterThan(3);
    expect(chunks.every((c) => c.length <= 160)).toBe(true);
    expect(chunks.join(' ')).toBe(long);
  });
  it('hard-wraps a single giant sentence', () => {
    const giant = 'word '.repeat(200).trim();
    expect(chunkForSpeech(giant, 100).every((c) => c.length <= 110)).toBe(true);
  });
});
