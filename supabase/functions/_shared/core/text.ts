// Text normalisation shared by payee memory, rules, search and SMS parsing.

/** Lookup key for a payee: "SWIGGY*Order 123" → "swiggy order", "Zomato Ltd." → "zomato". */
export function payeeKey(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(pvt|private|ltd|limited|llp|inc|india|technologies|tech|payments?)\b\.?/g, ' ')
    .replace(/[0-9]{3,}/g, ' ') // order numbers, references
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 80);
}

/** Case- and accent-insensitive "contains". */
export function looseIncludes(haystack: string | null | undefined, needle: string): boolean {
  if (!haystack) return false;
  const norm = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  return norm(haystack).includes(norm(needle));
}

/** "Swiggy order" → "Swiggy Order" (for payee names typed in lower case). */
export function titleCase(s: string): string {
  return s.replace(/\b([a-z])([a-z]*)/g, (_, a: string, b: string) => a.toUpperCase() + b);
}
