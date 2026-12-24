import { beforeEach, describe, expect, test } from 'bun:test';

import { logSignature } from './crypto';
import type { Env } from './env';
import { readAllowed } from './auth';

const AUD = 'aud-123';
let env: Env;
let signJwt: (claims: Record<string, unknown>) => Promise<string>;

const b64url = (bytes: Uint8Array | string) =>
  btoa(typeof bytes === 'string' ? bytes : String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

beforeEach(async () => {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true, ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k1' };
  const kv = new Map<string, string>([['access:keys', JSON.stringify([jwk])]]);
  env = {
    RELAY_SECRET: 'secret', ACCESS_AUD: AUD, ACCESS_TEAM_DOMAIN: 'team.example',
    KV: { get: async (k: string) => kv.get(k) ?? null, put: async (k: string, v: string) => { kv.set(k, v); } },
  } as unknown as Env;
  signJwt = async (claims) => {
    const head = b64url(JSON.stringify({ alg: 'RS256', kid: 'k1' }));
    const body = b64url(JSON.stringify(claims));
    const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(head + '.' + body));
    return head + '.' + body + '.' + b64url(new Uint8Array(sig));
  };
});

const request = (url: string, jwt?: string) => new Request(url, jwt ? { headers: { 'cf-access-jwt-assertion': jwt } } : {});

describe('readAllowed', () => {
  test('a valid, unexpired signature is enough', async () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const url = new URL(`https://ci.test/r/abc?exp=${exp}&sig=${await logSignature('run/abc', exp, 'secret')}`);
    expect(await readAllowed(request(url.href), url, env, 'run/abc')).toBe(true);
  });

  test('an expired signature without an Access session is refused', async () => {
    const exp = Math.floor(Date.now() / 1000) - 60;
    const url = new URL(`https://ci.test/r/abc?exp=${exp}&sig=${await logSignature('run/abc', exp, 'secret')}`);
    expect(await readAllowed(request(url.href), url, env, 'run/abc')).toBe(false);
  });

  test('a signature for another sha is refused', async () => {
    const exp = Math.floor(Date.now() / 1000) + 60;
    const url = new URL(`https://ci.test/r/abc?exp=${exp}&sig=${await logSignature('run/zzz', exp, 'secret')}`);
    expect(await readAllowed(request(url.href), url, env, 'run/abc')).toBe(false);
  });

  test('an Access session for this app opens an expired link', async () => {
    const exp = Math.floor(Date.now() / 1000) - 60;
    const url = new URL(`https://ci.test/r/abc?exp=${exp}&sig=bad`);
    const jwt = await signJwt({ aud: [AUD], exp: Math.floor(Date.now() / 1000) + 600 });
    expect(await readAllowed(request(url.href, jwt), url, env, 'run/abc')).toBe(true);
  });

  test('an Access session for another app is refused', async () => {
    const url = new URL('https://ci.test/r/abc');
    const jwt = await signJwt({ aud: ['other'], exp: Math.floor(Date.now() / 1000) + 600 });
    expect(await readAllowed(request(url.href, jwt), url, env, 'run/abc')).toBe(false);
  });

  test('a forged Access token is refused', async () => {
    const url = new URL('https://ci.test/r/abc');
    const jwt = await signJwt({ aud: [AUD], exp: Math.floor(Date.now() / 1000) + 600 });
    const [h, , s] = jwt.split('.');
    const forged = h + '.' + b64url(JSON.stringify({ aud: [AUD], exp: 9e9, email: 'x' })) + '.' + s;
    expect(await readAllowed(request(url.href, forged), url, env, 'run/abc')).toBe(false);
  });
});
