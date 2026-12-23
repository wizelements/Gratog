import { it,expect } from 'vitest';
import { nextProgress,recordedPaid } from '@/lib/commerce/order-progress';

const paid={id:'fixture',squarePaymentId:'fixture-payment',status:'confirmed',paymentStatus:'COMPLETED',
  fulfillmentType:'pickup',pickup:{date:'2027-01-04',locationId:'browns-mill'}};
it('requires payment and a destination and stops at the handoff',()=>{
  expect(nextProgress(paid)).toBe('preparing');
  expect(nextProgress({...paid,status:'preparing'})).toBe('ready_for_pickup');
  expect(nextProgress({...paid,status:'ready_for_pickup'})).toBe('picked_up');
  expect(nextProgress({...paid,status:'picked_up'})).toBeNull();
  const delivery={...paid,fulfillmentType:'delivery',deliveryAddress:{street:'1 Example St',city:'Atlanta',state:'GA',zip:'30315'}};
  expect(nextProgress({...delivery,status:'preparing'})).toBe('out_for_delivery');
  expect(nextProgress({...delivery,status:'out_for_delivery'})).toBe('delivered');
  expect(nextProgress({...delivery,status:'delivered'})).toBeNull();
});
it('prevents holds, refunds, ambiguous and imported orders from advancing',()=>{
  for(const change of [{paymentStatus:'APPROVED'},{paymentStatus:'pending'},{refundStatus:'PENDING'},
    {refundedAmount:1},{status:'cancelled'},{status:'refunded'}]){
    expect(recordedPaid({...paid,...change})).toBe(false);
    expect(nextProgress({...paid,...change})).toBeNull();
  }
  for(const change of [{source:'square_sync'},{squarePaymentId:''},{id:''},{fulfillmentType:'delivery'},
    {pickup:{}},{fulfillmentNeedsReview:true}])expect(nextProgress({...paid,...change})).toBeNull();
});
