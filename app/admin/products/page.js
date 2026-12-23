'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect } from 'react';
import { logger } from '@/lib/logger';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import Image from 'next/image';
import { Search, Package, DollarSign, Edit, RefreshCw } from 'lucide-react';
import { Input } from '@/components/ui/input';
import Link from 'next/link';
import { toast } from 'sonner';
import { adminFetch } from '@/lib/admin-fetch';

export default function ProductsPage() {
  const [products, setProducts] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [issue,setIssue]=useState('');
  const [page,setPage]=useState(1);
  const [paging,setPaging]=useState(null);
  const [revision,refresh]=useState(0);
  useEffect(()=>{
    let stale=false;
    setLoading(true);
    const timer=setTimeout(async()=>{
      try {
        const params=new URLSearchParams({page:String(page),search:searchQuery.trim()});
        const response=await adminFetch('/api/admin/products?'+params,{cache:'no-store'});
        const data=await response.json();
        if(stale)return;
        if([401,403].includes(response.status)){
          setProducts([]);setPaging(null);setIssue('Sign in with catalog access.');return;
        }
        if(!response.ok||!data?.success||!Array.isArray(data.products)||!data.pagination)throw new Error();
        setIssue('');setProducts(data.products);setPaging(data.pagination);
      }catch{if(!stale)setIssue('Catalog unavailable. Previous results may be out of date.');}
      finally{if(!stale)setLoading(false);}
    },200);
    return ()=>{stale=true;clearTimeout(timer);};
  },[page,revision,searchQuery]);

  const filteredProducts=products;
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Products</h1>
          <p className="text-muted-foreground mt-1">
            {paging?paging.total+' catalog matches':'Product catalog'}
          </p>
        </div>
        <Button onClick={()=>refresh(v=>v+1)} disabled={loading} variant="outline">Refresh</Button>
      </div>
      <p>Bulk sync is unavailable. Review changes on the individual product before syncing.</p>
      {issue&&<p role="alert">{issue}</p>}
      {paging&&<div className="flex items-center gap-3">
        <Button disabled={loading||page<=1} onClick={()=>setPage(page-1)}>Previous</Button>
        Page {paging.page} of {Math.max(1,paging.pages)}
        <Button disabled={loading||page>=paging.pages} onClick={()=>setPage(page+1)}>Next</Button>
      </div>}
      {/* Search */}
      <div className="flex items-center gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search products..."
            value={searchQuery}
            onChange={(e) => {setPage(1);setSearchQuery(e.target.value)}}
            className="pl-10"
            aria-label="Search products"
          />
        </div>
      </div>

      {/* Products Grid */}
      {loading ? (
        <div className="text-center py-12">
          <p className="text-muted-foreground">Loading products...</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredProducts.map((product) => (
            <Card key={product.id} className="overflow-hidden hover-lift">
              <div className="relative h-48 bg-muted">
                <Image
                  src={product.image}
                  alt={product.name}
                  fill
                  className="object-cover"
                />
                {product.featured && (
                  <Badge className="absolute top-3 right-3 bg-[#D4AF37]">
                    Featured
                  </Badge>
                )}
              </div>
              <CardHeader>
                <CardTitle className="text-lg">{product.name}</CardTitle>
                <p className="text-sm text-muted-foreground">
                  {product.subtitle}
                </p>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <DollarSign className="h-4 w-4 text-[#D4AF37]" />
                      <span className="font-bold text-lg">
                        ${typeof product.price === 'number' && product.price > 100 ? (product.price / 100).toFixed(2) : (product.price || 0).toFixed(2)}
                      </span>
                    </div>
                    <Badge variant="outline">
                      {product.category || 'Uncategorized'}
                    </Badge>
                  </div>
                  <div className="pt-3 border-t">
                    <Link href={`/admin/products/${product.id}`}>
                      <Button className="w-full" variant="outline" size="sm">
                        <Edit className="h-4 w-4 mr-2" />
                        Edit Product
                      </Button>
                    </Link>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {filteredProducts.length === 0 && !loading && !issue && (
        <Card>
          <CardContent className="text-center py-12">
            <p className="text-muted-foreground">
              No products found matching your search.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
