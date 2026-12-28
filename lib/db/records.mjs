import { connectToDatabase } from '../db-optimized';

export function records(name, defaults={}, unique, prepare=x=>x) {
  async function table(){
    const {db}=await connectToDatabase();
    const rows=db.collection(name);
    if(unique)await rows.createIndex(unique,{unique:true});
    return rows;
  }
  function query(filter,single){
    const opts={};
    const builder={
      sort(value){opts.sort=value;return builder},
      limit(value){opts.limit=value;return builder},
      lean(){return builder},
      select(fields){opts.projection=Object.fromEntries(fields.split(' ').map(k=>[k,1]));return builder},
      then(resolve,reject){
        return table().then(async rows=>{
          if(!single)return rows.find(filter,opts).toArray();
          const doc=await rows.findOne(filter,opts);
          if(doc){
            const version=doc.updatedAt;
            Object.defineProperty(doc,'save',{value:async()=>{
              const result=await rows.replaceOne({_id:doc._id,updatedAt:version??{$exists:false}},
                {...doc,updatedAt:new Date()});
              if(!result.matchedCount)throw Error('STALE_RECORD');
            }});
          }
          return doc;
        }).then(resolve,reject);
      }
    };
    return builder;
  }
  return {
    find:q=>query(q,false),findOne:q=>query(q,true),
    async findByIdAndUpdate(id,fields){return this.updateOne({_id:id},{$set:fields})},
    async countDocuments(q){return (await table()).countDocuments(q)},
    async updateOne(q,u){return (await table()).updateOne(q,{...u,$set:{...u.$set,updatedAt:new Date()}})},
    async create(input){
      const doc=prepare({...defaults,...input,createdAt:new Date(),updatedAt:new Date()});
      const result=await (await table()).insertOne(doc);
      return {...doc,_id:result.insertedId};
    }
  };
}
