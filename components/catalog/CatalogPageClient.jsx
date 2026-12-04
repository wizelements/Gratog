'use client';

import { useState, useEffect, useRef, useMemo, Suspense, startTransition, useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from 'next/navigation';
import { logger } from '@/lib/logger';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent } from '@/components/ui/sheet';
import EnhancedProductCard from '@/components/EnhancedProductCard';
import ProductCard from '@/components/ProductCard';
import InfoBoardProductCard from '@/components/InfoBoardProductCard';
import RetentionForm from '@/components/RetentionForm';

import { Sparkles, Grid, List, Droplets, Heart, Award, Search, X, Info, SlidersHorizontal } from 'lucide-react';
import { toast } from 'sonner';
import AnalyticsSystem from '@/lib/analytics';
import { track } from '@/utils/analytics';
import Link from 'next/link';
import { SkeletonProductGrid } from '@/components/SkeletonProductCard';
import { Skeleton } from '@/components/ui/skeleton';
import { 
  enrichProductWithHealthBenefits, 
  filterProductsByHealthBenefit,
  getHealthBenefitCounts 
} from '@/lib/health-benefits';
import { hasRealImage, sortProductsByImagePriority } from '@/lib/product-enhancements';
import {
  getCategoryLabelById,
  getProductSearchRelevanceScore,
  normalizeStorefrontText,
  productMatchesSearchQuery,
  productMatchesCategory,
  resolveCategoryAlias
} from '@/lib/storefront-query';

const FEATURED_INGREDIENTS = ['Ginger', 'Pineapple', 'Mint', 'Basil'];

function hasListedIngredient(product, term) {
  if (!Array.isArray(product.ingredients)) return false;
  return product.ingredients.some((ingredient) => {
    const name = typeof ingredient === 'string' ? ingredient : ingredient?.name;
    return normalizeStorefrontText(name).split(' ').includes(term);
  });
}

export default function CatalogPage({ initialProducts = [], initialCategories = [] }) {
  return (
    <Suspense fallback={<CatalogLoadingFallback />}>
      <CatalogContent initialProducts={initialProducts} initialCategories={initialCategories} />
    </Suspense>
  );
}

function CatalogLoadingFallback() {
  return (
    <div className="min-h-screen">
      <section className="bg-background py-16">
        <div className="container text-center">
          <Skeleton className="h-8 w-48 mx-auto mb-4" />
          <Skeleton className="h-12 w-96 mx-auto mb-4" />
          <Skeleton className="h-6 w-80 mx-auto" />
        </div>
      </section>
      <section className="py-16">
        <div className="container">
          <SkeletonProductGrid count={6} />
        </div>
      </section>
    </div>
  );
}

