'use client';

/**
 * Honeypot field: invisible and unreachable for people (off-screen, no tab stop, hidden from assistive tech), irresistible
 * to form-filling bots. A non-empty `website` makes the server treat the request as a bot: it behaves like a failed
 * attempt and logs a `honeypot` event. Tailwind classes only (no inline style, so it works under the CSP).
 */
export default function Honeypot({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute -left-[9999px] top-0 h-0 w-0 overflow-hidden opacity-0">
      <label htmlFor="website">Website (leave this empty)</label>
      <input
        id="website"
        name="website"
        type="text"
        tabIndex={-1}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}
