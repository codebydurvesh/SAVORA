import Link from 'next/link';

const COLUMNS = [
  {
    title: 'Cook',
    links: [
      { href: '/recipes', label: 'Browse recipes' },
      { href: '/discover', label: 'Discover' },
      { href: '/assistant', label: 'Cooking assistant' },
    ],
  },
  {
    title: 'Plan',
    links: [
      { href: '/meal-planner', label: 'Meal planner' },
      { href: '/shopping-list', label: 'Shopping list' },
      { href: '/pantry', label: 'Pantry' },
    ],
  },
  {
    title: 'Eat well',
    links: [
      { href: '/nutrition', label: 'Nutrition' },
      { href: '/dietary', label: 'Dietary profile' },
      { href: '/substitutions', label: 'Substitutions' },
    ],
  },
];

export default function Footer() {
  return (
    <footer className="border-t border-savora-beige-200 bg-savora-beige-100">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Link href="/" className="text-2xl font-serif font-bold tracking-tight text-savora-brown-800">
              SAVORA
            </Link>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-savora-brown-500">
              Your personal recipe manager, meal planner and kitchen companion.
            </p>
          </div>
          {COLUMNS.map((col) => (
            <div key={col.title}>
              <h2 className="mb-3 text-sm font-semibold uppercase tracking-wider text-savora-brown-400 font-sans">
                {col.title}
              </h2>
              <ul className="space-y-2">
                {col.links.map((l) => (
                  <li key={l.href}>
                    <Link href={l.href} className="text-sm text-savora-brown-600 transition-colors hover:text-savora-green-600">
                      {l.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-8 border-t border-savora-beige-200 pt-6 text-center">
          <p className="text-sm text-savora-brown-500">© 2026 SAVORA. Cook · Plan · Eat</p>
        </div>
      </div>
    </footer>
  );
}
