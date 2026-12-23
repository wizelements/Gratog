'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect } from 'react';
import { 
  ChevronUp, 
  ChevronDown, 
  Download
} from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/utils';

interface AnalyticsData {
  revenue: number;
  orders: number;
  customers: number;
  avgOrderValue: number;
  onlineRevenue: number;
  cashRevenue: number;
  topItems: Array<{ name: string; count: number; revenue: number }>;
  hourlyData: Array<{ hour: number; orders: number; revenue: number }>;
  dailyComparison: number;
  weeklyData: Array<{ date: string; revenue: number; orders: number }>;
}

export default function AnalyticsPage() {
  const [period, setPeriod] = useState<'today' | 'week' | 'month'>('today');
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [selectedMarket, _setSelectedMarket] = useState('all');

  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setData(null);
    const params = new URLSearchParams({period, marketId:selectedMarket});
    fetch('/api/analytics?' + params, { signal: controller.signal, cache: 'no-store' })
      .then(async response => {
        if (!response.ok) throw Error('Unavailable');
        const result = await response.json();
        if (!controller.signal.aborted && Array.isArray(result.topItems) && Number.isFinite(result.revenue)) setData(result);
      })
      .catch(() => { if (!controller.signal.aborted) setData(null); })
      .finally(() => { if (!controller.signal.aborted) setIsLoading(false); });
    return () => controller.abort();
  }, [period, selectedMarket, refresh]);

  const exportCSV = () => {
    if (!data) return;
    
    const csvContent = [
      ['Top item', 'Paid quantity', 'Gross line subtotal'].join(','),
      ...data.topItems.map(item => ['"' + String(item.name).replace(/"/g, '""').replace(/^\s*[=+@-]/, match => "'" + match) + '"', item.count, item.revenue.toFixed(2)].join(',')),
    ].join('\n');
    
    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `analytics-${period}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin w-8 h-8 border-4 border-primary border-t-transparent rounded-full"></div>
      </div>
    );
  }

  if (!data) return <div role="alert" className="p-6">Report unavailable. Check staff access or try again. <Button onClick={()=>setRefresh(n=>n+1)}>Retry</Button></div>;
  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b bg-card px-4 py-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <ChevronUp className="w-6 h-6 text-primary" />
            <h1 className="font-bold text-xl">Analytics Dashboard</h1>
          </div>
          <Button variant="outline" size="sm" onClick={exportCSV}>
            <Download className="w-4 h-4 mr-1" />
            Export top items
          </Button>
        </div>
      </header>

      <div className="max-w-6xl mx-auto p-4 space-y-6">
        <p className="text-sm">Paid market orders by creation date, Eastern time. Gross order totals include tax. Item subtotals exclude tax. Partial refunds and settlements require separate verification.</p>
        {/* Period Selector */}
        <div className="flex gap-4 items-center">
          <Tabs value={period} onValueChange={(v) => setPeriod(v as typeof period)}>
            <TabsList>
              <TabsTrigger value="today">Today</TabsTrigger>
              <TabsTrigger value="week">Last 7 days</TabsTrigger>
              <TabsTrigger value="month">Last 30 days</TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        {/* Key Metrics */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Gross paid
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                ${data?.revenue?.toFixed(2) || 0}
              </div>
              {!!data?.dailyComparison && (
                <div className={cn(
                  "flex items-center text-xs mt-1",
                  data.dailyComparison >= 0 ? "text-emerald-600" : "text-red-600"
                )}>
                  {data.dailyComparison >= 0 ? (
                    <><ChevronUp className="w-3 h-3 mr-1" /> +{data.dailyComparison}%</>
                  ) : (
                    <><ChevronDown className="w-3 h-3 mr-1" /> {data.dailyComparison}%</>
                  )}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Paid orders
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{data?.orders || 0}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Avg Order
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">
                ${data?.avgOrderValue?.toFixed(2) || 0}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Distinct phones
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="text-2xl font-bold">{data?.customers || 0}</div>
            </CardContent>
          </Card>
        </div>

        {/* Payment Breakdown & Top Items */}
        <div className="grid md:grid-cols-2 gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Payment Methods</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-3">
                <div>
                  <div className="flex justify-between text-sm mb-1">
                    <span>Online (Square)</span>
                    <span className="font-medium">${data?.onlineRevenue?.toFixed(2) || 0}</span>
                  </div>
                  <div className="h-2 bg-muted rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-blue-500 rounded-full"
                      style={{ 
                        width: `${data?.revenue && data.onlineRevenue > 0 
                          ? (data.onlineRevenue / data.revenue) * 100 
                          : 0}%` 
                      }}
                    />
                  </div>
                </div>
                
                <div>
                  <div className="flex justify-between text-sm mb-1">
                    <span>Cash</span>
                    <span className="font-medium">${data?.cashRevenue?.toFixed(2) || 0}</span>
                  </div>
                  <div className="h-2 bg-muted rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-emerald-500 rounded-full"
                      style={{ 
                        width: `${data?.revenue && data.cashRevenue > 0 
                          ? (data.cashRevenue / data.revenue) * 100 
                          : 0}%` 
                      }}
                    />
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Top Selling Items</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="space-y-2">
                {data?.topItems?.slice(0, 5).map((item, idx) => (
                  <div key={item.name} className="flex items-center gap-3">
                    <div className={cn(
                      "w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold",
                      idx === 0 ? "bg-amber-100 text-amber-700" :
                      idx === 1 ? "bg-slate-100 text-slate-700" :
                      idx === 2 ? "bg-orange-100 text-orange-700" :
                      "bg-muted text-muted-foreground"
                    )}>
                      {idx + 1}
                    </div>
                    <div className="flex-1">
                      <div className="font-medium truncate">{item.name}</div>
                      <div className="text-xs text-muted-foreground">
                        {item.count} sold
                      </div>
                    </div>
                    <div className="font-semibold">${item.revenue.toFixed(2)}</div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
