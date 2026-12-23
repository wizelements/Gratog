import {
  getActiveProducts,
  getRecommendedProductsForFlavor,
  type MarketProduct,
} from './products';
import { BUNDLES, type ProductBundle } from './bundles';

export interface QuizAnswers {
  support: string;
  productType: string;
  frequency: string;
  avoid: string;
}

export interface QuizRecommendation {
  primary: MarketProduct;
  backup: MarketProduct | null;
  bundle: ProductBundle | null;
  reason: string;
}

const TYPE_TO_PRODUCT: Record<string, string> = {
  drink: 'kissed-by-gods',
  gel: 'grateful-greens-gel',
  shot: 'grateful-defense',
  refresher: 'cucumber-mint-ginger',
  'not sure': 'strawberry-bliss',
};

const SUPPORT_TO_BUNDLE: Record<string, string> = {
  'berry-forward': 'starter-box',
  'tropical': 'weekly-wellness-box',
  'green-fresh': 'starter-box',
  'light-hydrating': 'hydration-refresh-box',
  'warm-spiced': 'mineral-reset',
  'first-timer variety': 'weekly-wellness-box',
};

export const QUIZ_QUESTIONS = [
  {
    id: 'support',
    question: 'Which flavor or experience direction sounds best?',
    options: ['berry-forward', 'tropical', 'green-fresh', 'light-hydrating', 'warm-spiced', 'first-timer variety'],
  },
  {
    id: 'productType',
    question: 'What product type do you prefer?',
    options: ['drink', 'gel', 'shot', 'refresher', 'not sure'],
  },
  {
    id: 'frequency',
    question: 'How do you plan to use it?',
    options: ['daily', 'a few times weekly', 'market pickup only', 'trying for first time'],
  },
  {
    id: 'avoid',
    question: 'Any ingredients to avoid?',
    options: ['none', 'ginger', 'honey', 'bee pollen', 'spicy heat'],
  },
];

export function getQuizRecommendation(answers: QuizAnswers): QuizRecommendation | null {
  const avoid = answers.avoid || 'none';
  if (!QUIZ_QUESTIONS[3].options.includes(avoid)) return null;
  const terms = avoid === 'spicy heat' ? ['jalapeño','jalapeno','chili','cayenne','pepper','ginger'] : [avoid];
  const eligible = getActiveProducts().filter(product =>
    !product.soldOut && product.inventoryStatus !== 'sold_out' &&
    product.ingredients.length > 0 && (avoid === 'none' ||
      !product.ingredients.some(name => terms.some(term => name.toLowerCase().includes(term))))
  );
  const preferredIds = getRecommendedProductsForFlavor(answers.support).map(item => item.id);
  const ordered = [...new Set([TYPE_TO_PRODUCT[answers.productType], ...preferredIds, ...eligible.map(item=>item.id)])]
    .map(id=>eligible.find(item => item.id === id)).filter((item): item is MarketProduct => !!item);
  const primary = ordered[0];
  if (!primary) return null;
  const bundle = BUNDLES.find(item=>item.id === SUPPORT_TO_BUNDLE[answers.support] &&
    item.productsIncluded.length > 0 && item.productsIncluded.every(id=>eligible.some(p=>p.id===id)));
  return {
    primary, backup: ordered[1] ?? null, bundle: bundle ?? null,
    reason: preferredIds.includes(primary.id)
      ? 'This flavor fits the taste you selected. Ask us to confirm the current batch.'
      : 'Here is another option from our ingredient list. Check the full recipe with us before ordering.',
  };
}
