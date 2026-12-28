import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createClient } from '@libsql/client';
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readCurrentWeeklyMenu, mapWeeklyProductRefs, isValidWeeklyWindow } from '../lib/menus/current-turso.mjs';
import { diagnoseWeeklyProducts } from '../lib/menus/weekly-diagnostics.mjs';

async function setup() {
  // Local libSQL closes the transaction connection; a disposable file keeps
  // this fixture available across subsequent read transactions.
  const dir = await mkdtemp(join(tmpdir(), 'weekly-reader-'));
  const db = createClient({ url: 'file:' + join(dir, 'disposable.db') });
  directories.set(db, dir);
  await db.execute('CREATE TABLE markets (id TEXT PRIMARY KEY, slug TEXT, active INTEGER)');
  await db.execute("INSERT INTO markets VALUES ('serenbe', 'serenbe', 1)");
  await db.execute('CREATE TABLE menus (id TEXT PRIMARY KEY, title TEXT, market_id TEXT, week_start TEXT, week_end TEXT, active INTEGER, archived INTEGER)');
  await db.execute('CREATE TABLE menu_products (menu_id TEXT, product_id TEXT, position INTEGER)');
  return db;
}
const directories = new WeakMap();
async function cleanup(db) { db.close(); await rm(directories.get(db), { recursive: true, force: true }); }
async function menu(db, id, start, end, active = 1, archived = 0) {
  await db.execute({ sql: 'INSERT INTO menus VALUES (?,?,?,?,?,?,?)', args: [id, 'Weekly menu', 'serenbe', start, end, active, archived] });
}
async function product(db, id, ref, position) {
  await db.execute({ sql: 'INSERT INTO menu_products VALUES (?,?,?)', args: [id, ref, position] });
}
const start = '2026-12-21T05:00:00.000Z';
const end = '2026-12-28T04:59:59.999Z';
const now = new Date('2026-12-22T18:00:00.000Z');

test('reads exactly one dated active menu and its explicit selection', async () => {
  const db = await setup();
  try {
    await menu(db, 'selected', start, end);
    for (const [i, ref] of ['calm-waters','supplemint','gracious-roots','kissed-by-gods','melon-rita','passion-guava-pineapple'].entries()) await product(db, 'selected', ref, i);
    const out = await readCurrentWeeklyMenu(db, now);
    assert.equal(out.status, 'active');
    assert.equal(out.menu.marketId, 'serenbe');
    assert.equal(out.menu.marketSlug, 'serenbe');
    assert.deepEqual(out.menu.productRefs, ['calm-waters','supplemint','gracious-roots','kissed-by-gods','melon-rita','passion-guava-pineapple']);
    assert.equal((await readCurrentWeeklyMenu(db, new Date('2026-12-30T18:00:00Z'))).status, 'none');
    await menu(db, 'overlap', start, end);
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'ambiguous');
  } finally { await cleanup(db); }
});

test('one read snapshot cannot combine a published menu with subsequently edited draft products', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'weekly-snapshot-'));
  const url = 'file:' + join(directory, 'disposable.db');
  const reader = createClient({ url });
  const writer = createClient({ url });
  try {
    await reader.execute('PRAGMA journal_mode=WAL');
    await reader.execute('CREATE TABLE markets (id TEXT PRIMARY KEY, slug TEXT, active INTEGER)');
    await reader.execute("INSERT INTO markets VALUES ('serenbe', 'serenbe', 1)");
    await reader.execute('CREATE TABLE menus (id TEXT PRIMARY KEY, title TEXT, market_id TEXT, week_start TEXT, week_end TEXT, active INTEGER, archived INTEGER)');
    await reader.execute('CREATE TABLE menu_products (menu_id TEXT, product_id TEXT, position INTEGER)');
    await menu(reader, 'selected', start, end);
    await product(reader, 'selected', 'published-flavor', 0);
    let changed = false;
    const interleaved = {
      async transaction(mode) {
        assert.equal(mode, 'read');
        const tx = await reader.transaction(mode);
        return {
          async execute(statement) {
            const result = await tx.execute(statement);
            const sql = typeof statement === 'string' ? statement : statement.sql;
            if (!changed && sql.startsWith('SELECT menus.id')) {
              changed = true;
              const update = await writer.transaction('write');
              try {
                await update.execute("UPDATE menus SET active=0 WHERE id='selected'");
                await update.execute("UPDATE menu_products SET product_id='unpublished-draft' WHERE menu_id='selected'");
                await update.commit();
              } finally { update.close(); }
            }
            return result;
          },
          commit: () => tx.commit(),
          close: () => tx.close(),
        };
      },
    };
    const observed = await readCurrentWeeklyMenu(interleaved, now);
    assert.equal(changed, true);
    assert.equal(observed.status, 'active');
    assert.deepEqual(observed.menu.productRefs, ['published-flavor']);
    assert.equal((await readCurrentWeeklyMenu(reader, now)).status, 'none');
  } finally { reader.close(); writer.close(); await rm(directory, { recursive: true, force: true }); }
});

