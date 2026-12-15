import test from 'node:test';
import assert from 'node:assert/strict';
import { counterDrinks, counterLink } from '../../lib/tasting-counter.mjs';
const [basil,mint]=counterDrinks;
const stock = drink => ({slug:drink.slug, id:drink.itemId, variationId:drink.variationId, checkoutReady:true, inventoryVerified:true, inStock:true});
const berry={name:'Strawberry Bliss', slug:'strawberry-bliss'};
test('03 retains the mint photo and number across a menu reorder',()=>{
  assert.equal(mint.sample,'03');assert.equal(mint.symbol,'Mint leaf');
  for (const rows of [[stock(basil),stock(mint)],[stock(mint),stock(basil)]]) assert.equal(counterLink(mint,rows),'/product/supplemint');
});
test('removing a flavor leaves the remaining selection unchanged',()=>{
  const rows=[stock(basil)];
  assert.equal(counterLink(mint,rows),'/catalog');
  assert.equal(counterLink(basil,rows),'/product/kissed-by-gods');
});
test('no link based on an archived, conflicting, ambiguous or unverified record',()=>{
  for(const patch of [{inventoryVerified:false},{checkoutReady:false},{isArchived:true},{inStock:false},{variationId:'OTHER'},{id:'OTHER'},{squareData:{variationId:'OTHER'}}]){
    assert.equal(counterLink(mint,[{...stock(mint),...patch}]),'/catalog');
  }
  assert.equal(counterLink(mint,[stock(mint),stock(mint)]),'/catalog');
});
test('unmapped 06 cannot inherit the identity of another strawberry product',()=>{
  assert.equal(counterLink(berry,[{...stock(mint),slug:'strawberry-rhubarb'}]),'/catalog');
  assert.equal(counterLink(berry,[]),'/catalog');
});
