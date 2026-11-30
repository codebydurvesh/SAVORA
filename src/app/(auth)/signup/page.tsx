'use client';

import { motion } from 'framer-motion';
import { Eye, EyeOff, Lock, Mail, User } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import Honeypot from '@/features/security/components/Honeypot';
import PasswordStrength from '@/features/security/components/PasswordStrength';
import ShieldNotice, { toAuthError, type AuthErrorInfo } from '@/features/security/components/ShieldNotice';
import { evaluatePassword } from '@/lib/security/password-policy';

/** Signup page: clean, minimal registration form. */
export default function SignupPage() {
  const [formData, setFormData] = useState({ name: '', email: '', password: '', confirmPassword: '' });
  const [website, setWebsite] = useState(''); // honeypot: real users never touch it
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<AuthErrorInfo | null>(null);

  const { register } = useAuth();
  const searchParams = useSearchParams();
  const loginHref = searchParams.get('next') ? `/login?next=${encodeURIComponent(searchParams.get('next')!)}` : '/login';

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);

    if (formData.password !== formData.confirmPassword) {
      setError({ message: 'Passwords do not match' });
      return;
    }
    const policy = evaluatePassword(formData.password, { name: formData.name, email: formData.email });
    if (!policy.ok) {
      setError({ message: policy.issues[0] ?? 'Choose a stronger password' });
      return;
    }

    setIsLoading(true);
    try {
      // confirmPassword is never sent: the server schema is strict
      await register(formData.name, formData.email, formData.password, website ? { website } : undefined);
      // The (auth) layout notices the new session and redirects.
    } catch (err) {
      setError(toAuthError(err, 'Registration failed. Please try again.'));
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
          <h1 className="text-2xl font-serif font-semibold text-savora-brown-800">Create account</h1>
          <p className="mt-2 text-savora-brown-500">Join SAVORA to start your culinary journey</p>
        </div>

        <ShieldNotice error={error} />

        <form onSubmit={handleSubmit} className="relative space-y-5" data-testid="signup-form">
          <Honeypot value={website} onChange={setWebsite} />
          <div>
            <label htmlFor="name" className="label">
              Full name
            </label>
            <div className="relative">
              <User className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" />
              <input
                type="text"
                id="name"
                data-testid="signup-name"
                name="name"
                value={formData.name}
                onChange={handleChange}
                className="input pl-12"
                placeholder="John Doe"
                required
                minLength={2}
                maxLength={50}
                autoComplete="name"
              />
            </div>
          </div>

          <div>
            <label htmlFor="email" className="label">
              Email address
            </label>
            <div className="relative">
              <Mail className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" />
              <input
                type="email"
                id="email"
                data-testid="signup-email"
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
                data-testid="signup-password"
                maxLength={72}
                name="password"
                value={formData.password}
                onChange={handleChange}
                className="input pl-12 pr-12"
                placeholder="••••••••"
                required
                autoComplete="new-password"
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
            <PasswordStrength password={formData.password} name={formData.name} email={formData.email} />
          </div>

          <div>
            <label htmlFor="confirmPassword" className="label">
              Confirm password
            </label>
            <div className="relative">
              <Lock className="absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-savora-brown-400" />
              <input
                type={showPassword ? 'text' : 'password'}
                id="confirmPassword"
                data-testid="signup-confirm-password"
                name="confirmPassword"
                value={formData.confirmPassword}
                onChange={handleChange}
                className="input pl-12"
                placeholder="••••••••"
                required
                autoComplete="new-password"
              />
            </div>
          </div>

          <button type="submit" data-testid="signup-submit" disabled={isLoading} className="btn-primary w-full disabled:cursor-not-allowed disabled:opacity-50">
            {isLoading ? 'Creating account...' : 'Create account'}
          </button>
        </form>

        <div className="mt-8 text-center">
          <p className="text-savora-brown-500">
            Already have an account?{' '}
            <Link href={loginHref} className="link">
              Sign in
            </Link>
          </p>
        </div>
      </div>
    </motion.div>
  );
}