test('failure to start a read transaction fails closed', async () => {
  const output = await readCurrentWeeklyMenu({ transaction: async () => { throw Error('unavailable'); } }, now);
  assert.equal(output.status, 'unavailable');
  assert.equal(output.menu, null);
});

test('no fallback for missing schema, dates, inactive rows or duplicate selection', async () => {
  const db = await setup();
  try {
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'none');
    await menu(db, 'inactive', start, end, 0);
    await menu(db, 'archived', start, end, 1, 1);
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'none');
    await menu(db, 'current', start, end);
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'invalid');
    await product(db, 'current', 'melon-rita', 0);
    await product(db, 'current', 'MELON-RITA', 1);
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'invalid');
    await db.execute('DROP TABLE menus');
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'unavailable');
  } finally { await cleanup(db); }
});

test('ambiguous and missing references never silently choose a product', () => {
  const base = [{ id: 'one', slug: 'calm-waters' }, { id: 'two', slug: 'melon-rita' }];
  assert.equal(mapWeeklyProductRefs(['calm-waters'], base).status, 'mapped');
  assert.deepEqual(mapWeeklyProductRefs(['unknown'], base).issues, ['missing:unknown']);
  assert.deepEqual(mapWeeklyProductRefs(['calm-waters'], [...base, { id: 'three', slug: 'calm-waters' }]).issues, ['ambiguous:calm-waters']);
  assert.equal(mapWeeklyProductRefs(['one','calm-waters'], base).status, 'invalid');
  assert.equal(mapWeeklyProductRefs(['one'], [{ ...base[0], category: 'inactive' }]).status, 'invalid');
});

test('refuses misdated, malformed or invalid now instead of assigning a week', async () => {
  const db = await setup();
  try {
    await menu(db, 'bad', '2026-12-22T05:00:00.000Z', end);
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'invalid');
    assert.equal((await readCurrentWeeklyMenu(db, new Date('invalid'))).status, 'invalid');
    await db.execute('DELETE FROM menus');
    await menu(db, 'impossible', '2026-02-30T05:00:00.000Z', '2026-03-08T04:59:59.999Z');
    assert.equal((await readCurrentWeeklyMenu(db, now)).status, 'invalid');
  } finally { await cleanup(db); }
});

test('operator view distinguishes duplicate and missing mappings from stock and price', () => {
  const products = [
    { id: 'calm-waters', name: 'Calm Waters' }, { id: 'gracious-roots', name: 'Gracious Roots' },
    { id: 'passion-guava-pineapple', name: 'Passion Guava Pineapple' },
    { id: 'melon-rita', name: 'Melon Rita' }, { id: 'herbal-vibe', name: 'Herbal Vibe' },
  ];
  const square = (id, name, cents, present) => ({ id, presentAtAllLocations: false, presentAtLocationIds: present ? ['loc'] : [],
    itemData: { name, variations: [{ itemVariationData: { name: '16 oz', priceMoney: { amount: BigInt(cents), currency: 'USD' } } }] } });
  const items = [square('calm-1', 'Calm Waters', 1199, true), square('calm-2', 'Calm Waters', 1199, false),
    square('melon', 'Melon Rita', 1199, true), square('herbal', 'Herbal Vibe', 1499, true)];
  const out = diagnoseWeeklyProducts(products, items, 'loc', p => p.id === 'herbal-vibe' ? 1599 : 1199);
  assert.equal(out[0].mapping, 'ambiguous');
  assert.deepEqual(out[0].candidates.map(c => c.location), ['assigned', 'not_assigned']);
  assert.equal(out[1].mapping, 'missing');
  assert.equal(out[2].mapping, 'missing');
  assert.equal(out[3].price, 'matches_ledger');
  assert.equal(out[4].price, 'conflict');
  assert.equal(out[4].observedCents, 1499);
  assert.ok(out.every(x => x.physicalStock === 'unverified' && x.purchaseEligibility === 'unverified'));
  const only64 = square('large', 'Melon Rita', 4796, true);
  only64.itemData.variations[0].itemVariationData.name = '64 oz';
  assert.equal(diagnoseWeeklyProducts([products[3]], [only64], 'loc', () => 1199)[0].price, 'unverified');
});

