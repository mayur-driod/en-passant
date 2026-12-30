import { describe, expect, it } from 'vitest';
import { resolveDatabaseUrl } from './pool';

describe('resolveDatabaseUrl', () => {
  it('prefers the En Passant pooled URL for serverless connections', () => {
    expect(
      resolveDatabaseUrl({
        ENPASSANT_DATABASE_URL_POOLED: '  postgresql://pooled.example/db  ',
        ENPASSANT_POSTGRES_URL: 'postgresql://postgres.example/db',
        ENPASSANT_PRISMA_DATABASE_URL: 'postgresql://prisma.example/db',
        DATABASE_URL: 'postgresql://generic.example/db',
        POSTGRES_URL: 'postgresql://vercel.example/db',
      }),
    ).toBe('postgresql://pooled.example/db');
  });

  it('falls back through supported Vercel and generic aliases', () => {
    expect(resolveDatabaseUrl({ ENPASSANT_POSTGRES_URL: 'postgres://app.example/db' })).toBe(
      'postgres://app.example/db',
    );
    expect(resolveDatabaseUrl({ ENPASSANT_PRISMA_DATABASE_URL: 'postgresql://prisma.example/db' })).toBe(
      'postgresql://prisma.example/db',
    );
    expect(resolveDatabaseUrl({ DATABASE_URL: 'postgresql://generic.example/db' })).toBe(
      'postgresql://generic.example/db',
    );
    expect(resolveDatabaseUrl({ POSTGRES_URL: 'postgresql://vercel.example/db' })).toBe(
      'postgresql://vercel.example/db',
    );
  });

  it('skips blank or invalid values and returns null when no PostgreSQL URL exists', () => {
    expect(
      resolveDatabaseUrl({
        ENPASSANT_DATABASE_URL_POOLED: ' ',
        DATABASE_URL: 'https://not-postgres.example/db',
        ENPASSANT_POSTGRES_URL: 'postgresql://valid.example/db',
      }),
    ).toBe('postgresql://valid.example/db');
    expect(resolveDatabaseUrl({ DATABASE_URL: 'mysql://db.example/app' })).toBeNull();
    expect(resolveDatabaseUrl({})).toBeNull();
  });
});
