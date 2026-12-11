import { describe, expect, it } from 'vitest';

import { ConfigError, loadConfig, parseTrustProxy } from './env.js';

const base = {
  DATABASE_URL: 'postgresql://lcs_app:secret@localhost:5432/lcs',
  WEB_ORIGINS: 'http://localhost:3000',
  SESSION_SECRET: 's'.repeat(32),
  CSRF_SECRET: 'c'.repeat(32),
};

function issuesOf(env: Record<string, string>): readonly string[] {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error.issues;
    throw error;
  }
  return [];
}

describe('loadConfig', () => {
  it('applies the specification defaults', () => {
    const config = loadConfig(base);
    expect(config.session.idleTimeoutMs).toBe(8 * 60 * 60 * 1000);
    expect(config.session.absoluteTimeoutMs).toBe(24 * 60 * 60 * 1000);
    expect(config.session.cookieSecure).toBe(true);
    expect(config.session.cookieName).toBe('__Host-lcs_session');
    expect(config.storage.maxUploadBytes).toBe(10 * 1024 * 1024);
    expect(config.modules.enabled).toEqual(['identity']);
    expect(config.http.webOrigins).toEqual(['http://localhost:3000']);
    expect(config.database.poolMax).toBe(10);
    expect(config.database.poolTimeoutMs).toBe(10_000);
  });

  it('always enables the identity module and de-duplicates modules', () => {
    const config = loadConfig({ ...base, ENABLED_MODULES: 'master-data, identity,master-data' });
    expect(config.modules.enabled).toEqual(['identity', 'master-data']);
  });

  it('uses the non-prefixed cookie name when cookies are not Secure (local HTTP only)', () => {
    expect(loadConfig({ ...base, COOKIE_SECURE: 'false' }).session.cookieName).toBe('lcs_session');
  });

  it('fails fast on missing secrets without echoing values', () => {
    const issues = issuesOf({ ...base, SESSION_SECRET: 'too-short-secret' });
    expect(issues.join(' ')).toContain('SESSION_SECRET');
    expect(issues.join(' ')).not.toContain('too-short-secret');
  });

  it('rejects insecure cookies and docs in production', () => {
    const issues = issuesOf({
      ...base,
      NODE_ENV: 'production',
      APP_ENV: 'production',
      COOKIE_SECURE: 'false',
      API_DOCS_ENABLED: 'true',
    }).join(' ');
    expect(issues).toContain('COOKIE_SECURE');
    expect(issues).toContain('API_DOCS_ENABLED');
  });

  it('rejects identical session and CSRF secrets', () => {
    expect(issuesOf({ ...base, CSRF_SECRET: base.SESSION_SECRET }).join(' ')).toContain(
      'CSRF_SECRET',
    );
  });

  it('rejects an idle timeout longer than the absolute timeout', () => {
    const issues = issuesOf({
      ...base,
      SESSION_IDLE_TIMEOUT_MINUTES: '600',
      SESSION_ABSOLUTE_TIMEOUT_MINUTES: '60',
    });
    expect(issues.join(' ')).toContain('SESSION_IDLE_TIMEOUT_MINUTES');
  });

  it('rejects unknown modules and malformed origins', () => {
    const issues = issuesOf({
      ...base,
      ENABLED_MODULES: 'orders,payroll',
      WEB_ORIGINS: 'https://lcs.example.com/app',
    }).join(' ');
    expect(issues).toContain('payroll');
    expect(issues).toContain('WEB_ORIGINS');
  });

  it('configures S3-compatible storage such as Neon Object Storage', () => {
    const s3 = {
      ...base,
      STORAGE_PROVIDER: 's3',
      S3_BUCKET: 'file-storage',
      S3_REGION: 'eu-central-1',
      S3_ENDPOINT: 'https://br-example-123.storage.c-2.eu-central-1.aws.neon.tech',
      S3_FORCE_PATH_STYLE: 'true',
      S3_ACCESS_KEY_ID: 'token-id',
      S3_SECRET_ACCESS_KEY: 'secret',
    };
    expect(loadConfig(s3).storage).toMatchObject({
      provider: 's3',
      forcePathStyle: true,
      serverSideEncryption: true,
    });
    expect(loadConfig({ ...s3, S3_SERVER_SIDE_ENCRYPTION: 'false' }).storage).toMatchObject({
      serverSideEncryption: false,
    });
  });

  it('requires bucket and region for S3 storage', () => {
    expect(issuesOf({ ...base, STORAGE_PROVIDER: 's3' }).join(' ')).toContain('S3_BUCKET');
  });

  it('refuses TRUST_PROXY=true', () => {
    expect(issuesOf({ ...base, TRUST_PROXY: 'true' }).join(' ')).toContain('TRUST_PROXY');
  });

  it('returns a frozen object', () => {
    const config = loadConfig(base);
    expect(Object.isFrozen(config.session)).toBe(true);
  });
});

describe('parseTrustProxy', () => {
  it('parses hop counts, false and subnet lists', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('false')).toBe(false);
    expect(parseTrustProxy('loopback, 10.0.0.0/8')).toBe('loopback, 10.0.0.0/8');
  });
});
