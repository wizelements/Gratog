export interface ReferencedPreorderProduct {
  id: string;
  slug?: string;
  name: string;
}

/** A public link must identify exactly one catalog entry before adding it. */
export function resolvePreorderProductReference<T extends ReferencedPreorderProduct>(
  reference: string,
  products: readonly T[],
): T | undefined {
  const requested = reference.trim().toLowerCase();
  if (!requested) return undefined;
  const matches = products.filter((item) =>
    item.slug?.toLowerCase() === requested ||
    item.id.toLowerCase() === requested ||
    item.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') === requested,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
