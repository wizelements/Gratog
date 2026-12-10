import { getActiveWeeklyProducts } from '../../../data/products';
import { applyMerchantPrice } from '../../../lib/merchant-pricing';
import { getMerchantProductPhoto } from '../../../lib/product-assets';

// Identity, recipe and price come from the merchant's existing source of truth.
// A menu description is never evidence of physical inventory or a reservation.
const order = [
  'kissed-by-gods',
  'supplemint',
  'calm-waters',
  'gracious-roots',
  'melon-rita',
  'passion-guava-pineapple',
];
const art: Record<string, { color: string; pale: string; note: string; family: string }> = {
  'kissed-by-gods': {
    color: '#b4c760',
    pale: '#e4ead3',
    note: 'Basil · Lemon · Ginger',
    family: 'Herbal',
  },
  supplemint: {
    color: '#89b8a2',
    pale: '#deece2',
    note: 'Mint · Sea moss · Ginger',
    family: 'Herbal',
  },
  'calm-waters': {
    color: '#81bac6',
    pale: '#e0eef0',
    note: 'Blue spirulina · Lemon',
    family: 'Botanical',
  },
  'gracious-roots': {
    color: '#c7758b',
    pale: '#f0e0e5',
    note: 'Beet · Apple · Pineapple',
    family: 'Fruity',
  },
  'melon-rita': {
    color: '#e28c82',
    pale: '#f7e7df',
    note: 'Melon · Strawberry · Lime',
    family: 'Fruity',
  },
  'passion-guava-pineapple': {
    color: '#dfb65d',
    pale: '#f5edd6',
    note: 'Passion fruit · Guava · Pineapple',
    family: 'Tropical',
  },
};

export const catalog = getActiveWeeklyProducts()
  .filter((p) => order.includes(p.slug))
  .sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug))
  .map((source) => {
    const p = applyMerchantPrice(source);
    const photo = getMerchantProductPhoto(p.slug);
    return {
      slug: p.slug,
      name: p.name,
      priceCents: Math.round(p.price * 100),
      size: p.sizes[0] || 'Ask about size',
      ingredients: p.ingredients,
      description: p.shortDescription,
      flavor: p.flavorNotes,
      photo: photo ? '/products/' + photo.split('/').pop() : null,
      model: p.slug === 'kissed-by-gods' ? '/models/kissed-by-gods-study-v1.glb' : null,
      ...art[p.slug],
    };
  });
export type Drink = (typeof catalog)[number];
export const slugs = new Set(catalog.map((p) => p.slug));
export const money = (cents: number) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
