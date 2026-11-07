// Text normalisation shared by payee memory, rules, search and SMS parsing.

/** Lowercase, remove accents and trim for comparisons and stable fingerprints. */
export function fold(value: string | null | undefined): string {
  return value?.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').trim() ?? '';
}

/** Clean a merchant label for display without changing its identifying words. */
export function cleanPayee(value: string | null | undefined): string {
  const cleaned = (value ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:|*.,_-]+|[\s:|*.,_-]+$/g, '')
    .trim();
  if (!cleaned) return '';
  // SMS providers often send the merchant in all caps; make that readable while
  // leaving mixed-case names (and their deliberate brand spelling) intact.
  if (/[a-z]/i.test(cleaned) && cleaned === cleaned.toUpperCase()) {
    return cleaned.toLowerCase().replace(/\b([a-z])/g, (letter) => letter.toUpperCase());
  }
  return cleaned;
}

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
