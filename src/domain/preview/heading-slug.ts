const SLUG_SEPARATOR = "-";

export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, SLUG_SEPARATOR)
    .replace(/-+/g, SLUG_SEPARATOR)
    .replace(/^-|-$/g, "");
}

export function assignUniqueSlugs(
  headings: readonly { readonly text: string; readonly id?: string }[],
): Map<number, string> {
  const used = new Map<string, number>();
  const result = new Map<number, string>();

  headings.forEach((heading, index) => {
    const base = slugifyHeading(heading.text) || `section-${index + 1}`;
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    const slug = count === 0 ? base : `${base}-${count + 1}`;
    result.set(index, slug);
  });

  return result;
}
