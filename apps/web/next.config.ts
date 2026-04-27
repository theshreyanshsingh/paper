import type { NextConfig } from 'next';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '../..');

const nextConfig: NextConfig = {
  reactStrictMode: true,
  output: 'standalone',
  outputFileTracingRoot: root,
  // NextAuth’s client still reads NEXTAUTH_URL for __NEXTAUTH; keep it aligned with AUTH_URL (Auth.js).
  env: {
    NEXTAUTH_URL: process.env.AUTH_URL ?? process.env.NEXTAUTH_URL ?? 'http://localhost:3000',
  },
};

export default nextConfig;
