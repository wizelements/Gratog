import { randomBytes, createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { find, aggregate, updateOne } from 'mingo';

// Preserve existing 24-character public identifiers as text.
export class RecordId extends String {
  constructor(id = randomBytes(12).toString('hex')) {
    if (!RecordId.isValid(id)) throw Error('INVALID_RECORD_ID');
    super(String(id).toLowerCase());
  }
  static isValid(id) { return /^[a-f0-9]{24}$/i.test(String(id)); }
  toHexString() { return String(this); }
}
const safe = { scriptEnabled: false };
function normalize(value) {
  if (value instanceof RecordId) return String(value);
  if (Array.isArray(value)) return value.map(normalize);
  if (value && Object.getPrototypeOf(value) === Object.prototype)
    return Object.fromEntries(Object.entries(value).map(([k,v]) => [k,normalize(v)]));
  return value;
}
// Record date paths separately so customer strings never become typed values.
function encode(value) {
  const dates=[];
  function walk(v,path) {
    if (v instanceof Date) { dates.push(path); return v.toISOString(); }
    if (Array.isArray(v)) return v.map((x,i)=>walk(x,[...path,i]));
    if (v && typeof v==='object') return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,walk(x,[...path,k])]));
    return v;
  }
  return [JSON.stringify(walk(value,[])),JSON.stringify(dates)];
}
function decode(row) {
  const doc=JSON.parse(row.payload);
  for (const path of JSON.parse(row.dates)) {
    const key=path.pop();
    const parent=path.reduce((obj,k)=>obj[k],doc);
    parent[key]=new Date(parent[key]);
  }
  return doc;
}
const stores=new WeakMap();
export function tursoStore(sql) {
  if (stores.has(sql)) return stores.get(sql);
  let initialized, tail=Promise.resolve();
  const context=new AsyncLocalStorage();
  const ready=()=> initialized ??= sql.executeMultiple(`CREATE TABLE IF NOT EXISTS tog_indexes(bucket TEXT, label TEXT, physical TEXT UNIQUE, spec TEXT, PRIMARY KEY(bucket,label)); CREATE TABLE IF NOT EXISTS tog_records(
    bucket TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL CHECK(json_valid(payload)),
    dates TEXT NOT NULL, PRIMARY KEY(bucket,id))`).catch(e=>{initialized=undefined;throw e});
  async function write(fn) {
    if (context.getStore()) return fn(context.getStore());
    const run=tail.then(async()=>{
      await ready();
      const tx=await sql.transaction('write');
      try {
        const result=await context.run(tx,()=>fn(tx));
        await tx.commit();
        return result;
      } catch(error) {
        if (!tx.closed) await tx.rollback();
        if (String(error.message).includes('UNIQUE constraint failed')) error.code=11000;
        throw error;
      } finally { tx.close(); }
    });
    tail=run.catch(()=>{});
    return run;
  }
  const client={startSession:()=>({withTransaction:fn=>write(()=>fn()),endSession:async()=>{}})};
  function collection(name) {
    if (!/^[a-zA-Z0-9_.-]+$/.test(name)) throw Error('INVALID_COLLECTION');
    async function read(filter={},explain=false) {
      await ready();
      // Bucket and field identifiers are validated before inclusion. All
      // customer values remain bound parameters, including in query plans.
      const predicates=["bucket='"+name+"'"];
      const args=[];
      if(typeof filter._id==='string'){
        predicates.push('id=?');
        args.push(filter._id);
      }
      for(const field of ['customerEmail','email','orderNumber','checkoutRequestId','slug']){
        if(typeof filter[field]!=='string')continue;
        predicates.push("json_extract(payload,'$."+field+"')=?");
        args.push(filter[field]);
      }
      const result=await (context.getStore()||sql).execute({
        sql:(explain?'EXPLAIN QUERY PLAN ':'')+'SELECT payload,dates FROM tog_records WHERE '+predicates.join(' AND '),args});
      return explain?result.rows:result.rows.map(decode);
    }
    function cursor(filter={},opts={},pipeline=[]) {
      const query=normalize(filter);
      const stages=[...pipeline];
      const c={
        sort(keys){stages.push({$sort:keys});return c},
        skip(n){if(n) stages.push({$skip:n});return c},
        limit(n){if(n) stages.push({$limit:n});return c},
        project(keys){stages.push({$project:keys});return c},
        explain:()=>read(query,true),
        async toArray(){
          const rows=find(await read(query),query,{},safe).all();
          return aggregate(rows,normalize(stages),safe);
        },
        async next(){return (await c.limit(1).toArray())[0]??null},
        async *[Symbol.asyncIterator](){yield* await c.toArray()}
      };
      if(opts.sort)c.sort(opts.sort);
      if(opts.skip)c.skip(opts.skip);
      if(opts.limit)c.limit(opts.limit);
      if(opts.projection)c.project(opts.projection);
      return c;
    }
    async function insertOne(input) {
      return write(async tx=>{
        const row=normalize(input);
        row._id ??= String(new RecordId());
        await tx.execute({sql:'INSERT INTO tog_records(bucket,id,payload,dates) VALUES(?,?,?,?)',
          args:[name,String(row._id),...encode(row)]});
        return {acknowledged:true,insertedId:row._id};
      });
    }
    async function change(filter,modifier,opts={},many=false,replace=false) {
      return write(async tx=>{
        const query=normalize(filter);
        const matches=await cursor(query,{sort:opts.sort,limit:many?0:1}).toArray();
        const matchedCount=matches.length;
        const before=matches.length?structuredClone(matches[0]):null;
        if(!matchedCount && opts.upsert){
          const seed=Object.fromEntries(Object.entries(query).filter(([k,v])=>!k.startsWith('$')&&!k.includes('.')&&
            (v==null||typeof v!=='object'||v instanceof Date)));
          matches.push(seed);
        }
        let modifiedCount=0,upsertedId=null,after=null;
        for(const doc of matches){
          const id=doc._id;
          if(replace) after={...normalize(modifier),_id:id??modifier._id};
          else {
            const {$setOnInsert,...changes}=normalize(modifier);
            if(!matchedCount&&$setOnInsert) updateOne([doc],{},{$set:$setOnInsert},{},safe);
            // Bind the element once. A first field change (e.g. used=true)
            // can otherwise invalidate the selector for subsequent fields.
            for(const fields of Object.values(changes)){
              for(const key of Object.keys(fields)){
                const [field,rest]=key.split('.$.');
                if(!rest)continue;
                const condition=query[field]?.$elemMatch;
                if(!condition||!Array.isArray(doc[field]))throw Error('ARRAY_SELECTOR_REQUIRED');
                const index=doc[field].findIndex(v=>find([v],condition,{},safe).all().length);
                if(index<0)throw Error('ARRAY_ELEMENT_MISSING');
                fields[field+'.'+index+'.'+rest]=fields[key];
                delete fields[key];
              }
            }
            if(Object.keys(changes).length) updateOne([doc],matchedCount?query:{},changes,{arrayFilters:opts.arrayFilters||[]},safe);
            after=doc;
          }
          if(!matchedCount){
            upsertedId=(await insertOne(after)).insertedId;
            after._id=upsertedId;
          } else {
            if(after._id!==id)throw Error('IMMUTABLE_RECORD_ID');
            const [payload,dates]=encode(after);
            const res=await tx.execute({sql:'UPDATE tog_records SET payload=?,dates=? WHERE bucket=? AND id=? AND (payload<>? OR dates<>?)',
              args:[payload,dates,name,String(id),payload,dates]});
            modifiedCount+=res.rowsAffected;
          }
        }
        return {acknowledged:true,matchedCount,modifiedCount,upsertedId,upsertedCount:upsertedId===null?0:1,before,after};
      });
    }
    function remove(filter,many){
      return write(async tx=>{
        const rows=await cursor(filter,{limit:many?0:1}).toArray();
        for(const row of rows)await tx.execute({sql:'DELETE FROM tog_records WHERE bucket=? AND id=?',args:[name,String(row._id)]});
        return {acknowledged:true,deletedCount:rows.length};
      });
    }
    async function indexes(){
      await ready();
      const rs=await (context.getStore()||sql).execute({
        sql:"SELECT spec FROM tog_indexes i JOIN sqlite_master m ON i.physical=m.name WHERE m.type='index' AND i.bucket=?",
        args:[name]});
      return rs.rows.map(row=>JSON.parse(row.spec));
    }
    const api={
      indexes,
      createIndexes:specs=>write(async()=>{
        const indexesCreated=[];
        for(const {key,...options} of specs)indexesCreated.push(await api.createIndex(key,options));
        return {indexesCreated};
      }),
      indexExists:async label=>(await indexes()).some(i=>i.name===label),
      listIndexes:()=>({toArray:indexes}),
      find:cursor,findOne:(q,o)=>cursor(q,o).next(),aggregate:p=>cursor({}, {},p),
      countDocuments:async q=>(await cursor(q).toArray()).length,
      distinct:async (field,q)=>[...new Set((await cursor(q).toArray()).map(x=>x[field]))],
      insertOne,
      insertMany:rows=>write(async()=>{
        const insertedIds={};
        for(const [i,row] of rows.entries()) insertedIds[i]=(await insertOne(row)).insertedId;
        return {acknowledged:true,insertedIds,insertedCount:rows.length};
      }),
      async findOneAndUpdate(q,u,o={}){
        const r=await change(q,u,o);
        const value=o.returnDocument==='after'?r.after:r.before;
        return o.includeResultMetadata?{value}:value;
      },
      updateOne:async(q,u,o)=>summary(await change(q,u,o)),
      updateMany:async(q,u,o)=>summary(await change(q,u,o,true)),
      replaceOne:async(q,u,o)=>summary(await change(q,u,o,false,true)),
      deleteOne:q=>remove(q,false),deleteMany:q=>remove(q,true),
      bulkWrite:ops=>write(async()=>{
        const total={matchedCount:0,modifiedCount:0,upsertedCount:0,deletedCount:0,insertedCount:0};
        for(const op of ops){
          const [method]=Object.keys(op);
          if(!['insertOne','updateOne','updateMany','deleteOne','deleteMany','replaceOne'].includes(method))throw Error('UNSUPPORTED_WRITE');
          const item=op[method];
          const r=await api[method](item.document??item.filter,item.update??item.replacement,item);
          for(const key of Object.keys(total))total[key]+=r[key]??0;
          if(method==='insertOne')total.insertedCount++;
        }
        return total;
      }),
      createIndex:(keys,opts={})=>write(async tx=>{
        const fields=Object.keys(keys);
        if(!fields.length||fields.some(k=>!/^[\w.]+$/.test(k)))throw Error('INVALID_INDEX');
        const index='idx_'+createHash('sha256').update(JSON.stringify([name,keys,opts])).digest('hex').slice(0,24);
        const expr=fields.map(k=>"json_extract(payload,'$."+k+"')");
        let where="bucket='"+name+"'";
        if(opts.partialFilterExpression){
          for(const [k,v] of Object.entries(opts.partialFilterExpression)){
            if(!/^[\w.]+$/.test(k))throw Error('INVALID_INDEX');
            if(v===true){where+=" AND json_type(payload,'$."+k+"')='true'";continue}
            if(v.$type!=='string')throw Error('UNSUPPORTED_INDEX');
            where+=" AND json_type(payload,'$."+k+"')='text'";
          }
        }
        await tx.execute('CREATE '+(opts.unique?'UNIQUE ':'')+'INDEX IF NOT EXISTS '+index+' ON tog_records('+expr.join(',')+') WHERE '+where);
        if(opts.expireAfterSeconds!==undefined){
          const ttl=opts.expireAfterSeconds;
          if(fields.length!==1||!Number.isSafeInteger(ttl)||ttl<0)throw Error('INVALID_RETENTION');
          const purge="DELETE FROM tog_records WHERE "+where+" AND datetime("+expr[0]+")<=datetime('now','-"+ttl+" seconds')";
          await tx.execute(purge);
          await tx.execute('CREATE TRIGGER IF NOT EXISTS ttl_'+index+' AFTER INSERT ON tog_records WHEN NEW.bucket=\''+name+'\' BEGIN '+purge+'; END');
        }
        const label=opts.name||index;
        const spec=JSON.stringify({...opts,key:keys,name:label});
        await tx.execute({sql:'INSERT INTO tog_indexes(bucket,label,physical,spec) VALUES(?,?,?,?) ON CONFLICT(physical) DO NOTHING',args:[name,label,index,spec]});
        return label;
      })
    };
    return api;
  }
  function summary({before,after,...result}){return result}
  const db={collection,client,command:async()=>{await ready();await sql.execute('SELECT 1');return {ok:1}}};
  const store={db,client};
  stores.set(sql,store);
  return store;
}
