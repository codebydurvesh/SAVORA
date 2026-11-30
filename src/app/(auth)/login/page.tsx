'use client';

import { motion } from 'framer-motion';
import { Eye, EyeOff, Lock, Mail } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import Honeypot from '@/features/security/components/Honeypot';
import ShieldNotice, { toAuthError, type AuthErrorInfo } from '@/features/security/components/ShieldNotice';

/** Login page: clean, minimal login form. After signing in the (auth) layout redirects to `?next=` (or home). */
export default function LoginPage() {
  const [formData, setFormData] = useState({ email: '', password: '' });
  const [website, setWebsite] = useState(''); // honeypot: real users never touch it
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<AuthErrorInfo | null>(null);

  const { login } = useAuth();
  const searchParams = useSearchParams();
  const signupHref = searchParams.get('next') ? `/signup?next=${encodeURIComponent(searchParams.get('next')!)}` : '/signup';

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);
    try {
      await login(formData.email, formData.password, website ? { website } : undefined);
      // The (auth) layout notices the new session and redirects.
    } catch (err) {
      setError(toAuthError(err, 'Login failed. Please try again.'));
      setIsLoading(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5 }}
      className="w-full max-w-md"
    >
      <div className="card">
        <div className="mb-8 text-center">
          <Link href="/" className="mb-6 inline-block">
            <span className="text-3xl font-serif font-bold text-savora-brown-800">SAVORA</span>
          </Link>
          <h1 className="text-2xl font-serif font-semibold text-savora-brown-800">Welcome back</h1>
          <p className="mt-2 text-savora-brown-500">Sign in to your account to continue</p>
        </div>

        <ShieldNotice error={error} />

        <form onSubmit={handleSubmit} className="relative space-y-5" data-testid="login-form">
          <Honeypot value={website} onChange={setWebsite} />
          <div>
            <label htmlFor="email" className="label">
              Email address
            </label>
            <div className="relative">
              <Mail className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" />
              <input
                type="email"
                id="email"
                data-testid="login-email"
                name="email"
                value={formData.email}
                onChange={handleChange}
                className="input pl-12"
                placeholder="you@example.com"
                required
                autoComplete="email"
              />
            </div>
          </div>

          <div>
            <label htmlFor="password" className="label">
              Password
            </label>
            <div className="relative">
              <Lock className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" />
              <input
                type={showPassword ? 'text' : 'password'}
                id="password"
                data-testid="login-password"
                maxLength={128}
                name="password"
                value={formData.password}
                onChange={handleChange}
                className="input pl-12 pr-12"
                placeholder="••••••••"
                required
                autoComplete="current-password"
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-4 top-1/2 -translate-y-1/2 text-savora-brown-400 hover:text-savora-brown-600"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
              </button>
            </div>
          </div>

          <button type="submit" data-testid="login-submit" disabled={isLoading} className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50">
            {isLoading ? 'Signing in...' : 'Sign in'}
          </button>
        </form>

        <div className="mt-8 text-center">
          <p className="text-savora-brown-500">
            Don&apos;t have an account?{' '}
            <Link href={signupHref} className="link">
              Sign up
            </Link>
          </p>
        </div>
      </div>
    </motion.div>
  );
}
