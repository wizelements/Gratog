import { records } from '../db/records.mjs';

export const QueuePosition = records('queuepositions',{status:'pending'},{orderId:1},doc=>{
  for(const key of ['orderId','orderRef','marketId','marketName','position']){
    if(!doc[key])throw Error('INVALID_QUEUE_ENTRY');
  }
  const stamp={queued:'queuedAt',making:'startedAt',ready:'readyAt',picked_up:'pickedUpAt',no_show:'noShowAt'}[doc.status];
  if(stamp)doc[stamp]??=new Date();
  return doc;
});

// Static methods
QueuePosition.getNextPosition = async function(marketId) {
  const last = await this.findOne({ marketId })
    .sort({ position: -1 })
    .lean();
  return (last?.position || 0) + 1;
};

QueuePosition.getActiveQueue = async function(marketId) {
  return this.find({
    marketId,
    status: { $in: ['queued', 'making', 'ready'] }
  })
  .sort({ position: 1 })
  .lean();
};

QueuePosition.getPositionByOrderId = async function(orderId) {
  const entry = await this.findOne({ orderId }).lean();
  if (!entry) return null;
  
  // Calculate how many ahead
  const ahead = await this.countDocuments({
    marketId: entry.marketId,
    status: { $in: ['queued', 'making'] },
    position: { $lt: entry.position }
  });
  
  const makingNow = await this.find({
    marketId: entry.marketId,
    status: 'making'
  })
  .select('orderRef items')
  .lean();
  
  return {
    ...entry,
    ahead,
    makingNow,
    totalInQueue: await this.countDocuments({
      marketId: entry.marketId,
      status: { $in: ['queued', 'making'] }
    })
  };
};

export default QueuePosition;
