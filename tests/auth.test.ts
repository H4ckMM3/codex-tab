import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as vscode from 'vscode';

const mocks = vi.hoisted(() => ({ nonce: '', badState: false, tokenBody: '', open: vi.fn(), store: new Map<string,string>(), values: new Map<string,unknown>() }));
vi.mock('vscode', () => ({ window: { showQuickPick: async (items: unknown[]) => items[items.length - 1], showWarningMessage: vi.fn() }, env: { openExternal: mocks.open }, Uri: { parse: (value: string) => value } }));
vi.mock('jose', () => ({ createRemoteJWKSet: () => ({}), jwtVerify: async () => ({ payload: { sub: 'account-1', nonce: mocks.nonce, email: 'person@example.test' } }) }));
import { AuthService } from '../src/services/auth/auth.js';

function context(): vscode.ExtensionContext {
  return { secrets: { get: async (key: string) => mocks.store.get(key), store: async (key: string, value: string) => { mocks.store.set(key,value); }, delete: async (key: string) => { mocks.store.delete(key); } }, globalState: { get: (key: string) => mocks.values.get(key), update: async (key: string, value: unknown) => { mocks.values.set(key,value); } } } as unknown as vscode.ExtensionContext;
}
afterEach(() => { vi.unstubAllGlobals(); mocks.store.clear(); mocks.values.clear(); mocks.open.mockReset(); mocks.badState = false; });
describe('OAuth callback integration with mocked OpenAI', () => {
  it('uses PKCE, validates callback state, and stores the issued account in SecretStorage', async () => {
    const realFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).startsWith('http://127.0.0.1:')) return realFetch(input, init);
      mocks.tokenBody = String(init?.body);
      return Response.json({ access_token: 'access', refresh_token: 'refresh', id_token: 'id', expires_in: 3600, token_type: 'Bearer', scope: 'openid chatgpt.tokens.use.direct' });
    }));
    mocks.open.mockImplementation(async (uri: string) => {
      const url = new URL(uri); mocks.nonce = url.searchParams.get('nonce')!;
      expect(url.searchParams.get('code_challenge_method')).toBe('S256');
      expect(url.searchParams.get('client_id')).toBe('dynamic_agent_client');
      const callback = new URL(url.searchParams.get('redirect_uri')!); callback.searchParams.set('state', mocks.badState ? 'wrong' : url.searchParams.get('state')!); callback.searchParams.set('code', 'one-time-code'); callback.searchParams.set('client_id', 'oaiapp_test');
      await realFetch(callback); return true;
    });
    const auth = new AuthService(context()); await auth.signIn();
    expect(await auth.hasAccess()).toBe(true); expect(await auth.accessToken()).toBe('access');
    expect(new URLSearchParams(mocks.tokenBody).get('client_id')).toBe('oaiapp_test');
    expect(mocks.store.get('codexTab.auth.v1')).toContain('refresh');
  });
  it('rejects a callback with the wrong state before exchanging a code', async () => {
    const realFetch = globalThis.fetch; const fetchMock = vi.fn(async () => Response.json({})); vi.stubGlobal('fetch', fetchMock); mocks.badState = true;
    mocks.open.mockImplementation(async (uri: string) => { const url = new URL(uri); const callback = new URL(url.searchParams.get('redirect_uri')!); callback.searchParams.set('state','wrong'); callback.searchParams.set('code','code'); callback.searchParams.set('client_id','oaiapp_test'); await realFetch(callback); return true; });
    await expect(new AuthService(context()).signIn()).rejects.toThrow('state validation failed'); expect(fetchMock).not.toHaveBeenCalled(); expect(mocks.store.size).toBe(0);
  });
});
