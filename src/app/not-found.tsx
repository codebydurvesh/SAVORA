import Link from 'next/link';
import Footer from '@/components/layout/Footer';
import Navbar from '@/components/layout/Navbar';

export const metadata = { title: 'Page not found' };

/** 404 page. */
export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-savora-cream">
      <Navbar />
      <main className="flex-1">
        <div className="flex min-h-[60vh] items-center justify-center px-4">
          <div className="text-center">
            <h1 className="mb-4 text-4xl font-serif font-bold text-savora-brown-800">404</h1>
            <p className="mb-6 text-savora-brown-500">Page not found</p>
            <Link href="/" className="btn-primary inline-block">
              Back to home
            </Link>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  );
}