test('public page uses the dated reader and never fabricates a week or listed price', async () => {
  const page = await readFile(new URL('../app/weekly-menu/page.tsx', import.meta.url), 'utf8');
  const content = await readFile(new URL('../components/weekly-menu/WeeklyMenuPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /readCurrentWeeklyMenu\(requestDatabase\(\)\)/);
  assert.match(page, /The weekly menu is being confirmed/);
  assert.doesNotMatch(page, /getCurrentWeekRange/);
  assert.match(content, /Price confirmed with request/);
  assert.doesNotMatch(content, /product\.price\.toFixed/);
  const admin = await readFile(new URL('../app/admin/menus/page.tsx', import.meta.url), 'utf8');
  const diagnostics = await readFile(new URL('../app/api/admin/menus/diagnostics/route.ts', import.meta.url), 'utf8');
  assert.match(diagnostics, /issues: mapping\.issues/);
  assert.match(admin, /diagnostics\.issues\?\.map/);
  assert.match(admin, /formatDateRange\(diagnostics\.menu\.weekStart, diagnostics\.menu\.weekEnd\)/);
});

test('ID, variant, location and online channel observations stay separate from stock and checkout',()=>{
  const refs={example:{itemId:'parent',itemName:'Example',listingOnDec22:'visible',variations:{small:'Regular',large:'64oz'}}};
  const item={id:'parent',presentAtAllLocations:true,itemData:{name:'Example',ecomVisibility:'HIDDEN',variations:[
    {id:'small',presentAtAllLocations:true,itemVariationData:{name:'Regular',itemId:'parent',priceMoney:{amount:1199n,currency:'USD'}}},
    {id:'large',presentAtAllLocations:false,presentAtLocationIds:[],itemVariationData:{name:'64oz',itemId:'parent'}},
  ]}};
  const counts=new Map([['small',{quantity:2,countStatus:'reported'}],['large',{quantity:10,countStatus:'reported'}]]);
  const detect=(items)=>diagnoseWeeklyProducts([{slug:'example',name:'Example'}],items,'loc',()=>1199,refs,counts)[0];
  const result=detect([item]);
  assert.equal(result.mapping,'exact_item');
  assert.equal(result.variations[0].quantity,2);
  assert.equal(result.variations[1].location,'not_assigned');
  assert.equal(result.variations[1].quantity,null);
  assert.equal(result.onlineVisibility,'HIDDEN');
  assert.equal(result.listingOnDec22,'visible');
  assert.equal(result.physicalStock,'unverified');
  assert.equal(result.purchaseEligibility,'unverified');
  assert.equal(detect([{...item,id:'wrong'}]).mapping,'identity_conflict');
  assert.equal(detect([item,{...item,id:'duplicate'}]).mapping,'ambiguous');
  const changed=structuredClone(item);
  changed.itemData.variations[0].itemVariationData.itemId='wrong';
  assert.deepEqual(detect([changed]).missingVariations,['small']);
  assert.equal(detect([changed]).variations[0].quantity,null);
});

test('only complete New York weeks can be published, including each daylight saving transition',()=>{
  assert.equal(isValidWeeklyWindow('2026-12-21T17:00:00Z','2026-12-27T17:00:00Z'),false);
  assert.equal(isValidWeeklyWindow('2026-12-21T05:00:00.001Z',end),false);
  assert.equal(isValidWeeklyWindow(start,'2026-12-28T04:59:59.000Z'),false);
  assert.equal(isValidWeeklyWindow('2026-03-02T05:00:00.000Z','2026-03-09T03:59:59.999Z'),true);
  assert.equal(isValidWeeklyWindow('2026-10-26T04:00:00.000Z','2026-11-02T04:59:59.999Z'),true);
});

test('explicit retirement overrides stale active flags without turning order rules into a menu filter', () => {
  for (const id of ['black-minerals','peach-lemonade','healing-harmony-gel','soursop-spice-sea-moss-gel']) {
    const product = { id, slug: id, category:'lemonades', weeklyStatus:'active', inventoryStatus:'in_stock' };
    assert.deepEqual(mapWeeklyProductRefs([id],[product]).issues, ['retired:'+id]);
  }
  const newFlavor = {id:'future-flavor',name:'New flavor', inventoryStatus:'sold_out'};
  assert.equal(mapWeeklyProductRefs(['future-flavor'],[newFlavor]).status, 'mapped');
  assert.deepEqual(mapWeeklyProductRefs(['future-flavor'],[{...newFlavor,name:'Black Minerals'}]).issues, ['retired:future-flavor']);
});

test('a replacement, duplicate, deleted or wrong-parent variation cannot supply a verified price or count', () => {
  const refs = {drink:{itemId:'parent',itemName:'Drink',variations:{base:'16oz'}}};
  const option = {id:'base',presentAtAllLocations:true,itemVariationData:{name:'16oz',itemId:'parent',
    priceMoney:{currency:'USD',amount:1199n}}};
  const item = {id:'parent',presentAtAllLocations:true,itemData:{name:'Drink',variations:[option]}};
  const counts = new Map([['base',{countStatus:'reported',quantity:7}]]);
  const detect = items => diagnoseWeeklyProducts([{slug:'drink',name:'Drink'}],items,'loc',()=>1199,refs,counts)[0];
  const valid = detect([item]);
  assert.equal(valid.observedCents,1199);
  assert.equal(valid.variations[0].quantity,7);
  for (const bad of [
    {...option,id:'new'}, {...option,isDeleted:true}, {...option,is_deleted:true},
    {...option,itemVariationData:{...option.itemVariationData,itemId:'wrong'}},
    {...option,itemVariationData:{...option.itemVariationData,name:'Regular'}},
  ]) {
    const result = detect([{...item,itemData:{name:'Drink',variations:[bad]}}]);
    assert.equal(result.price,'unverified');
    assert.equal(result.variations[0].quantity,null);
    assert.deepEqual(result.missingVariations,['base']);
  }
  const twice = detect([item,{id:'other',itemData:{name:'Another',variations:[option]}}]);
  assert.equal(twice.observedCents,null);
  assert.equal(twice.variations[0].quantity,null);
  assert.match(twice.issues.join(' '),/Duplicate Square variation base/);
  const alias = detect([item,{id:'other',itemData:{name:' drink ',variations:[]}}]);
  assert.equal(alias.mapping,'ambiguous');
  assert.equal(alias.observedCents,null);
  assert.equal(alias.variations[0].quantity,null);
  assert.equal(detect([{...item,presentAtAllLocations:false}]).variations[0].quantity,null);
});

test('Square location price and tracking overrides are separate from physical stock and eligibility', () => {
  const refs={drink:{itemId:'parent',itemName:'Drink',variations:{base:'Regular'}}};
  const counts=new Map([['base',{countStatus:'reported',quantity:7}]]);
  const detect=(location_overrides,amount=1199)=>diagnoseWeeklyProducts([{slug:'drink',name:'Drink'}],[
    {id:'parent',present_at_all_locations:true,item_data:{name:'Drink',variations:[
      {id:'base',present_at_all_locations:true,item_variation_data:{name:'Regular',item_id:'parent',
        price_money:{currency:'USD',amount},location_overrides}}
    ]}}
  ],'loc',()=>1199,refs,counts)[0];
  const overrides=[{location_id:'different',price_money:{currency:'USD',amount:1}},
    {location_id:'loc',price_money:{currency:'USD',amount:'1299'},track_inventory:false,sold_out:true}];
  const result=detect(overrides);
  assert.equal(result.observedCents,1299);
  assert.equal(result.price,'conflict');
  assert.equal(result.variations[0].quantity,null);
  assert.match(result.issues.join(' '),/sold-out/);
  assert.equal(result.purchaseEligibility,'unverified');
  assert.equal(result.physicalStock,'unverified');
  assert.equal(detect([{locationId:'loc',pricingType:'VARIABLE_PRICING'}]).observedCents,null);
  assert.equal(detect([...overrides,overrides[1]]).observedCents,null);
  for (const raw of [null,'',false,'0x20']) assert.equal(detect([],raw).observedCents,null);
});
