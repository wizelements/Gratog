'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { Menu, X, ShoppingBag, User, LogIn } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/contexts/AuthContext';
import CartBadge from '@/components/CartBadge';

export default function Header() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const toggle = useRef(null);
  const [interactive, setInteractive] = useState(false);
  useEffect(() => { setInteractive(true); }, []);
  const pathname = usePathname();
  const { isAuthenticated } = useAuth();

  const isActive = (path) => pathname === path || pathname?.startsWith(`${path}/`);
  const isMobileActive = (path) => pathname === path || pathname?.startsWith(`${path}/`);
  const desktopNavItems = [
    { href: '/catalog', label: 'Order for Yourself' },
    { href: '/weekly-menu', label: 'Weekly Menu' },
    { href: '/markets', label: 'Markets' },
    { href: '/#delivery', label: 'Delivery' },
    { href: '/events', label: 'Events' },
    { href: '/about', label: 'About' },
  ];
  const mobileNavItems = [
    { href: '/catalog', label: 'Order for Yourself' },
    { href: '/weekly-menu', label: 'Weekly Menu' },
    { href: '/markets', label: 'Markets' },
    { href: '/#delivery', label: 'Delivery' },
    { href: '/events', label: 'Events' },
    { href: '/about', label: 'About' },
    { href: '/wholesale', label: 'Wholesale / Partners' },
    { href: '/contact', label: 'Contact' },
    {
      href: isAuthenticated ? '/profile' : '/login',
      label: isAuthenticated ? 'Account' : 'Login',
    },
  ];

  return (
    <header onKeyDown={event => {
      if (isMenuOpen && event.key === 'Escape') {
        setIsMenuOpen(false);
        toggle.current?.focus();
      }
    }} id="navigation" className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60 shadow-sm" role="banner">
      <div className="bg-emerald-950 px-4 py-2 text-center text-xs font-medium leading-5 text-emerald-50 sm:text-sm">
        Proudly serving Georgia. Orders fulfilled in Georgia only.{' '}
        <Link href="/policies#shipping" className="underline underline-offset-2 hover:text-white">Ordering details</Link>
      </div>
      {/* Primary navigation */}
      <div className="container flex h-16 items-center justify-between gap-4">
        {/* Logo */}
        <Link href="/" aria-label="Taste of Gratitude home" className="flex items-center space-x-2 group flex-shrink-0">
          <div className="relative">
            <ShoppingBag className="h-6 w-6 text-emerald-700 transition-transform group-hover:scale-105" />
          </div>
          <span className="text-lg sm:text-xl font-bold bg-gradient-to-r from-emerald-700 to-emerald-500 bg-clip-text text-transparent hidden sm:inline">
            Taste of Gratitude
          </span>
        </Link>

        <nav className="hidden xl:flex flex-1 items-center justify-center gap-5 lg:gap-7" aria-label="Main navigation">
          {desktopNavItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className={`text-sm font-medium transition-colors hover:text-emerald-700 ${
                isActive(item.href) ? 'text-emerald-700' : 'text-gray-800'
              }`}
              aria-current={isActive(item.href) ? 'page' : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Right Side Controls */}
        <div className="hidden md:flex items-center gap-2 ml-auto flex-shrink-0">
          <CartBadge />
          <Button
            asChild
            size="sm"
            className="min-h-11 rounded-full bg-emerald-700 text-white hover:bg-emerald-800"
          >
            <Link href="/order-request">Start an order</Link>
          </Button>
          {isAuthenticated ? (
            <Button
              asChild
              size="sm"
              variant="outline"
              className="border-emerald-700/50 text-emerald-800 hover:bg-emerald-800 hover:text-white"
            >
              <Link href="/profile">
                <User className="h-4 w-4 mr-1" />
                Profile
              </Link>
            </Button>
          ) : (
            <Button
              asChild
              size="sm"
              variant="outline"
              className="border-emerald-700/50 text-emerald-800 hover:bg-emerald-800 hover:text-white"
            >
              <Link href="/login">
                <LogIn className="h-4 w-4 mr-1" />
                Login
              </Link>
            </Button>
          )}
        </div>

        {/* Mobile Menu Button */}
        <Button
          variant="ghost"
          size="icon"
          className="xl:hidden h-11 w-11 hover:bg-emerald-700/10"
          onClick={() => setIsMenuOpen(!isMenuOpen)}
          aria-label={isMenuOpen ? "Close menu" : "Open menu"}
          disabled={!interactive}
          ref={toggle}
          aria-expanded={isMenuOpen}
          aria-controls="mobile-menu"
        >
          {isMenuOpen ? <X className="h-6 w-6" aria-hidden="true" /> : <Menu className="h-6 w-6" aria-hidden="true" />}
        </Button>
      </div>

      {/* Mobile Navigation */}
      {isMenuOpen && (
        <div id="mobile-menu" className="xl:hidden border-t bg-background/98 backdrop-blur animate-slide-up max-h-[calc(100dvh-14rem)] overflow-y-auto">
          <div className="container py-4">
            <nav className="space-y-1" aria-label="Mobile navigation">
              {mobileNavItems.map((item) => {
                const active = isMobileActive(item.href);

                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`flex min-h-12 items-center rounded-lg px-4 text-base font-medium transition-colors ${
                      active
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'text-gray-800 hover:bg-gray-50 hover:text-emerald-800'
                    }`}
                    onClick={() => setIsMenuOpen(false)}
                    aria-current={active ? 'page' : undefined}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>
        </div>
      )}
    </header>
  );
}
