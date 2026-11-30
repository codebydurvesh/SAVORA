import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { describeSchema, extractJson } from '@/lib/ai';
import { isObjectSchema, stripThink, zodIssuesText } from '@/lib/ai/json';

describe('stripThink', () => {
  it('removes closed, multiple, unterminated and orphan think blocks', () => {
    expect(stripThink('<think>a</think>hello')).toBe('hello');
    expect(stripThink('x<think>a</think>y<think>b</think>z')).toBe('xyz');
    expect(stripThink('keep <think>never closed...')).toBe('keep ');
    expect(stripThink('reasoning with no opener</think>answer')).toBe('answer');
    expect(stripThink('plain')).toBe('plain');
    expect(stripThink(undefined as unknown as string)).toBe('');
  });
});

describe('extractJson', () => {
  const obj = { a: 1, b: ['x', { c: true }] };

  it('parses raw JSON objects and arrays', () => {
    expect(extractJson(JSON.stringify(obj))).toEqual(obj);
    expect(extractJson('[1,2,3]')).toEqual([1, 2, 3]);
    expect(extractJson('  \n {"a":1} \n ')).toEqual({ a: 1 });
    expect(extractJson('\uFEFF{"a":1}')).toEqual({ a: 1 });
  });

  it('handles code fences (with and without language, multiple fences)', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('```JSON\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJson('Here:\n```\n{"a":1}\n```\nDone.')).toEqual({ a: 1 });
    expect(extractJson('```text\nnot json\n```\n```json\n{"ok":true}\n```')).toEqual({ ok: true });
  });

  it('finds JSON after leading prose and before trailing commentary', () => {
    expect(extractJson('Sure! Here you go: {"a":1} Hope that helps!')).toEqual({ a: 1 });
    expect(extractJson('The answer is [1,2] (two numbers).')).toEqual([1, 2]);
  });

  it('handles braces inside strings and escaped quotes', () => {
    const tricky = { text: 'a } b { c', quote: 'she said "hi"', nested: { arr: [1, '}'] } };
    expect(extractJson('Result: ' + JSON.stringify(tricky) + ' trailing')).toEqual(tricky);
  });

  it('skips a leading non-JSON brace and finds the real object', () => {
    expect(extractJson('use {curly} braces like {"a":1}')).toEqual({ a: 1 });
  });

  it('repairs trailing commas and smart quotes', () => {
    expect(extractJson('{"a":1,"b":[1,2,],}')).toEqual({ a: 1, b: [1, 2] });
    expect(extractJson('{“a”: 1}')).toEqual({ a: 1 });
  });

  it('ignores <think> blocks that contain braces', () => {
    expect(extractJson('<think>maybe {"wrong": true}?</think>{"right": true}')).toEqual({ right: true });
  });

  it('throws when there is no JSON object or array', () => {
    for (const bad of ['', '   ', 'no json here', '"just a string"', '42', 'true', '{broken', '<think>only thinking']) {
      expect(() => extractJson(bad), bad).toThrow();
    }
  });
});

describe('describeSchema', () => {
  it('describes objects, optionals, enums, arrays, numbers and nested shapes', () => {
    const s = z.object({
      title: z.string().max(80),
      level: z.enum(['easy', 'hard']).optional(),
      servings: z.number().int().min(1).max(12),
      calories: z.number(),
      tags: z.array(z.string()),
      steps: z.array(z.object({ n: z.number().int(), text: z.string() })).min(1).max(10),
      note: z.string().nullable(),
      extra: z.string().default('x'),
      flag: z.boolean(),
      meta: z.record(z.string()),
    });
    const d = describeSchema(s);
    expect(d).toContain('title: string(max 80)');
    expect(d).toContain('level?: "easy"|"hard"');
    expect(d).toContain('servings: integer(1..12)');
    expect(d).toContain('calories: number');
    expect(d).toContain('tags: [string]');
    expect(d).toContain('steps: [{ n: integer, text: string }](1..10 items)');
    expect(d).toContain('note: string|null');
    expect(d).toContain('extra?: string');
    expect(d).toContain('flag: boolean');
    expect(d).toContain('meta: { [key: string]: string }');
  });

  it('looks through effects / unions / literals / tuples and is stable', () => {
    const s = z.object({
      kind: z.union([z.literal('a'), z.literal('b')]),
      pair: z.tuple([z.string(), z.number()]),
      coerced: z.coerce.number(),
      piped: z.string().transform((x) => x.length),
    });
    const d = describeSchema(s);
    expect(d).toContain('kind: "a" | "b"');
    expect(d).toContain('pair: [string, number]');
    expect(d).toContain('coerced: number');
    expect(d).toContain('piped: string');
    expect(describeSchema(s)).toBe(d);
  });

  it('includes .describe() hints and survives recursive schemas', () => {
    expect(describeSchema(z.object({ x: z.string().describe('the dish name') }))).toContain('/*the dish name*/');
    type Tree = { v: number; kids: Tree[] };
    const tree: z.ZodType<Tree> = z.lazy(() => z.object({ v: z.number(), kids: z.array(tree) }));
    expect(() => describeSchema(tree)).not.toThrow();
  });

  it('detects object-level schemas (JSON mode needs an object)', () => {
    expect(isObjectSchema(z.object({ a: z.string() }))).toBe(true);
    expect(isObjectSchema(z.array(z.string()))).toBe(false);
    expect(isObjectSchema(z.string())).toBe(false);
  });
});

describe('zodIssuesText', () => {
  it('summarises validation errors with paths', () => {
    const r = z.object({ a: z.number(), b: z.object({ c: z.string() }) }).safeParse({ a: 'x', b: {} });
    expect(r.success).toBe(false);
    if (!r.success) {
      const t = zodIssuesText(r.error);
      expect(t).toContain('a:');
      expect(t).toContain('b.c:');
    }
  });
});
