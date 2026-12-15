import { deliveryWindowsForZip, marketCalendar, shippingMethods } from '@/adapters/fulfillmentAdapter';

type Address = { street?: string; city?: string; state?: string; zip?: string };
type Pickup = { locationId?: string; date?: string | Date };
type Order = {
  fulfillmentType?: string;
  fulfillment?: { type?: string; pickup?: Pickup; address?: Address; window?: string; methodId?: string };
  pickup?: Pickup;
  deliveryAddress?: Address;
  deliveryTimeSlot?: string;
  shippingAddress?: Address;
  shippingMethod?: string;
  preorderAcknowledged?: boolean;
  preorderTermsVersion?: string;
};
type Line = { isPreorder?: boolean; marketExclusive?: boolean };
type Admission = { valid: true } | { valid: false; code: string; message: string };
const yes = { valid: true } as const;
const no = (code: string, message: string): Admission => ({ valid: false, code, message });
const methods = new Set(['pickup', 'pickup_market', 'pickup_dunwoody', 'preorder', 'delivery', 'shipping']);

// Validate the flat buyer request before quoting. At payment, cross-check the
// stored nested representation too. Never infer a method from an address.
export function validateCheckoutFulfillment(order: Order): Admission {
  const method = order.fulfillmentType;
  if (!method || !methods.has(method)) {
    return no('FULFILLMENT_SELECTION_REQUIRED', 'Choose an available pickup, delivery or shipping option.');
  }
  const pickupMethod = method !== 'delivery' && method !== 'shipping';
  const nested = order.fulfillment;
  if (nested && nested.type !== method && !(pickupMethod && nested.type === 'pickup')) {
    return no('FULFILLMENT_CONFLICT', 'Your fulfillment options disagree. Please restart checkout.');
  }
  if (pickupMethod) {
    const pickup = order.pickup;
    const location = pickup?.locationId;
    const date = pickup?.date;
    const selected = date instanceof Date ? date :
      typeof date === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(date) ? new Date(date) : null;
    if (!location || !selected || !Number.isFinite(selected.getTime()) ||
        (method === 'pickup_dunwoody' && location !== 'dunwoody') ||
        (['pickup_market', 'preorder'].includes(method) && location !== 'serenbe') ||
        (nested?.pickup && (nested.pickup.locationId !== location ||
          String(nested.pickup.date) !== String(date))) ||
        !marketCalendar(location).some(option => option.getTime() === selected.getTime())) {
      return no('PICKUP_DETAILS_REQUIRED', 'Choose an available pickup market and date before payment.');
    }
    return yes;
  }
  const delivery = method === 'delivery';
  const address = delivery ? order.deliveryAddress : order.shippingAddress;
  if (!address || [address.street, address.city, address.state, address.zip].some(v =>
      typeof v !== 'string' || !v.trim())) {
    return no('ADDRESS_REQUIRED', 'Enter the complete address before payment.');
  }
  if (delivery) {
    if (!deliveryWindowsForZip(address.zip!).some(option => option.available && option.value === order.deliveryTimeSlot)) {
      return no('DELIVERY_WINDOW_REQUIRED', 'Choose an available delivery window before payment.');
    }
  } else if (!shippingMethods().some(option => option.id === order.shippingMethod)) {
    return no('SHIPPING_METHOD_REQUIRED', 'Choose an available shipping method before payment.');
  }
  return yes;
}

export function validateMarketOnlyFulfillment(order: Order, lines: Line[]): Admission {
  if (!Array.isArray(lines) || !lines.length) return no('ORDER_ITEMS_REQUIRED', 'Review the items in your cart.');
  if (lines.some(line => line.marketExclusive) &&
      (!['pickup_market', 'preorder'].includes(order.fulfillmentType || '') || order.pickup?.locationId !== 'serenbe')) {
    return no('MARKET_PICKUP_REQUIRED', 'Choose Serenbe market pickup or remove the market-only items.');
  }
  if (lines.some(line => line.isPreorder)) {
    if (['shipping', 'delivery'].includes(order.fulfillmentType || '')) {
      return no('MARKET_PICKUP_REQUIRED', 'Choose market pickup for your preorder.');
    }
    if (order.preorderAcknowledged !== true || order.preorderTermsVersion !== '2026-10-31') {
      return no('PREORDER_ACKNOWLEDGEMENT_REQUIRED', 'Confirm the preorder terms before payment.');
    }
  }
  return yes;
}
