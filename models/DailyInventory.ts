import { records } from '@/lib/db/records.mjs';

export interface IInventoryItem {
  productId: string;
  name: string;
  sku?: string;
  initialQuantity: number;
  soldCount: number;
  isSoldOut: boolean;
  price: number;
  category?: string;
}

export interface IDailyInventory {
  marketId: string;
  marketName: string;
  date: Date;
  items: IInventoryItem[];
  isClosed: boolean;
  totalRevenue: number;
  totalOrders: number;
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export default records('dailyinventories',{isClosed:false,totalRevenue:0,totalOrders:0},{marketId:1,date:1},
  (doc:any)=>({...doc,items:doc.items.map((item:any)=>({initialQuantity:0,soldCount:0,isSoldOut:false,...item}))}));
