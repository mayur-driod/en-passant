import type { NextAuthConfig } from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import GitHub from 'next-auth/providers/github';
import Google from 'next-auth/providers/google';
import Nodemailer from 'next-auth/providers/nodemailer';
import {
  isDevMailboxEnabled,
  isSmtpConfigured,
  sendAuthEmail,
} from './mail';
import type { Adapter } from 'next-auth/adapters';
import type { PublicUser } from './store';

interface AuthStoreInterface {
  adapter: Adapter;
  verifyCredentials(raw: unknown): PublicUser | null | Promise<PublicUser | null>;
  getPublicUserById(id: string): PublicUser | null | Promise<PublicUser | null>;
}

type AuthEnv = Record<string, string | undefined>;

export interface AuthProviderFlags {
  credentials: boolean;
  google: boolean;
  github: boolean;
  magicLink: boolean;
}

function envValue(env: AuthEnv, key: string): string | undefined {
  const value = env[key];
  return value && value.trim().length > 0 ? value.trim() : undefined;
}

export function getAuthProviderFlags(env: AuthEnv = process.env): AuthProviderFlags {
  const googleId = envValue(env, 'AUTH_GOOGLE_ID') ?? envValue(env, 'GOOGLE_CLIENT_ID');
  const googleSecret = envValue(env, 'AUTH_GOOGLE_SECRET') ?? envValue(env, 'GOOGLE_CLIENT_SECRET');
  const githubId = envValue(env, 'AUTH_GITHUB_ID') ?? envValue(env, 'GITHUB_CLIENT_ID');
  const githubSecret = envValue(env, 'AUTH_GITHUB_SECRET') ?? envValue(env, 'GITHUB_CLIENT_SECRET');
  return {
    credentials: true,
    google: Boolean(googleId && googleSecret),
    github: Boolean(githubId && githubSecret),
    magicLink: isSmtpConfigured(env) || isDevMailboxEnabled(env),
  };
}

export interface BuildAuthConfigOptions {
  env?: AuthEnv;
  store: AuthStoreInterface;
  secret: string;
}

export function buildAuthConfig(options: BuildAuthConfigOptions): NextAuthConfig {
  const env = options.env ?? process.env;
  const flags = getAuthProviderFlags(env);
  const providers: NextAuthConfig['providers'] = [];

  const googleId = envValue(env, 'AUTH_GOOGLE_ID') ?? envValue(env, 'GOOGLE_CLIENT_ID');
  const googleSecret = envValue(env, 'AUTH_GOOGLE_SECRET') ?? envValue(env, 'GOOGLE_CLIENT_SECRET');
  if (flags.google && googleId && googleSecret) {
    providers.push(
      Google({
        clientId: googleId,
        clientSecret: googleSecret,
      }),
    );
  }

  const githubId = envValue(env, 'AUTH_GITHUB_ID') ?? envValue(env, 'GITHUB_CLIENT_ID');
  const githubSecret = envValue(env, 'AUTH_GITHUB_SECRET') ?? envValue(env, 'GITHUB_CLIENT_SECRET');
  if (flags.github && githubId && githubSecret) {
    providers.push(
      GitHub({
        clientId: githubId,
        clientSecret: githubSecret,
      }),
    );
  }

  if (flags.magicLink) {
    const server = isSmtpConfigured(env)
      ? envValue(env, 'EMAIL_SERVER') ?? {
          host: envValue(env, 'EMAIL_SERVER_HOST') ?? 'localhost',
          port: Number(envValue(env, 'EMAIL_SERVER_PORT') ?? '587'),
          secure: envValue(env, 'EMAIL_SERVER_SECURE') === 'true',
          ...(envValue(env, 'EMAIL_SERVER_USER')
            ? {
                auth: {
                  user: envValue(env, 'EMAIL_SERVER_USER') ?? '',
                  pass: envValue(env, 'EMAIL_SERVER_PASSWORD') ?? '',
                },
              }
            : {}),
        }
      : { host: 'localhost', port: 25 };
    providers.push(
      Nodemailer({
        server,
        from: envValue(env, 'EMAIL_FROM') ?? 'En Passant <no-reply@localhost>',
        maxAge: 15 * 60,
        sendVerificationRequest: async ({ identifier, url, expires }) => {
          await sendAuthEmail({ email: identifier, url, expires }, { env });
        },
      }),
    );
  }

  providers.push(
    Credentials({
      id: 'credentials',
      name: 'Email or username',
      credentials: {
        identifier: { label: 'Email or username', type: 'text' },
        password: { label: 'Password', type: 'password' },
      },
      authorize: async (credentials) => {
        const identifier = typeof credentials.identifier === 'string' ? credentials.identifier : '';
        const password = typeof credentials.password === 'string' ? credentials.password : '';
        const user = await options.store.verifyCredentials({ identifier, password });
        if (!user) return null;
        return {
          id: user.id,
          name: user.name,
          email: user.email,
          image: user.image,
          username: user.username,
        };
      },
    }),
  );

  return {
    adapter: options.store.adapter,
    providers,
    secret: options.secret,
    trustHost: true,
    session: {
      strategy: 'jwt',
      maxAge: 30 * 24 * 60 * 60,
    },
    pages: {
      signIn: '/login',
      verifyRequest: '/login',
      error: '/login',
    },
    callbacks: {
      async jwt({ token, user }) {
        if (user?.id) {
          const stored = await options.store.getPublicUserById(user.id);
          token.id = user.id;
          token.username = stored?.username ?? null;
          if (stored) {
            token.name = stored.name ?? token.name;
            token.email = stored.email;
            token.picture = stored.image;
          }
        }
        return token;
      },
      async session({ session, token }) {
        if (session.user) {
          session.user.id = typeof token.id === 'string' ? token.id : String(token.sub ?? '');
          session.user.username =
            typeof token.username === 'string' && token.username.length > 0 ? token.username : null;
        }
        return session;
      },
    },
  };
}
