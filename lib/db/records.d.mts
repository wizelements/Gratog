interface Query<T> extends PromiseLike<T> {
  sort(keys: Record<string,number>): Query<T>;
  limit(n:number): Query<T>;
  lean(): Query<T>;
  select(fields:string): Query<T>;
}
export function records(name:string, defaults?:object, unique?:object, prepare?:(doc:any)=>any): {
  find(q:object):Query<any[]>;
  findOne(q:object):Query<any>;
  findByIdAndUpdate(id:string,fields:object):Promise<any>;
  updateOne(q:object,update:object):Promise<any>;
  create(doc:object):Promise<any>;
  countDocuments(q:object):Promise<number>;
};
