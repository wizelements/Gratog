'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect } from 'react';
import { adminFetch } from '@/lib/admin-fetch';
import { logger } from '@/lib/logger';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Trash2, Plus, Edit, Download, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';

export default function AdminCouponsPage() {
  const [coupons, setCoupons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page,setPage]=useState(1);
  const [pages,setPages]=useState(1);
  const [issue,setIssue]=useState('');
  const [revision,refresh]=useState(0);
  const fetchCoupons=()=>refresh(v=>v+1);
  useEffect(()=>{
    let current=true;
    setLoading(true);
    async function load(){
      try{
        const response=await adminFetch('/api/admin/coupons?page='+page,{cache:'no-store'});
        const data=await response.json();
        if(!current)return;
        if([401,403].includes(response.status)){
          setCoupons([]);setIssue('Sign in with coupon access.');return;
        }
        if(!response.ok||!data.success||!Array.isArray(data.coupons)||!data.pagination)throw new Error();
        setIssue('');setPages(Math.max(1,data.pagination.pages));setCoupons(data.coupons);
      }catch{if(current)setIssue('Coupons unavailable. Previous results may be stale.');}
      finally{if(current)setLoading(false);}
    }
    void load();
    return ()=>{current=false;};
  },[page,revision]);

  const deleteCoupon = async (couponId) => {
    if (!confirm('Are you sure you want to delete this coupon?')) return;
    
    try {
      const response = await adminFetch(`/api/admin/coupons/${couponId}`, {
        method: 'DELETE'
      });

      if (response.ok && (await response.json()).success) {
        toast.success('Coupon deleted');
        fetchCoupons();
      } else {
        toast.error('Failed to delete coupon');
      }
    } catch (error) {
      logger.error('Admin', 'Error deleting coupon', error);
      toast.error('Failed to delete coupon');
    }
  };

  if (loading) {
    return (
      <div className="container mx-auto py-8">
        <div className="text-center">Loading coupons...</div>
      </div>
    );
  }

  return (
    <div className="container mx-auto py-8 space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold">Coupon Management</h1>
          <p className="text-muted-foreground">Review existing coupon records</p>
        </div>
        <Button onClick={fetchCoupons}>Refresh</Button>
      </div>
      <p>Personal coupon creation is paused. The current promotion service only supports general codes. No individual offer will be converted into a public discount.</p>
      {issue&&<p role="alert">{issue}</p>}
      <div className="flex items-center gap-3">
        <Button disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</Button>
        Page {page} of {pages}
        <Button disabled={page>=pages} onClick={()=>setPage(page+1)}>Next</Button>
      </div>
      {/* Coupons Table */}
      <Card>
        <CardHeader>
          <CardTitle>Coupon records</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Code</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Discount</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {coupons.map(coupon => (
                  <TableRow key={coupon._id}>
                    <TableCell className="font-mono font-bold">{coupon.code}</TableCell>
                    <TableCell>{coupon.customerEmail || 'Universal'}</TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        {coupon.discountAmount > 0 && (
                          <span>${(coupon.discountAmount / 100).toFixed(2)} off</span>
                        )}
                        {coupon.freeShipping && (
                          <span className="text-green-600 text-xs">Free delivery</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{coupon.discountPercent?coupon.discountPercent+'%':coupon.freeShipping?'Shipping':'Fixed'}</Badge>
                    </TableCell>
                    <TableCell>
                      {coupon.isUsed ? (
                        <Badge variant="secondary">Used</Badge>
                      ) : coupon.expiresAt && new Date(coupon.expiresAt) < new Date() ? (
                        <Badge variant="destructive">Expired</Badge>
                      ) : (
                        <Badge variant="default" className="bg-green-600">Unused</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {new Date(coupon.createdAt).toLocaleDateString()}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {coupon.expiresAt?new Date(coupon.expiresAt).toLocaleDateString():'No expiry recorded'}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-label={`Delete coupon ${coupon.code}`} disabled={!!issue||!/^[a-f0-9]{24}$/i.test(coupon._id)} onClick={() => deleteCoupon(coupon._id)}
                        className="text-red-600 hover:text-red-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            
            {!issue && coupons.length === 0 && (
              <div className="text-center py-8 text-muted-foreground">
                No coupons found. Create your first coupon to get started.
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
