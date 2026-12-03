import path from 'node:path';

import type { NextConfig } from 'next';

/**
 * Same-origin pattern (spec section 13.2): the browser only talks to the web
 * origin. In production the reverse proxy routes /api/* to the API container.
 * In local development the Next.js server forwards /api/* to the API, so the
 * session cookie and CSRF rules behave exactly as in production.
 */
const apiInternalUrl = process.env.API_INTERNAL_URL ?? 'http://127.0.0.1:4000';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
];

const nextConfig: NextConfig = {
  output: 'standalone',
  // Monorepo root, so the standalone build traces workspace packages.
  outputFileTracingRoot: path.resolve(process.cwd(), '../..'),
  poweredByHeader: false,
  reactStrictMode: true,
  headers() {
    return Promise.resolve([{ source: '/:path*', headers: securityHeaders }]);
  },
  rewrites() {
    if (process.env.NODE_ENV === 'production') return Promise.resolve([]);
    return Promise.resolve([
      { source: '/api/:path*', destination: `${apiInternalUrl}/api/:path*` },
    ]);
  },
};

export default nextConfig;
