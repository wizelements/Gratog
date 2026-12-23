// Require a settled checkout state and a concrete destination before advancing.
// Square imports remain provider-managed because a later sync replaces them.
type Order = {
  paymentStatus?:string;status?:string;source?:string;id?:string;
  fulfillmentType?:string;fulfillmentNeedsReview?:boolean;
  pickup?:{date?:string;locationId?:string};pickupDate?:string;
  deliveryAddress?:{street?:string;city?:string;state?:string;zip?:string};
  refundStatus?:string;refundedAmount?:number;squarePaymentId?:string;
};
export function recordedPaid(order:Order){
  return ['paid','COMPLETED'].includes(order.paymentStatus||'')&&
    !['refunded','cancelled','canceled'].includes(String(order.status).toLowerCase())&&
    !order.refundStatus&&!order.refundedAmount;
}
export function nextProgress(order:Order){
  if(!recordedPaid(order)||!order.id||!order.squarePaymentId||order.source==='square_sync'||order.fulfillmentNeedsReview)return null;
  const pickup=order.fulfillmentType==='pickup';
  const address=order.deliveryAddress;
  if(pickup){
    if(!order.pickup?.locationId||!(order.pickupDate||order.pickup.date))return null;
  }else if(order.fulfillmentType!=='delivery'||!address?.street||!address.city||address.state!=='GA'||!address.zip)return null;
  const flow=['confirmed','preparing',pickup?'ready_for_pickup':'out_for_delivery',pickup?'picked_up':'delivered'];
  const index=flow.indexOf(order.status||'');
  return index<0?null:flow[index+1]||null;
}
