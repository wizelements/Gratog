import { records } from '@/lib/db/records.mjs';

export type OrderStatus = 
  | 'PENDING_PAYMENT'
  | 'PENDING_CONFIRMATION' 
  | 'CONFIRMED'
  | 'PREPARING'
  | 'READY'
  | 'PICKED_UP'
  | 'CANCELLED'
  | 'REFUNDED';

export type PaymentMethod = 'SQUARE_ONLINE' | 'CASH' | 'VENMO' | 'PAY_AT_PICKUP';

export interface IOrderItem {
  productId: string;
  name: string;
  quantity: number;
  price: number;
  subtotal: number;
}

export interface IMarketOrder {
  orderNumber: string;
  marketId: string;
  marketName: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  items: IOrderItem[];
  subtotal: number;
  tax: number;
  total: number;
  status: OrderStatus;
  paymentMethod: PaymentMethod;
  paymentStatus: 'PENDING' | 'PAID' | 'FAILED' | 'REFUNDED';
  paymentProvider?: 'square' | 'manual';
  squareOrderId?: string;
  squarePaymentId?: string;
  paymentLinkId?: string;
  paymentUrl?: string;
  amountPaid?: number;
  balanceDue?: number;
  estimatedReadyAt?: Date;
  pickedUpAt?: Date;
  notes?: string;
  queuePosition?: number;
  createdAt: Date;
  updatedAt: Date;
}

export default records('marketorders',{tax:0,status:'PENDING_CONFIRMATION',paymentStatus:'PENDING',amountPaid:0},{orderNumber:1});
