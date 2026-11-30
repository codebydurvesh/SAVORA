/** A tiny valid PNG (1x1) as a File - passes the magic-byte check. */
export function makeImageFile(opts: { name?: string; type?: string; bytes?: Uint8Array } = {}): File {
  const png = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64'
    )
  );
  return new File([(opts.bytes ?? png) as BlobPart], opts.name ?? 'dish.png', { type: opts.type ?? 'image/png' });
}

/** multipart form for POST /api/recipes. Pass `null` for a field to omit it. */
export function makeRecipeForm(overrides: Record<string, string | File | null> = {}): FormData {
  const fields: Record<string, string | File | null> = {
    title: 'Test Dal',
    description: 'A simple test dal',
    category: 'Dinner',
    dietType: 'Balanced',
    difficulty: 'Easy',
    prepTime: '10',
    cookTime: '20',
    servings: '2',
    ingredients: JSON.stringify([
      { name: 'Toor dal', quantity: '1 cup' },
      { name: 'Turmeric', quantity: '1 tsp' },
    ]),
    steps: JSON.stringify([
      { stepNumber: 1, instruction: 'Boil the dal.' },
      { stepNumber: 2, instruction: 'Temper and serve.' },
    ]),
    image: makeImageFile(),
    ...overrides,
  };
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value !== null) form.append(key, value);
  }
  return form;
}
