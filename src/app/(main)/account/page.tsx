'use client';

import { motion } from 'framer-motion';
import { Calendar, Heart, LogOut, Mail, ShieldCheck, User } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Spinner } from '@/components/ui';
import AccountProfileSummary from '@/features/dietary/components/AccountProfileSummary';
import { useRequireAuth } from '@/hooks/useRequireAuth';

/** Account page: user profile and account settings. */
export default function AccountPage() {
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  // While signing out the user becomes null on purpose - do not bounce to /login in that case.
  const { user, ready, logout } = useRequireAuth({ enabled: !isLoggingOut });
  const router = useRouter();

  if (!ready || !user) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Spinner size="lg" />
      </div>
    );
  }

  const handleLogout = async () => {
    setIsLoggingOut(true);
    await logout();
    router.push('/');
  };

  const stats = [
    {
      icon: Heart,
      label: 'Favorites',
      value: user.favorites?.length || 0,
      color: 'text-red-500',
      bgColor: 'bg-red-50',
    },
    {
      icon: Calendar,
      label: 'Meal Plans',
      value: 1,
      color: 'text-savora-brown-600',
      bgColor: 'bg-savora-brown-50',
    },
  ];

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8">
        <h1 className="mb-2 text-3xl font-serif font-bold text-savora-brown-800 sm:text-4xl">My Account</h1>
        <p className="text-savora-brown-500">Manage your profile and preferences</p>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        {/* Profile card */}
        <div className="md:col-span-2">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="card">
            <h2 className="mb-6 text-xl font-serif font-semibold text-savora-brown-800">Profile Information</h2>

            <div className="flex items-start gap-6">
              <div className="flex h-20 w-20 flex-shrink-0 items-center justify-center rounded-full bg-savora-green-100">
                <span className="text-3xl font-serif font-bold text-savora-green-600">
                  {user.name?.charAt(0)?.toUpperCase() || 'U'}
                </span>
              </div>

              <div className="flex-1 space-y-4">
                <div>
                  <span className="text-sm text-savora-brown-500">Full Name</span>
                  <div className="mt-1 flex items-center gap-2">
                    <User className="h-4 w-4 text-savora-brown-400" />
                    <span className="font-medium text-savora-brown-800">{user.name || 'Not set'}</span>
                  </div>
                </div>

                <div>
                  <span className="text-sm text-savora-brown-500">Email Address</span>
                  <div className="mt-1 flex items-center gap-2">
                    <Mail className="h-4 w-4 text-savora-brown-400" />
                    <span className="break-all font-medium text-savora-brown-800">{user.email || 'Not set'}</span>
                  </div>
                </div>

                <div>
                  <span className="text-sm text-savora-brown-500">Member Since</span>
                  <p className="mt-1 font-medium text-savora-brown-800">
                    {user.createdAt
                      ? new Date(user.createdAt).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
                      : 'January 2026'}
                  </p>
                </div>

                {user.role === 'admin' && (
                  <div className="inline-flex items-center gap-2 rounded-full bg-savora-green-50 px-3 py-1 text-sm font-medium text-savora-green-700">
                    <ShieldCheck className="h-4 w-4" aria-hidden /> Administrator
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        </div>

        {/* Stats */}
        <div className="space-y-4">
          {stats.map((stat, index) => (
            <motion.div
              key={stat.label}
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: index * 0.1 }}
              className="card flex items-center gap-4"
            >
              <div className={`flex h-12 w-12 items-center justify-center rounded-xl ${stat.bgColor}`}>
                <stat.icon className={`h-6 w-6 ${stat.color}`} />
              </div>
              <div>
                <p className="text-2xl font-bold text-savora-brown-800">{stat.value}</p>
                <p className="text-sm text-savora-brown-500">{stat.label}</p>
              </div>
            </motion.div>
          ))}
        </div>
      </div>

      {/* Dietary profile summary (feature slot) */}
      <div className="mt-8 empty:hidden">
        <AccountProfileSummary />
      </div>

      {/* Actions */}
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.2 }} className="mt-8">
        <div className="card">
          <h2 className="mb-6 text-xl font-serif font-semibold text-savora-brown-800">Account Actions</h2>

          <div className="space-y-4">
            <button
              type="button"
              onClick={handleLogout}
              disabled={isLoggingOut}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-red-50 px-6 py-3 font-medium text-red-600 transition-colors hover:bg-red-100 disabled:opacity-50 sm:w-auto"
            >
              <LogOut className="h-5 w-5" />
              {isLoggingOut ? 'Signing out...' : 'Sign Out'}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
