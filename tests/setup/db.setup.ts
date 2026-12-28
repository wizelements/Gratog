import { afterAll,beforeEach } from 'vitest';
import { disposableStore } from './turso';
let store:ReturnType<typeof disposableStore>;
beforeEach(()=>{store?.close();store=disposableStore()});
afterAll(()=>store?.close());
export function getDb():any {return store.db}
export function getClient():any {return store.client}
