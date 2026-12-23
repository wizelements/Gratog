import { expect, it } from 'vitest';
import { QUIZ_QUESTIONS, getQuizRecommendation } from '@/data/quiz';
import { getActiveProducts } from '@/data/products';

it('filters every suggested product, including fallback and full boxes',()=>{
  const products=getActiveProducts();
  for(const support of QUIZ_QUESTIONS[0].options)
    for(const productType of QUIZ_QUESTIONS[1].options)
      for(const avoid of QUIZ_QUESTIONS[3].options){
        const result=getQuizRecommendation({support,productType,avoid,frequency:'daily'});
        if(avoid==='none') expect(result).toBeTruthy();
        if(!result) continue;
        const ids=[result.primary.id,...(result.backup?[result.backup.id]:[]),...(result.bundle?.productsIncluded||[])];
        for(const id of ids){
          const p=products.find(item=>item.id===id)!;
          expect(p.ingredients.length).toBeGreaterThan(0);
          expect(p.soldOut).toBeFalsy();
          if(avoid!=='none') expect(p.ingredients.join(' ')).not.toMatch(
            avoid==='spicy heat'?/jalape[nñ]o|chili|cayenne|pepper|ginger/i:new RegExp(avoid,'i'));
        }
      }
});
it('declines an unknown exclusion',()=>{
  expect(getQuizRecommendation({support:'tropical',productType:'drink',avoid:'unknown',frequency:'daily'})).toBeNull();
});
