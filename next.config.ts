import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Keep heavy server-only packages out of the bundle (serverless friendly).
  serverExternalPackages: ['mongoose', 'cloudinary', 'bcryptjs'],
  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      { protocol: 'https', hostname: 'images.unsplash.com' },
      // Hosts used by the seed data (ingredients + recipes)
      { protocol: 'https', hostname: 'images.pexels.com' },
      { protocol: 'https', hostname: 'media.istockphoto.com' },
    ],
  },
};

export default nextConfig;
