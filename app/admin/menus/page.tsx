'use client';

export const dynamic = 'force-dynamic';

import { useState, useEffect, useCallback } from 'react';
import { adminFetch } from '@/lib/admin-fetch';
import { logger } from '@/lib/logger';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { toast } from 'sonner';
import {
  Search,
  Edit,
  Trash2,
  Plus,
  RefreshCw,
  Image as ImageIcon,
  Calendar,
  CheckCircle,
} from 'lucide-react';
import { createMenuSchema } from '@/lib/menus/schema';
import type { AdminMenu } from '@/lib/menus/types';
import type { CreateMenuFormInput } from '@/lib/menus/schema';
import type { AdminMarket } from '@/lib/markets/types';
import { PRODUCTS } from '@/data/products';
import { unavailableWeeklyReason } from '@/lib/menus/current-turso.mjs';

const weeklyOptions = PRODUCTS.filter(product => !unavailableWeeklyReason(product));

const INITIAL_FORM_STATE: CreateMenuFormInput = {
  title: '',
  description: '',
  imageUrl: '',
  thumbnailUrl: '',
  canvaUrl: '',
  printUrl: '',
  marketId: '',
  weekStart: '',
  weekEnd: '',
  isActive: false,
  isArchived: false,
  linkedProducts: [],
  seasonalTags: [],
};

interface FormErrors {
  [key: string]: string | undefined;
}

function formatDateRange(start: string, end: string): string {
  try {
    const s = new Date(start);
    const e = new Date(end);
    const opts: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', timeZone:'America/New_York' };
    const yearOpts: Intl.DateTimeFormatOptions = { ...opts, year: 'numeric' };
    if (s.getFullYear() !== e.getFullYear()) {
      return `${s.toLocaleDateString('en-US', yearOpts)} – ${e.toLocaleDateString('en-US', yearOpts)}`;
    }
    return `${s.toLocaleDateString('en-US', opts)} – ${e.toLocaleDateString('en-US', yearOpts)}`;
  } catch {
    return `${start} – ${end}`;
  }
}

function parseTagList(value: string): string[] {
  return Array.from(new Set(value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 8)));
}

function dateInputInNewYork(value: string): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value));
  const field = (key: string) => parts.find(part => part.type === key)?.value || '';
  return `${field('year')}-${field('month')}-${field('day')}`;
}