function CatalogContent({ initialProducts = [], initialCategories = [] } = {}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const infoMode = searchParams?.get('mode') === 'info';
  const urlSearchQuery = (searchParams?.get('search') || searchParams?.get('q') || '').trim();
  const urlCategory = resolveCategoryAlias(searchParams?.get('category') || searchParams?.get('type') || 'all');
  const hydratedInitialProducts = useMemo(
    () => sortProductsByImagePriority((initialProducts || []).map(enrichProductWithHealthBenefits)),
    [initialProducts]
  );

  // Core state - minimal and clean
  const [products, setProducts] = useState(hydratedInitialProducts);
  const [categories, setCategories] = useState(initialCategories);
  const [loading, setLoading] = useState(initialProducts.length === 0);
  
  // Filter inputs (single source of truth)
  const [selectedCategory, setSelectedCategory] = useState(urlCategory || 'all');
  const [selectedHealthBenefit, setSelectedHealthBenefit] = useState('all');
  const [searchQuery, setSearchQuery] = useState(urlSearchQuery);
  const [ingredient, setIngredient] = useState('');
  const [recommendedIds, setRecommendedIds] = useState(null);
  
  // UI state
  const [viewMode, setViewMode] = useState('grid');
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  
  const searchInputRef = useRef(null);
  const lastTrackedSearchRef = useRef('');

  useEffect(() => {
    setProducts(hydratedInitialProducts);
    setCategories(initialCategories);
  }, [hydratedInitialProducts, initialCategories]);

  useEffect(() => {
    setSearchQuery(urlSearchQuery);
  }, [urlSearchQuery]);

  useEffect(() => {
    setSelectedCategory(urlCategory || 'all');
  }, [urlCategory]);

  // Fetch products once on mount with timeout
  useEffect(() => {
    if (initialProducts.length > 0) {
      AnalyticsSystem.initPostHog();
      return;
    }

    const fetchProducts = async () => {
      try {
        setLoading(true);
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000); // 8sec timeout
        
        const response = await fetch('/api/products', {
          signal: controller.signal,
          cache: 'no-store'
        });
        clearTimeout(timeout);
        const data = await response.json();
        
        if (data.success && data.products) {
          const enrichedProducts = sortProductsByImagePriority(
            data.products.map(enrichProductWithHealthBenefits)
          );
          startTransition(() => {
            setProducts(enrichedProducts);
            setCategories(data.categories || []);
          });
          logger.debug(`✅ Loaded ${enrichedProducts.length} products from ${data.source}`);
        }
      } catch (error) {
        console.error('Failed to fetch products:', error);
        // Don't show error toast on timeout - show empty state instead
        if (error.name !== 'AbortError') {
          toast.error('Failed to load products. Please refresh the page.');
        }
        startTransition(() => {
          setProducts([]);
          setCategories([]);
        });
      } finally {
        setLoading(false);
      }
    };
    
    fetchProducts();
    AnalyticsSystem.initPostHog();
  }, [initialProducts]);

  // Derived: Health benefit counts (memoized)
  const healthBenefitCounts = useMemo(() => {
    return getHealthBenefitCounts(products);
  }, [products]);

  // Derived: Display products (single source of filtering truth)
  const displayProducts = useMemo(() => {
    if (!products.length) return [];

    let result = products;
    const normalizedSearchTerm = normalizeStorefrontText(searchQuery);

    // Quiz recommendations take priority
    if (recommendedIds) {
      result = result.filter(p => recommendedIds.has(p.id));
    } else {
      // Health benefit filter
      if (selectedHealthBenefit !== 'all') {
        result = filterProductsByHealthBenefit(result, selectedHealthBenefit);
      }

      // Category filter
      if (selectedCategory !== 'all') {
        result = result.filter((product) => productMatchesCategory(product, selectedCategory));
      }
    }

    if (ingredient) {
      result = result.filter((product) => hasListedIngredient(product, ingredient.toLowerCase()));
    }

    // Search filter (works on top of other filters)
    if (normalizedSearchTerm.length >= 2) {
      result = result.filter(product => productMatchesSearchQuery(product, normalizedSearchTerm));

      result = [...result].sort((a, b) => {
        const aName = normalizeStorefrontText(a.name || '');
        const bName = normalizeStorefrontText(b.name || '');
        const scoreDelta = getProductSearchRelevanceScore(b, normalizedSearchTerm) - getProductSearchRelevanceScore(a, normalizedSearchTerm);
        if (scoreDelta !== 0) {
          return scoreDelta;
        }

        const imageDelta = Number(hasRealImage(b)) - Number(hasRealImage(a));
        if (imageDelta !== 0) {
          return imageDelta;
        }

        const stockDelta = Number(b.inStock !== false) - Number(a.inStock !== false);
        if (stockDelta !== 0) {
          return stockDelta;
        }

        return aName.localeCompare(bName);
      });
    }

    return result;
  }, [products, selectedCategory, selectedHealthBenefit, searchQuery, recommendedIds, ingredient]);

  // Derived: Category list for UI
  const productCategories = useMemo(() => {
    if (loading) {
      return [
        { id: 'all', label: 'All Products', count: null, icon: '✨', isLoading: true },
        { id: 'skeleton-1', label: 'Category', count: null, isLoading: true },
        { id: 'skeleton-2', label: 'Category', count: null, isLoading: true },
      ];
    }
    
    if (categories.length > 0) {
      const dedupedCategories = new Map();

      categories.forEach((category) => {
        const id = resolveCategoryAlias(category.name);
        const existing = dedupedCategories.get(id);
        if (existing) {
          existing.count = (existing.count || 0) + (category.count || 0);
          return;
        }

        dedupedCategories.set(id, {
          id,
          label: getCategoryLabelById(id, category.name),
          count: category.count,
          icon: category.icon
        });
      });

      return [
        { id: 'all', label: 'All Products', count: products.length, icon: '✨' },
        ...Array.from(dedupedCategories.values())
      ];
    }

    const fallbackCounts = new Map();

    products.forEach((product) => {
      const categoryId = resolveCategoryAlias(
        product.intelligentCategory ||
        product.categoryData?.name ||
        product.category ||
        'Other'
      );

      const current = fallbackCounts.get(categoryId) || { count: 0, icon: '📦' };
      fallbackCounts.set(categoryId, {
        ...current,
        count: current.count + 1
      });
    });

    return [
      { id: 'all', label: 'All Products', count: products.length },
      ...Array.from(fallbackCounts.entries())
        .map(([id, data]) => ({
          id,
          label: getCategoryLabelById(id, id),
          count: data.count,
          icon: data.icon
        }))
        .sort((a, b) => b.count - a.count)
    ];
  }, [categories, products, loading]);

  const selectedCategoryLabel = useMemo(() => {
    if (selectedCategory === 'all') {
      return 'All Products';
    }

    return productCategories.find(category => category.id === selectedCategory)?.label || selectedCategory;
  }, [productCategories, selectedCategory]);

  // Derived: Check if any filters are active
  const trimmedSearchQuery = searchQuery.trim();
  const hasSearchFilter = normalizeStorefrontText(trimmedSearchQuery).length >= 2;
  const hasActiveFilters = Boolean(ingredient) || selectedCategory !== 'all' || selectedHealthBenefit !== 'all' || hasSearchFilter || recommendedIds;
  const activeFilterCount = Number(Boolean(ingredient)) + Number(selectedCategory !== 'all') + Number(selectedHealthBenefit !== 'all') + Number(hasSearchFilter) + Number(!!recommendedIds);
  const isSearchMode = hasSearchFilter;
  const displayCount = displayProducts.length;

  const updateCatalogUrl = useCallback((updater) => {
    const params = new URLSearchParams(searchParams?.toString() || '');
    updater(params);

    const nextQuery = params.toString();
    const currentQuery = searchParams?.toString() || '';

    if (nextQuery === currentQuery) {
      return;
    }

    router.replace(nextQuery ? `/catalog?${nextQuery}` : '/catalog', { scroll: false });
  }, [router, searchParams]);

  useEffect(() => {
    const legacySearch = searchParams?.get('q');
    const legacyCategory = searchParams?.get('type');

    if (!legacySearch && !legacyCategory) {
      return;
    }

    updateCatalogUrl((params) => {
      if (legacySearch && !params.get('search')) {
        params.set('search', legacySearch);
      }

      if (legacyCategory && !params.get('category')) {
        params.set('category', resolveCategoryAlias(legacyCategory));
      }

      params.delete('q');
      params.delete('type');
    });
  }, [searchParams, updateCatalogUrl]);

  useEffect(() => {
    const timeout = setTimeout(() => {
      const trimmed = searchQuery.trim();

      updateCatalogUrl((params) => {
        params.delete('q');

        if (trimmed.length >= 2) {
          params.set('search', trimmed);
          return;
        }

        params.delete('search');
      });
    }, 250);

    return () => clearTimeout(timeout);
  }, [searchQuery, updateCatalogUrl]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    const normalized = normalizeStorefrontText(trimmed);

    if (normalized.length < 2 || normalized === lastTrackedSearchRef.current) {
      return;
    }

    const timeout = setTimeout(() => {
      lastTrackedSearchRef.current = normalized;
      track('search_query', {
        query: trimmed,
        category: selectedCategory,
        resultsCount: displayProducts.length,
        source: 'catalog_search',
      });
    }, 700);

    return () => clearTimeout(timeout);
  }, [searchQuery, selectedCategory, displayProducts.length]);

  // Handlers - clean and simple
  const handleCategoryChange = (categoryId) => {
    setSelectedCategory(categoryId);
    setRecommendedIds(null);
    track('category_view', { category: categoryId, source: 'catalog_filter' });

    updateCatalogUrl((params) => {
      params.delete('type');
      if (categoryId === 'all') {
        params.delete('category');
        return;
      }

      params.set('category', categoryId);
    });
  };

  const handleHealthBenefitChange = (benefitId) => {
    setSelectedHealthBenefit(benefitId);
    setRecommendedIds(null);
    if (benefitId !== 'all') {
      track('ingredient_filter', { ingredient: benefitId, source: 'catalog_filter' });
    }
  };

  const handleSearchChange = (e) => {
    setSearchQuery(e.target.value);
  };

  const clearSearch = () => {
    setSearchQuery('');

    updateCatalogUrl((params) => {
      params.delete('search');
      params.delete('q');
    });

    searchInputRef.current?.focus();
  };

  const clearAllFilters = () => {
    setSelectedCategory('all');
    setSelectedHealthBenefit('all');
    setIngredient('');
    setSearchQuery('');
    setRecommendedIds(null);

    updateCatalogUrl((params) => {
      params.delete('search');
      params.delete('q');
      params.delete('category');
      params.delete('type');
    });
  };

  const handleCheckout = () => {
    router.push('/order');
  };

  // Get label for active health benefit
  const activeHealthBenefitLabel = healthBenefitCounts.find(b => b.id === selectedHealthBenefit)?.label || selectedHealthBenefit;

  return (
    <div className="min-h-screen bg-[#fbfaf5] text-stone-950">
      {/* Header Section */}
      <section className="border-b border-emerald-900/10 bg-gradient-to-b from-[#f6f2e8] via-[#fbfaf5] to-white py-10 sm:py-14">
        <div className="container">
          <div className="mx-auto mb-10 max-w-4xl text-center sm:mb-12">
            <p className="mb-4 inline-flex rounded-full border border-emerald-200 bg-white/80 px-4 py-2 text-xs font-bold uppercase tracking-[0.18em] text-emerald-800 shadow-sm">
              Georgia online shop • small-batch favorites
            </p>
            <h1 className="text-balance font-serif text-4xl leading-[1.05] tracking-tight text-emerald-950 md:text-6xl">
              Order for yourself. No market visit needed.
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-lg leading-8 text-stone-700">
              Select your drinks or sea moss, add them to your cart, and check your full address for local delivery at checkout. Only eligible items and confirmed options can proceed to payment.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-2 text-sm font-medium text-emerald-900">
              <span className="rounded-full bg-white px-4 py-2 shadow-sm">Georgia orders only</span>
              <span className="rounded-full bg-white px-4 py-2 shadow-sm">No market visit required for eligible orders</span>
              <span className="rounded-full bg-white px-4 py-2 shadow-sm">Secure checkout</span>
            </div>
            {!infoMode ? (
              <Link href="/catalog?mode=info" className="mt-6 inline-flex items-center text-sm font-semibold text-emerald-800 underline-offset-4 hover:underline">
                <Info className="h-4 w-4 mr-2" aria-hidden="true" />
                View info board mode
              </Link>
            ) : (
              <Link href="/catalog" className="mt-6 inline-flex items-center text-sm font-semibold text-emerald-800 underline-offset-4 hover:underline">
                <Sparkles className="h-4 w-4 mr-2" aria-hidden="true" />
                Return to full catalog
              </Link>
            )}
            
            {!infoMode && (
              <div className="mx-auto mt-8 max-w-3xl rounded-2xl border border-emerald-200 bg-white p-5 text-left shadow-sm" aria-label="How to order for delivery">
                <h2 className="text-xl font-semibold text-stone-950">Ordering for yourself? Here’s how.</h2>
                <ol className="mt-3 grid gap-3 text-sm leading-6 text-stone-700 sm:grid-cols-3">
                  <li><strong>1. Add your favorites.</strong> Select products and quantities below.</li>
                  <li><strong>2. Check delivery.</strong> Enter your complete address in checkout; availability and fees are confirmed there.</li>
                  <li><strong>3. Review and pay.</strong> Confirm the order and delivery details before paying.</li>
                </ol>
                <p className="mt-4 text-sm text-stone-600">Want Browns Mill-area Monday pickup instead? <Link href="/contact?request=non-market-pickup" className="font-semibold text-emerald-800 underline underline-offset-4">Ask about a non-market appointment</Link>. Online appointment booking is not open yet.</p>
              </div>
            )}
            
            {/* Info Mode Banner */}
            {infoMode && (
              <Card className="max-w-2xl mx-auto mt-8 bg-white border-emerald-900/10 shadow-sm rounded-[1.5rem]">
                <CardContent className="p-6 text-center">
                  <div className="flex items-center justify-center gap-3 mb-2">
                    <Info className="w-6 h-6 text-emerald-700" aria-hidden="true" />
                    <h3 className="text-xl font-semibold text-gray-900">Info Board Mode</h3>
                  </div>
                  <p className="text-gray-600">
                    Explore products by flavor and ingredient direction. Filter by preference tags to discover your next favorite.
                  </p>
                </CardContent>
              </Card>
            )}
          </div>

          
        </div>
      </section>

      {!infoMode && (
        <section className="border-b border-emerald-900/10 bg-white py-6">
          <div className="container grid gap-4 lg:grid-cols-[1.1fr_0.9fr] lg:items-center">
            <div>
              <p className="text-sm font-bold uppercase tracking-[0.18em] text-emerald-700">Weekly menu email</p>
              <h2 className="mt-2 text-2xl font-semibold text-stone-950">Prefer to pick up at a market?</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-stone-600">
                Market pickup is separate from your personal delivery order. Only choose this if you want to visit one of our participating Georgia markets.
              </p>
              <Button asChild variant="outline" className="mt-4 h-11 rounded-full border-emerald-200 text-emerald-800 hover:bg-emerald-50">
                <Link
                  href="/preorder?utm_source=catalog_banner&utm_campaign=weekly_menu_drop"
                  onClick={() => track('catalog_preorder_click', { source: 'catalog_lead_banner' })}
                >
                  Explore market preorders
                </Link>
              </Button>
            </div>
            <RetentionForm
              intent="weekly_menu_email"
              source="catalog_page"
              title="Email me the weekly menu"
              description="Get the menu, pickup reminders, and preorder window before market day."
              cta="Email me the menu"
              collectEmail
              collectPhone={false}
              metadata={{ sourceCampaign: 'weekly_menu_drop', category: selectedCategory }}
              compact
            />
          </div>
        </section>
      )}

      {/* Product Catalog */}
      <section className="py-10 sm:py-14">
        <div className="container">
          {/* Search Bar */}
          <div className="mb-6 sm:mb-8">
            <div className="mx-auto max-w-2xl">
              <div className="relative">
                <Search className="absolute left-4 top-1/2 transform -translate-y-1/2 h-5 w-5 text-gray-400" aria-hidden="true" />
                <Input
                  ref={searchInputRef}
                  type="search"
                  inputMode="search"
                  placeholder="Search flavors, ingredients, or products"
                  value={searchQuery}
                  onChange={handleSearchChange}
                  className="min-h-[52px] rounded-full border-emerald-200 bg-white pl-12 pr-12 text-base shadow-sm focus:border-emerald-500 focus:ring-emerald-500"
                  aria-label="Search products"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={clearSearch}
                    className="absolute right-4 top-1/2 transform -translate-y-1/2 text-gray-400 hover:text-gray-600 transition-colors"
                    aria-label="Clear search"
                  >
                    <X className="h-5 w-5" />
                  </button>
                )}
              </div>
              {!infoMode && (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Filter by listed ingredient">
                  <span className="mr-1 text-sm font-medium text-stone-700">Includes</span>
                  {FEATURED_INGREDIENTS.map((name) => (
                    <button
                      key={name}
                      type="button"
                      aria-pressed={ingredient === name}
                      onClick={() => {
                        setIngredient(ingredient === name ? '' : name);
                        setRecommendedIds(null);
                      }}
                      className="min-h-11 rounded-full border border-emerald-900/25 bg-white px-4 text-sm font-semibold text-emerald-950 aria-pressed:border-emerald-900 aria-pressed:bg-emerald-900 aria-pressed:text-white"
                    >
                      {name}
                    </button>
                  ))}
                </div>
              )}
              {trimmedSearchQuery.length === 1 && (
                <p className="mt-2 text-center text-xs text-gray-500">
                  Type at least 2 characters to search
                </p>
              )}
            </div>
          </div>
          
          {/* Active Filters - Airbnb-style chips */}
          {hasActiveFilters && (
            <div className="mb-6 rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div className="flex gap-2 flex-wrap items-center">
                  <span className="text-sm text-gray-600 font-medium">Active:</span>
                  
                  {recommendedIds && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-sm text-stone-700 border border-stone-200">
                      Quiz recommendations
                      <button
                        onClick={() => setRecommendedIds(null)}
                        className="ml-1 hover:text-stone-900"
                        aria-label="Clear quiz recommendations"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                  
                  {selectedCategory !== 'all' && !recommendedIds && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-sm text-stone-700 border border-stone-200">
                      {selectedCategoryLabel}
                      <button
                        onClick={() => handleCategoryChange('all')}
                        className="ml-1 hover:text-stone-900"
                        aria-label="Remove category filter"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                  
                  {selectedHealthBenefit !== 'all' && !recommendedIds && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-sm text-stone-700 border border-stone-200">
                      {activeHealthBenefitLabel}
                      <button
                        onClick={() => handleHealthBenefitChange('all')}
                        className="ml-1 hover:text-stone-900"
                        aria-label="Remove wellness filter"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                  
                  {hasSearchFilter && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-sm text-stone-700 border border-stone-200">
                      "{searchQuery}"
                      <button
                        onClick={clearSearch}
                        className="ml-1 hover:text-stone-900"
                        aria-label="Clear search"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  )}
                </div>
                
                <Button 
                  variant="ghost" 
                  size="sm" 
                  onClick={clearAllFilters}
                  className="text-gray-600 hover:text-gray-800"
                >
                  Clear all
                </Button>
              </div>
            </div>
          )}

          {/* Category Filters + View Toggle */}
          <div className="mb-8 flex flex-col items-stretch justify-between gap-4 lg:flex-row lg:items-center">
            <div 
              className="scrollbar-hide -mx-4 flex gap-2 overflow-x-auto px-4 pb-2 lg:mx-0 lg:flex-wrap lg:justify-start lg:overflow-visible lg:px-0 lg:pb-0"
              role="radiogroup"
              aria-label="Filter by category"
            >
              {productCategories.map((category) => (
                <Button
                  key={category.id}
                  role="radio"
                  aria-checked={selectedCategory === category.id}
                  variant={selectedCategory === category.id ? "default" : "outline"}
                  onClick={() => handleCategoryChange(category.id)}
                  disabled={category.isLoading}
                  className={`min-h-[44px] shrink-0 rounded-full px-4 transition-all duration-200 ${
                    selectedCategory === category.id
                      ? "bg-emerald-700 hover:bg-emerald-800"
                      : "border-emerald-200 bg-white text-emerald-800 hover:bg-emerald-50"
                  } ${category.isLoading ? "opacity-70" : ""}`}
                >
                  {category.icon && <span className="mr-2" aria-hidden="true">{category.icon}</span>}
                  {category.label}
                </Button>
              ))}
            </div>

            {/* View Mode Toggle */}
            <div className="hidden items-center gap-2 lg:flex" role="group" aria-label="View mode">
              <Button
                variant={viewMode === 'grid' ? "default" : "outline"}
                size="sm"
                onClick={() => setViewMode('grid')}
                aria-pressed={viewMode === 'grid'}
                aria-label="Grid view"
              >
                <Grid className="w-4 h-4" aria-hidden="true" />
              </Button>
              <Button
                variant={viewMode === 'list' ? "default" : "outline"}
                size="sm"
                onClick={() => setViewMode('list')}
                aria-pressed={viewMode === 'list'}
                aria-label="List view"
              >
                <List className="w-4 h-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {/* Results Counter */}
          {!loading && (hasActiveFilters || displayCount !== products.length) && (
            <div className="mb-6 flex items-center justify-between rounded-2xl bg-white p-4 shadow-sm" aria-live="polite">
              <div className="text-sm text-emerald-700">
                {recommendedIds ? (
                  <span>Showing <strong>{displayCount}</strong> personalized recommendations</span>
                ) : isSearchMode ? (
                  <span>Showing <strong>{displayCount}</strong> results for &ldquo;{searchQuery}&rdquo;</span>
                ) : hasActiveFilters ? (
                  <span>Showing <strong>{displayCount}</strong> of {products.length} products</span>
                ) : displayCount === 0 ? (
                  <span>No products match your filters</span>
                ) : null}
              </div>
              {displayCount > 0 && displayCount <= 3 && hasActiveFilters && (
                <span className="text-xs text-amber-600 font-medium">
                  Only a few options — try adjusting filters
                </span>
              )}
            </div>
          )}

          {/* Loading State */}
          {loading && <SkeletonProductGrid count={6} />}

          {/* Products Grid */}
          {!loading && (
            <>
              <div className={`grid gap-8 ${
                viewMode === 'grid' 
                  ? 'grid-cols-1 gap-y-5 sm:grid-cols-2 lg:grid-cols-3'
                  : 'grid-cols-1 gap-y-5 lg:grid-cols-2'
              }`}>
                {displayProducts.map((product) => {
                  if (infoMode) {
                    return (
                      <InfoBoardProductCard
                        key={product.id}
                        product={product}
                      />
                    );
                  }
                  
                  const CardComponent = product.ingredients ? EnhancedProductCard : ProductCard;
                  
                  return (
                    <CardComponent
                      key={product.id}
                      product={product}
                      onCheckout={handleCheckout}
                      viewMode={viewMode}
                      isRecommended={!!recommendedIds}
                    />
                  );
                })}
              </div>

              {displayCount === 0 && (
                <div className="rounded-[1.75rem] border border-emerald-900/10 bg-white px-5 py-10 text-center shadow-sm">
                  <p className="mb-2 text-xl font-semibold text-stone-950">No matching products yet.</p>
                  <p className="mx-auto mb-5 max-w-md text-sm leading-6 text-stone-600">
                    {isSearchMode 
                      ? `Try a broader term than "${searchQuery}"  such as ginger, berry, lemonade, or sea moss.`
                      : 'Try clearing filters or browsing the full market menu.'
                    }
                  </p>
                  <Button onClick={clearAllFilters} variant="outline" className="rounded-full border-emerald-200 text-emerald-800 hover:bg-emerald-50">
                    Show All Products
                  </Button>
                  <Link href="/weekly-menu" className="mx-3 inline-flex min-h-11 items-center font-semibold text-emerald-900 underline underline-offset-4">
                    Browse Serenbe’s weekly menu
                  </Link>
                </div>
              )}
            </>
          )}
        </div>
      </section>

      {/* Trust Indicators */}
      {!loading && (
        <section className="border-y border-emerald-900/10 bg-white py-10">
          <div className="container">
            <div className="grid gap-4 text-center md:grid-cols-3">
              <div className="flex items-center gap-3">
                <div className="bg-emerald-100 w-12 h-12 rounded-full flex items-center justify-center">
                  <Droplets className="h-6 w-6 text-emerald-700" aria-hidden="true" />
                </div>
                <div className="text-left">
                  <p className="font-semibold text-gray-900">100% Small-batch</p>
                  <p className="text-sm text-gray-600">Ingredient-Forward Choices</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="bg-emerald-100 w-12 h-12 rounded-full flex items-center justify-center">
                  <Award className="h-6 w-6 text-emerald-600" aria-hidden="true" />
                </div>
                <div className="text-left">
                  <p className="font-semibold text-gray-900">Hand-Crafted</p>
                  <p className="text-sm text-gray-600">Small Batch Quality</p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="bg-stone-200 w-12 h-12 rounded-full flex items-center justify-center">
                  <Heart className="h-6 w-6 text-stone-700" aria-hidden="true" />
                </div>
                <div className="text-left">
                  <p className="font-semibold text-gray-900">Friendly Market Service</p>
                  <p className="text-sm text-gray-600">Ask Us About Ingredients</p>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* CTA Section */}
      {!loading && (
        <section className="bg-gradient-to-br from-emerald-700 to-emerald-950 py-16 text-white">
          <div className="container text-center">
            <h2 className="mb-5 text-3xl font-semibold tracking-tight md:text-5xl">
              Want a guided starting point?
            </h2>
            <p className="mx-auto mb-8 max-w-2xl text-lg text-emerald-50/90">
              Answer a few quick questions and find the Taste of Gratitude products that fit your routine.
            </p>
            <Button
              asChild
              size="lg"
              className="min-h-[52px] rounded-full bg-white px-8 text-lg text-emerald-900 shadow-md transition-colors hover:bg-emerald-50"
            >
              <Link href="/quiz">
                <Sparkles className="mr-2 h-5 w-5" aria-hidden="true" />
                Take the Quiz
              </Link>
            </Button>
            <p className="mt-6 text-xs text-emerald-200 max-w-2xl mx-auto">
              *These statements have not been evaluated by the Food and Drug Administration. This product is not intended to diagnose, treat, cure, or prevent any disease.
            </p>
          </div>
        </section>
      )}

      {/* Mobile Filter FAB */}
      {!loading && (
        <button
          type="button"
          onClick={() => setIsMobileFilterOpen(true)}
          className="md:hidden fixed bottom-[calc(9rem+env(safe-area-inset-bottom))] right-4 z-50 inline-flex items-center gap-2 rounded-full bg-emerald-700 px-4 py-3 text-white shadow-md transition-colors hover:bg-emerald-800"
          data-widget="catalog-filters"
          aria-label="Open filters"
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filters
          {activeFilterCount > 0 && (
            <span className="inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-white px-1 text-xs font-bold text-emerald-700">
              {activeFilterCount}
            </span>
          )}
        </button>
      )}

      {/* Mobile Bottom Sheet */}
      <Sheet open={isMobileFilterOpen} onOpenChange={setIsMobileFilterOpen}>
        <SheetContent
          side="bottom"
          hideClose
          className="md:hidden h-auto max-h-[85dvh] overflow-y-auto rounded-t-2xl p-5"
          data-widget="catalog-filters-panel"
        >
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-lg font-bold text-gray-900">Filters</h3>
            <button
              type="button"
              onClick={() => setIsMobileFilterOpen(false)}
              className="p-2 text-gray-600 hover:text-gray-800"
              aria-label="Close filters"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          <div className="space-y-5">
            <div>
              <p className="mb-3 text-sm font-semibold text-gray-900">Category</p>
              <select
                value={selectedCategory}
                onChange={(e) => {
                  handleCategoryChange(e.target.value);
                }}
                className="w-full rounded-lg border border-gray-300 px-3 py-2.5 text-sm"
              >
                {productCategories.map((category) => (
                  <option key={`mobile-${category.id}`} value={category.id}>
                    {category.icon ? `${category.icon} ` : ''}{category.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex gap-3">
              <Button
                onClick={() => {
                  clearAllFilters();
                  setIsMobileFilterOpen(false);
                }}
                variant="outline"
                className="flex-1 border-emerald-300 text-emerald-700"
              >
                Clear All
              </Button>
              <Button
                onClick={() => setIsMobileFilterOpen(false)}
                className="flex-1 bg-emerald-600 hover:bg-emerald-700"
              >
                Show {displayCount} Results
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
