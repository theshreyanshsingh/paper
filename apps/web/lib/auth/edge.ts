import NextAuth from 'next-auth';
import { getEdgeAuthConfig } from '@/auth.config';

/**
 * `auth` for Edge (middleware) only. Do not import in files that the Credentials provider should
 * load — that pulls in Node-only modules. Server components and API routes use `auth` from `@/auth`.
 */
export const { auth } = NextAuth(getEdgeAuthConfig());