export default function MenusPage() {
  const [menus, setMenus] = useState<AdminMenu[]>([]);
  const [markets, setMarkets] = useState<AdminMarket[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [editingMenu, setEditingMenu] = useState<AdminMenu | null>(null);
  const [menuToDelete, setMenuToDelete] = useState<AdminMenu | null>(null);
  const [formData, setFormData] = useState<CreateMenuFormInput>(INITIAL_FORM_STATE);
  const [formErrors, setFormErrors] = useState<FormErrors>({});
  const [submitting, setSubmitting] = useState(false);
  const unavailableSelections = (formData.linkedProducts || []).filter(id => !weeklyOptions.some(p => p.id === id));
  const [diagnostics, setDiagnostics] = useState<any>(null);
  const [diagnosticError, setDiagnosticError] = useState('');

  const fetchDiagnostics = useCallback(async () => {
    setDiagnosticError('');
    const result = await adminFetch<any>('/api/admin/menus/diagnostics', { skipCsrf: true });
    if (result.success && result.data) setDiagnostics(result.data);
    else { setDiagnostics(null); setDiagnosticError(result.error || 'Weekly diagnostics unavailable.'); }
  }, []);

  const fetchMenus = useCallback(async () => {
    try {
      const result = await adminFetch<{ success: boolean; menus: AdminMenu[]; markets: AdminMarket[]; error?: string }>('/api/admin/menus', { skipCsrf: true });
      if (result.success && result.data) {
        setMenus(result.data.menus || []);
        setMarkets(result.data.markets || []);
      } else {
        throw new Error(result.error || 'Failed to fetch menus');
      }
    } catch (error) {
      logger.error('Admin', 'Failed to fetch menus', error);
      setMenus([]); setMarkets([]);
      toast.error('Could not load saved menus. Check the Turso connection and schema.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMenus();
    fetchDiagnostics();
  }, [fetchMenus, fetchDiagnostics]);

  const validateForm = (): boolean => {
    if (unavailableSelections.length) {
      toast.error('Remove unavailable products before saving the draft.');
      return false;
    }
    if (!formData.linkedProducts?.length) {
      toast.error('Choose at least one flavor for the menu');
      return false;
    }
    const result = createMenuSchema.safeParse(formData);
    if (!result.success) {
      const errors: FormErrors = {};
      result.error.errors.forEach((err) => {
        const field = err.path[0] as string;
        errors[field] = err.message;
      });
      setFormErrors(errors);
      return false;
    }
    setFormErrors({});
    return true;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) {
      toast.error('Please fix the form errors');
      return;
    }

    setSubmitting(true);

    try {
      const url = '/api/admin/menus';
      const method = editingMenu ? 'PUT' : 'POST';
      const body = editingMenu
        ? { menuId: editingMenu.id, expectedUpdatedAt: editingMenu.updatedAt, ...formData }
        : { ...formData, isActive: false, isArchived: false };

      const result = await adminFetch<{ success: boolean; menu: AdminMenu; error?: string }>(url, {
        method,
        body: JSON.stringify(body),
      });

      if (!result.success) {
        throw new Error(result.error || 'Request failed');
      }

      if (editingMenu && result.data) {
        setMenus((prev) =>
          prev.map((m) => (m.id === editingMenu.id ? result.data!.menu : m))
        );
        toast.success('Menu updated successfully');
      } else if (result.data) {
        setMenus((prev) => [result.data!.menu, ...prev]);
        toast.success('Menu created successfully');
      }

      handleCloseDialog();
      fetchMenus();
      fetchDiagnostics();
    } catch (error: any) {
      logger.error('Admin', 'Save menu failed', error);
      toast.error(error.message || 'Failed to save menu');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePublication = async (menu: AdminMenu, action: 'publish' | 'unpublish' | 'restore') => {
    if (!window.confirm(action === 'publish' ? `Publish "${menu.title}" for its dated week? This does not confirm stock or payment availability.` : `${action === 'unpublish' ? 'Unpublish' : 'Restore'} "${menu.title}"?`)) return;
    try {
      const result = await adminFetch<{ success: boolean; error?: string }>('/api/admin/menus', {
        method: 'POST',
        body: JSON.stringify({ action, menuId: menu.id, expectedUpdatedAt: menu.updatedAt }),
      });

      if (!result.success) {
        throw new Error(result.error || 'Update failed');
      }

      toast.success(`Menu ${action === 'publish' ? 'published' : action === 'unpublish' ? 'unpublished' : 'restored to draft'}`);
      fetchMenus();
      fetchDiagnostics();
    } catch (error) {
      logger.error('Admin', 'Menu publication failed', error);
      toast.error(error instanceof Error ? error.message : 'Menu publication failed');
    }
  };

  const handleDelete = async () => {
    if (!menuToDelete) return;

    const menuId = menuToDelete.id;
    setDeleteDialogOpen(false);
    setMenuToDelete(null);

    try {
      const result = await adminFetch<{ success: boolean; error?: string }>('/api/admin/menus', {
        method: 'DELETE',
        body: JSON.stringify({ menuId, expectedUpdatedAt: menuToDelete.updatedAt }),
      });

      if (!result.success) {
        throw new Error(result.error || 'Delete failed');
      }

      toast.success('Menu archived with history preserved');
      fetchMenus();
      fetchDiagnostics();
    } catch (error) {
      logger.error('Admin', 'Delete menu failed', error);
      toast.error(error instanceof Error ? error.message : 'Failed to archive menu');
    }
  };

  const handleOpenEdit = (menu: AdminMenu) => {
    setEditingMenu(menu);
    setFormData({
      title: menu.title,
      description: menu.description || '',
      imageUrl: menu.imageUrl,
      thumbnailUrl: menu.thumbnailUrl || '',
      canvaUrl: menu.canvaUrl || '',
      printUrl: menu.printUrl || '',
      marketId: menu.marketId || '',
      weekStart: menu.weekStart ? dateInputInNewYork(menu.weekStart) : '',
      weekEnd: menu.weekEnd ? dateInputInNewYork(menu.weekEnd) : '',
      isActive: menu.isActive,
      isArchived: !!menu.isArchived,
      linkedProducts: menu.linkedProducts || [],
      seasonalTags: menu.seasonalTags || [],
    });
    setFormErrors({});
    setDialogOpen(true);
  };

  const handleOpenCreate = () => {
    setEditingMenu(null);
    setFormData(INITIAL_FORM_STATE);
    setFormErrors({});
    setDialogOpen(true);
  };

  const handleCloseDialog = () => {
    setDialogOpen(false);
    setEditingMenu(null);
    setFormData(INITIAL_FORM_STATE);
    setFormErrors({});
  };

  const handleDialogOpenChange = (open: boolean) => {
    setDialogOpen(open);
    if (!open) {
      setEditingMenu(null);
      setFormErrors({});
      if (!submitting) {
        setFormData(INITIAL_FORM_STATE);
      }
    }
  };

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => {
    const { name, value } = e.target;
    setFormData((prev) => ({
      ...prev,
      [name]: value,
    }));
    if (formErrors[name]) {
      setFormErrors((prev) => ({ ...prev, [name]: undefined }));
    }
  };

  const filteredMenus = menus.filter((menu) => {
    const q = searchQuery.toLowerCase();
    return (
      menu.title.toLowerCase().includes(q) ||
      (menu.description || '').toLowerCase().includes(q)
    );
  });

  const getMarketName = (marketId?: string) => {
    if (!marketId) return null;
    const market = markets.find((m) => m.id === marketId);
    return market?.name || null;
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Menus</h1>
          <p className="text-muted-foreground mt-1">
            Manage your weekly menus – {menus.length} total
          </p>
        </div>
        <Button onClick={handleOpenCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Create Menu
        </Button>
      </div>

      <Card>
        <CardHeader><CardTitle>Current weekly selection checks</CardTitle></CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>These checks compare the published selection with Square. A name alone cannot confirm item identity. Counts still need a physical check.</p>
          {diagnosticError && <p role="alert">{diagnosticError}</p>}
          {!diagnostics && !diagnosticError && <p>Loading checks…</p>}
          {diagnostics && <>
            <p>Menu status is {diagnostics.status}. {diagnostics.menu ? `${formatDateRange(diagnostics.menu.weekStart, diagnostics.menu.weekEnd)} (America/New_York)` : 'No dated selection is being shown as current.'}</p>
            {diagnostics.issues?.map((issue: string) => <p key={issue}>{issue}</p>)}
            {diagnostics.status === 'active' && <p>Square catalog read · {diagnostics.squareStatus}. Physical stock and payment eligibility remain unverified.</p>}
            {diagnostics.items?.map((item: any) => <div key={item.reference} className="border-t py-2">
              <p className="font-semibold">{item.name} · {item.mapping} · price {item.price}</p>
              <p>Website price list {item.expectedCents === null ? 'unknown' : `$${(item.expectedCents / 100).toFixed(2)}`} · {item.mapping === 'candidate_only' ? 'Unconfirmed Square candidate' : 'Square'} {item.observedCents === null ? 'unknown' : `$${(item.observedCents / 100).toFixed(2)}`}</p>
              {item.issues?.map((issue:string) => <p key={issue} className="break-words text-amber-800">{issue}</p>)}
              <p>Square Online on Dec 22, 2026 · {item.listingOnDec22 || 'unverified'} · current channel {item.onlineVisibility}</p>
              {item.candidates.map((candidate: any, index: number) => <p className="break-words" key={candidate.id+'-'+index}>{candidate.name} · Square {candidate.id} · location {candidate.location}{candidate.archived ? ', archived' : ''}</p>)}
              {item.variations?.map((option: any, index: number) => <p key={option.id+'-'+index} className="break-words text-xs">
                {option.label} · {option.id} · {option.mapping} · {option.location} · Square {option.countStatus}
                {option.countStatus==='reported' ? ' '+option.quantity : ''}{option.calculatedAt?' as of '+option.calculatedAt:''}
              </p>)}
              {item.missingVariations?.map((id:string)=><p key={id} className="text-amber-800">Check missing or mismatched variation {id}</p>)}
              <p>Website · {item.website} · Physical stock {item.physicalStock} · Purchase eligibility {item.purchaseEligibility}</p>
            </div>)}
          </>}
          <Button type="button" variant="outline" size="sm" onClick={fetchDiagnostics}>Refresh checks</Button>
        </CardContent>
      </Card>

      {/* Search */}
      <div className="flex items-center gap-4">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search menus..."
            value={searchQuery}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchQuery(e.target.value)}
            className="pl-10"
            aria-label="Search menus"
          />
        </div>
        <Button variant="outline" onClick={fetchMenus} disabled={loading}>
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </Button>
      </div>

      {/* Menus Grid */}
      {loading ? (
        <div className="text-center py-12">
          <RefreshCw className="h-8 w-8 animate-spin mx-auto text-muted-foreground mb-4" />
          <p className="text-muted-foreground">Loading menus...</p>
        </div>
      ) : filteredMenus.length === 0 ? (
        <Card>
          <CardContent className="text-center py-12">
            <ImageIcon className="h-12 w-12 mx-auto text-muted-foreground/50 mb-4" />
            <p className="text-muted-foreground mb-4">
              {searchQuery
                ? 'No menus found matching your search.'
                : 'No menus yet. Create your first weekly menu.'}
            </p>
            {!searchQuery && menus.length === 0 && (
              <Button onClick={handleOpenCreate}>
                <Plus className="mr-2 h-4 w-4" />
                Create Menu
              </Button>
            )}
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          {filteredMenus.map((menu) => (
            <Card key={menu.id} className="overflow-hidden hover:shadow-md transition-shadow">
              {/* Thumbnail */}
              {(menu.thumbnailUrl || menu.imageUrl) && (
                <div className="aspect-video bg-muted overflow-hidden">
                  <img
                    src={menu.thumbnailUrl || menu.imageUrl}
                    alt={menu.title}
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
              <CardHeader className="pb-3">
                <div className="flex items-start justify-between gap-2">
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <ImageIcon className="h-4 w-4 text-emerald-500 flex-shrink-0" />
                    <span className="line-clamp-1">{menu.title}</span>
                  </CardTitle>
                  <Badge
                    variant={menu.isActive ? 'default' : 'secondary'}
                    className={
                      menu.isActive
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                        : ''
                    }
                  >
                    {menu.isActive ? 'Active' : menu.isArchived ? 'Archived' : 'Draft'}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex items-center gap-1 text-sm text-muted-foreground">
                  <Calendar className="h-3.5 w-3.5" />
                  <span>{formatDateRange(menu.weekStart, menu.weekEnd)}</span>
                </div>

                {menu.description && (
                  <p className="text-sm text-muted-foreground line-clamp-2">
                    {menu.description}
                  </p>
                )}

                {getMarketName(menu.marketId) && (
                  <p className="text-xs text-muted-foreground">
                    Market: {getMarketName(menu.marketId)}
                  </p>
                )}

                {(menu.canvaUrl || menu.printUrl || (menu.seasonalTags && menu.seasonalTags.length > 0)) && (
                  <div className="space-y-2 rounded-lg bg-muted/50 p-3 text-xs text-muted-foreground">
                    {menu.seasonalTags && menu.seasonalTags.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {menu.seasonalTags.map((tag) => (
                          <span key={tag} className="rounded-full bg-background px-2 py-0.5">{tag}</span>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-wrap gap-3">
                      {menu.canvaUrl && <a href={menu.canvaUrl} target="_blank" rel="noreferrer" className="text-emerald-700 hover:underline">Open Canva source</a>}
                      {menu.printUrl && <a href={menu.printUrl} target="_blank" rel="noreferrer" className="text-emerald-700 hover:underline">Printable file</a>}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 pt-3 border-t">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleOpenEdit(menu)}
                    disabled={menu.isActive || menu.isArchived}
                  >
                    <Edit className="h-4 w-4 mr-1" />
                    Edit
                  </Button>
                  {!menu.isActive && !menu.isArchived && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handlePublication(menu, 'publish')}
                      className="text-emerald-600 border-emerald-200 hover:bg-emerald-50 dark:border-emerald-800 dark:hover:bg-emerald-900/20"
                    >
                      <CheckCircle className="h-4 w-4 mr-1" />
                      Publish
                    </Button>
                  )}
                  {menu.isActive && <Button variant="outline" size="sm" onClick={() => handlePublication(menu, 'unpublish')}>Unpublish</Button>}
                  {menu.isArchived && <Button variant="outline" size="sm" onClick={() => handlePublication(menu, 'restore')}>Restore draft</Button>}
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-red-600 border-red-200 hover:bg-red-50 dark:border-red-800 dark:hover:bg-red-900/20"
                    onClick={() => {
                      setMenuToDelete(menu);
                      setDeleteDialogOpen(true);
                    }}
                    disabled={menu.isActive || menu.isArchived}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Create/Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={handleDialogOpenChange}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingMenu ? 'Edit Menu' : 'Create New Menu'}
            </DialogTitle>
            <DialogDescription>
              {editingMenu
                ? 'Update the menu information below.'
                : 'Enter the details for the new weekly menu.'}
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="title">Title *</Label>
                <Input
                  id="title"
                  name="title"
                  value={formData.title}
                  onChange={handleInputChange}
                  placeholder="Week of June 2, 2026"
                  className={formErrors.title ? 'border-red-500' : ''}
                />
                {formErrors.title && (
                  <p className="text-xs text-red-500">{formErrors.title}</p>
                )}
              </div>

              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="imageUrl">Menu Image URL *</Label>
                <p className="text-xs text-muted-foreground">Paste a public Canva export or image URL. For best results, export a vertical PNG/JPG and host it at a public URL.</p>
                <Input
                  id="imageUrl"
                  name="imageUrl"
                  type="url"
                  value={formData.imageUrl}
                  onChange={handleInputChange}
                  placeholder="https://example.com/menu-image.png"
                  className={formErrors.imageUrl ? 'border-red-500' : ''}
                />
                {formErrors.imageUrl && (
                  <p className="text-xs text-red-500">{formErrors.imageUrl}</p>
                )}
              </div>

              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="thumbnailUrl">Thumbnail URL (optional)</Label>
                <Input
                  id="thumbnailUrl"
                  name="thumbnailUrl"
                  type="url"
                  value={formData.thumbnailUrl}
                  onChange={handleInputChange}
                  placeholder="https://example.com/menu-thumb.png"
                  className={formErrors.thumbnailUrl ? 'border-red-500' : ''}
                />
                {formErrors.thumbnailUrl && (
                  <p className="text-xs text-red-500">{formErrors.thumbnailUrl}</p>
                )}
              </div>

              <div className="space-y-2 md:col-span-2 rounded-xl border border-emerald-100 bg-emerald-50/60 p-4">
                <Label className="text-emerald-950">Canva workflow</Label>
                <p className="text-xs leading-5 text-emerald-800">
                  Keep the editable Canva design link here, publish the exported image above, and add a printable PDF/image URL if you want shoppers or market staff to print the menu.
                </p>
                <div className="mt-3 grid gap-3 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="canvaUrl">Editable Canva link (optional)</Label>
                    <Input
                      id="canvaUrl"
                      name="canvaUrl"
                      type="url"
                      value={formData.canvaUrl || ''}
                      onChange={handleInputChange}
                      placeholder="https://www.canva.com/design/..."
                      className={formErrors.canvaUrl ? 'border-red-500' : ''}
                    />
                    {formErrors.canvaUrl && (
                      <p className="text-xs text-red-500">{formErrors.canvaUrl}</p>
                    )}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="printUrl">Printable file URL (optional)</Label>
                    <Input
                      id="printUrl"
                      name="printUrl"
                      type="url"
                      value={formData.printUrl || ''}
                      onChange={handleInputChange}
                      placeholder="https://.../weekly-menu.pdf"
                      className={formErrors.printUrl ? 'border-red-500' : ''}
                    />
                    {formErrors.printUrl && (
                      <p className="text-xs text-red-500">{formErrors.printUrl}</p>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor="weekStart">Week Start (Monday) *</Label>
                <Input
                  id="weekStart"
                  name="weekStart"
                  type="date"
                  value={formData.weekStart}
                  onChange={handleInputChange}
                  className={formErrors.weekStart ? 'border-red-500' : ''}
                />
                {formErrors.weekStart && (
                  <p className="text-xs text-red-500">{formErrors.weekStart}</p>
                )}
              </div>

              <div className="space-y-2">
                <Label htmlFor="weekEnd">Week End (Sunday) *</Label>
                <Input
                  id="weekEnd"
                  name="weekEnd"
                  type="date"
                  value={formData.weekEnd}
                  onChange={handleInputChange}
                  className={formErrors.weekEnd ? 'border-red-500' : ''}
                />
                {formErrors.weekEnd && (
                  <p className="text-xs text-red-500">{formErrors.weekEnd}</p>
                )}
              </div>

              {markets.length > 0 && (
                <div className="space-y-2 md:col-span-2">
                  <Label htmlFor="marketId">Market (optional)</Label>
                  <select
                    id="marketId"
                    name="marketId"
                    value={formData.marketId || ''}
                    onChange={(e) =>
                      setFormData((prev) => ({ ...prev, marketId: e.target.value }))
                    }
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                  >
                    <option value="">All markets</option>
                    {markets.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description (optional)</Label>
              <Textarea
                id="description"
                name="description"
                value={formData.description}
                onChange={handleInputChange}
                rows={3}
                placeholder="This week featuring our seasonal summer specials..."
                className={formErrors.description ? 'border-red-500' : ''}
              />
              {formErrors.description && (
                <p className="text-xs text-red-500">{formErrors.description}</p>
              )}
            </div>

            <div className="space-y-2">
              <Label htmlFor="seasonalTags">Seasonal tags (optional)</Label>
              <Input
                id="seasonalTags"
                name="seasonalTagsText"
                value={(formData.seasonalTags || []).join(', ')}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => setFormData((prev) => ({ ...prev, seasonalTags: parseTagList(e.target.value) }))}
                placeholder="summer, market favorites, preorder"
              />
              <p className="text-xs text-muted-foreground">Comma-separated labels shown on the public menu page.</p>
            </div>

            <fieldset className="space-y-2 rounded-lg border p-4">
              <legend className="px-1 font-semibold">Choose this week’s flavors</legend>
              <p className="text-sm text-muted-foreground">Selection controls the menu only. It does not set physical stock or enable payment.</p>
              {unavailableSelections.map(id => {
                const old = PRODUCTS.find(p => p.id === id);
                return <p className="break-words text-amber-800" key={id}>
                  {old?.name || id} · {old ? unavailableWeeklyReason(old) : 'missing product'}
                  <Button type="button" variant="link" onClick={() => setFormData(previous => ({
                    ...previous, linkedProducts:(previous.linkedProducts || []).filter(ref => ref !== id),
                  }))}>Remove from draft</Button>
                </p>;
              })}
              <div className="grid max-h-64 gap-2 overflow-y-auto sm:grid-cols-2">
                {weeklyOptions.map(product => (
                  <label key={product.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={(formData.linkedProducts || []).includes(product.id)}
                      onChange={event => setFormData(previous => ({ ...previous, linkedProducts: event.target.checked
                        ? [...(previous.linkedProducts || []), product.id]
                        : (previous.linkedProducts || []).filter(id => id !== product.id) }))} />
                    {product.name}
                  </label>
                ))}
              </div>
            </fieldset>
            <p className="text-sm text-muted-foreground">Saving creates or updates a draft. Publish it separately when the dated week is current.</p>

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={handleCloseDialog}
                disabled={submitting}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? (
                  <>
                    <RefreshCw className="mr-2 h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : editingMenu ? (
                  'Save Changes'
                ) : (
                  'Create Menu'
                )}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Archive Menu</AlertDialogTitle>
            <AlertDialogDescription>
              Archive &quot;{menuToDelete?.title}&quot;? Its history will be preserved. Only previously published content can appear in the public archive. You can restore the menu to a draft later.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => setMenuToDelete(null)}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-red-600 hover:bg-red-700"
            >
              Archive
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
