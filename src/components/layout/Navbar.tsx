'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Heart, Menu, ShoppingCart, User, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useCart } from '@/contexts/CartContext';
import { cn } from '@/lib/utils';
import { NAV_GROUPS, activeHrefFor, type NavGroup } from './nav-config';

/**
 * Main navigation: sticky bar with SAVORA branding, grouped dropdown menus on desktop and a drawer on mobile.
 * The Security group is only rendered for admins.
 */
export default function Navbar() {
  const pathname = usePathname();
  const { user, isAuthenticated } = useAuth();
  const { itemCount } = useCart();

  const [openGroup, setOpenGroup] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const barRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<number | null>(null);

  const groups = useMemo<NavGroup[]>(
    () => NAV_GROUPS.filter((g) => !g.adminOnly || user?.role === 'admin'),
    [user?.role]
  );
  const activeHref = activeHrefFor(pathname, groups);

  // Close menus whenever the route changes.
  useEffect(() => {
    setOpenGroup(null);
    setDrawerOpen(false);
  }, [pathname]);

  // Close dropdowns on outside click / Escape.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpenGroup(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenGroup(null);
        setDrawerOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  // Lock page scroll while the drawer is open.
  useEffect(() => {
    if (!drawerOpen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [drawerOpen]);

  const cancelClose = () => {
    if (closeTimer.current) window.clearTimeout(closeTimer.current);
  };
  const openOnHover = (id: string) => {
    cancelClose();
    setOpenGroup(id);
  };
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpenGroup(null), 150);
  };

  const groupIsActive = (g: NavGroup) => g.items.some((i) => i.href === activeHref);

  return (
    <header className="sticky top-0 z-50 border-b border-savora-beige-200 bg-savora-beige-100/95 backdrop-blur-sm">
      <nav className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8" aria-label="Main">
        <div ref={barRef} className="flex h-16 items-center justify-between">
          {/* Logo */}
          <Link href="/" className="flex items-center space-x-1">
            <span className="text-2xl font-serif font-bold tracking-tight text-savora-brown-800">SAVORA</span>
          </Link>

          {/* Desktop navigation */}
          <div className="hidden items-center gap-1 md:flex">
            {groups.map((group) => {
              const open = openGroup === group.id;
              const active = groupIsActive(group);
              return (
                <div
                  key={group.id}
                  className="relative"
                  onMouseEnter={() => openOnHover(group.id)}
                  onMouseLeave={closeSoon}
                >
                  <button
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onClick={() => setOpenGroup(open ? null : group.id)}
                    className={cn(
                      'flex items-center gap-1 rounded-lg px-3 py-2 text-sm font-medium transition-colors duration-200',
                      active || open
                        ? 'text-savora-green-600'
                        : 'text-savora-brown-600 hover:text-savora-green-600'
                    )}
                  >
                    {group.label}
                    <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden />
                  </button>

                  <AnimatePresence>
                    {open && (
                      <motion.div
                        role="menu"
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -6 }}
                        transition={{ duration: 0.15 }}
                        className="absolute left-0 top-full z-50 mt-1 w-64 rounded-2xl border border-savora-beige-200 bg-white p-2 shadow-soft-lg"
                      >
                        {group.items.map((item) => {
                          const Icon = item.icon;
                          const isActive = item.href === activeHref;
                          return (
                            <Link
                              key={item.href}
                              href={item.href}
                              role="menuitem"
                              className={cn(
                                'flex items-start gap-3 rounded-xl px-3 py-2.5 transition-colors',
                                isActive ? 'bg-savora-green-50' : 'hover:bg-savora-beige-50'
                              )}
                            >
                              <Icon
                                className={cn('mt-0.5 h-5 w-5 shrink-0', isActive ? 'text-savora-green-600' : 'text-savora-brown-400')}
                                aria-hidden
                              />
                              <span>
                                <span
                                  className={cn(
                                    'block text-sm font-medium',
                                    isActive ? 'text-savora-green-700' : 'text-savora-brown-700'
                                  )}
                                >
                                  {item.label}
                                </span>
                                {item.description && (
                                  <span className="block text-xs text-savora-brown-400">{item.description}</span>
                                )}
                              </span>
                            </Link>
                          );
                        })}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })}
          </div>

          {/* Right side icons */}
          <div className="flex items-center space-x-2 sm:space-x-3">
            {isAuthenticated && (
              <Link
                href="/favorites"
                className={cn(
                  'p-2 transition-colors hover:text-savora-green-600',
                  pathname === '/favorites' ? 'text-savora-green-600' : 'text-savora-brown-600'
                )}
                aria-label="Favorites"
              >
                <Heart className="h-5 w-5" />
              </Link>
            )}

            <Link
              href="/cart"
              className="relative p-2 text-savora-brown-600 transition-colors hover:text-savora-green-600"
              aria-label="Shopping Cart"
            >
              <ShoppingCart className="h-5 w-5" />
              {itemCount > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-savora-green-500 text-xs font-medium text-white">
                  {itemCount > 99 ? '99+' : itemCount}
                </span>
              )}
            </Link>

            <Link
              href={isAuthenticated ? '/account' : '/login'}
              className="flex items-center gap-2 p-2 text-savora-brown-600 transition-colors hover:text-savora-green-600"
              aria-label={isAuthenticated ? 'Account' : 'Sign in'}
            >
              <User className="h-5 w-5" />
              {!isAuthenticated && <span className="hidden text-sm font-medium lg:inline">Sign in</span>}
            </Link>

            <button
              type="button"
              onClick={() => setDrawerOpen((o) => !o)}
              className="p-2 text-savora-brown-600 transition-colors hover:text-savora-green-600 md:hidden"
              aria-label={drawerOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={drawerOpen}
            >
              {drawerOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
            </button>
          </div>
        </div>
      </nav>

      {/* Mobile drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 top-16 z-40 bg-black/30 md:hidden"
              onClick={() => setDrawerOpen(false)}
              aria-hidden
            />
            <motion.aside
              initial={{ x: '100%' }}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ type: 'tween', duration: 0.22 }}
              className="fixed bottom-0 right-0 top-16 z-50 w-[min(20rem,88vw)] overflow-y-auto border-l border-savora-beige-200 bg-savora-beige-50 p-4 shadow-soft-lg md:hidden"
              aria-label="Site menu"
            >
              <div className="space-y-5">
                {groups.map((group) => (
                  <div key={group.id}>
                    <p className="mb-1 px-3 text-xs font-semibold uppercase tracking-wider text-savora-brown-400">
                      {group.label}
                    </p>
                    <ul className="space-y-0.5">
                      {group.items.map((item) => {
                        const Icon = item.icon;
                        const isActive = item.href === activeHref;
                        return (
                          <li key={item.href}>
                            <Link
                              href={item.href}
                              className={cn(
                                'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
                                isActive
                                  ? 'bg-savora-green-50 text-savora-green-600'
                                  : 'text-savora-brown-600 hover:bg-savora-beige-100 hover:text-savora-green-600'
                              )}
                            >
                              <Icon className="h-5 w-5 shrink-0" aria-hidden />
                              {item.label}
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                ))}

                <div className="border-t border-savora-beige-200 pt-4">
                  <ul className="space-y-0.5">
                    {isAuthenticated && (
                      <li>
                        <Link
                          href="/favorites"
                          className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-savora-brown-600 hover:bg-savora-beige-100"
                        >
                          <Heart className="h-5 w-5" aria-hidden /> Favorites
                        </Link>
                      </li>
                    )}
                    <li>
                      <Link
                        href={isAuthenticated ? '/account' : '/login'}
                        className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-savora-brown-600 hover:bg-savora-beige-100"
                      >
                        <User className="h-5 w-5" aria-hidden />
                        {isAuthenticated ? `Account${user?.name ? ` (${user.name.split(' ')[0]})` : ''}` : 'Sign in'}
                      </Link>
                    </li>
                  </ul>
                </div>
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>
    </header>
  );
}
