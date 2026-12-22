import { describe, expect, it } from 'vitest';
import { publishedSelection } from '../lib/menus/public-selection';
import type { AdminMenu } from '../lib/menus/types';
import { getCurrentWeekRange } from '../lib/menus/week-utils';

const now = new Date('2026-12-22T15:00:00Z');
const products = [{id:'a',slug:'apple'}, {id:'p',slug:'pear'}];
const markets = [{id:'serenbe'}];
const week: AdminMenu = {
  id:'week', title:'Market', marketId:'serenbe', imageUrl:'/artwork', canvaUrl:'/private',
  isActive:true, isArchived:false, createdAt:'', updatedAt:'', linkedProducts:['pear','apple'],
  ...getCurrentWeekRange('America/New_York', now),
};
const project = (rows: AdminMenu[]) => publishedSelection(rows, products, markets, now);
describe('Only dated, unambiguous, public market selections', () => {
  it('keeps the published product order and omits private links', () => {
    const result = project([week]);
    expect(result?.products.map(p=>p.id)).toEqual(['p','a']);
    expect(result?.menu).not.toHaveProperty('canvaUrl');
  });
  it.each([
    {weekStart:'2026-09-14T12:00:00.000Z',weekEnd:'2026-09-20T12:00:00.000Z'},
    {weekEnd:'2027-01-11T04:59:59.999Z'}, {weekStart:''}, {isActive:false}, {isArchived:true},
    {marketId:'paused'}, {linkedProducts:[]}, {linkedProducts:['missing']}, {linkedProducts:['p','pear']},
  ])('rejects %o', change => expect(project([{...week,...change}])).toBeNull());
  it('does not pick the first overlapping activation or market', () => {
    expect(project([week,{...week,id:'second'}])).toBeNull();
    expect(project([week,{...week,id:'partial',weekStart:'2026-12-18T05:00:00.000Z'}])).toBeNull();
    expect(publishedSelection([week],products,markets.concat(markets),now)).toBeNull();
  });
  it('keeps a sold out flag without treating it as a missing mapping', () => {
    const set = [products[0],{...products[1],soldOut:true}];
    expect(publishedSelection([week],set,markets,now)?.products[0]).toMatchObject({id:'p',soldOut:true});
  });
  it('does not publish a partial, archived or duplicate mapping', () => {
    for (const state of [{weeklyStatus:'inactive'}, {inventoryStatus:'inactive'}, {category:'inactive'}]) {
      expect(publishedSelection([week],[products[0],{...products[1],...state}],markets,now)).toBeNull();
    }
    expect(publishedSelection([week],products.concat(products[0]),markets,now)).toBeNull();
  });
  it('expires at Monday midnight in New York across a clock change', () => {
    const dst = {...week,weekStart:'2026-03-02T05:00:00.000Z',weekEnd:'2026-03-09T03:59:59.999Z'};
    expect(publishedSelection([dst],products,markets,new Date(dst.weekEnd))?.menu.id).toBe('week');
    expect(publishedSelection([dst],products,markets,new Date('2026-03-09T04:00:00Z'))).toBeNull();
  });
});
