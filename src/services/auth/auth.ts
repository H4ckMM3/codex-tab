import * as vscode from 'vscode';
import * as http from 'node:http';
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
const KEY = 'codexTab.auth.v1';
const HOST = 'codexTab.hostId';
const jwks = createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks.json`));
interface Account { clientId: string; sub: string; email?: string; accessToken?: string; refreshToken?: string; idToken?: string; expiresAt?: number; scopes: string[]; }
interface State { accounts: Account[]; active?: string; pendingClientId?: string; }
interface TokenResponse { access_token?: unknown; refresh_token?: unknown; id_token?: unknown; expires_in?: unknown; scope?: unknown; token_type?: unknown; }
const random = () => randomBytes(32).toString('base64url');
const hasScope = (scopes: string[]) => scopes.includes('chatgpt.tokens.use.direct');

export class AuthService {
  private refreshing?: Promise<string>;
  private signingIn = false;
  constructor(private readonly context: vscode.ExtensionContext) {}
  private async load(): Promise<State> {
    const raw = await this.context.secrets.get(KEY);
    if (!raw) return { accounts: [] };
    try { const data = JSON.parse(raw) as State; if (!Array.isArray(data.accounts)) throw Error(); return data; }
    catch { throw new Error('Stored account data is invalid; sign out or clear extension secrets.'); }
  }
  private save(state: State) { return this.context.secrets.store(KEY, JSON.stringify(state)); }
  async active(): Promise<Account | undefined> { const state = await this.load(); return state.accounts.find(a => a.clientId === state.active); }
  async hasAccess(): Promise<boolean> { const a = await this.active(); return !!a?.accessToken && !!a.refreshToken && hasScope(a.scopes); }
  async signIn(): Promise<void> {
    if (this.signingIn) throw new Error('Sign-in is already in progress.');
    this.signingIn = true;
    try {
      const state = await this.load();
      const choices = state.accounts.map(a => ({ label: a.email ?? a.sub, description: a.clientId, account: a }));
      const choice = await vscode.window.showQuickPick([...choices, { label: '$(add) Add ChatGPT account', description: '', account: undefined }], { placeHolder: 'Choose a saved registration or add an account' });
      if (!choice) return;
      const previous = choice.account;
      const host = this.context.globalState.get<string>(HOST) ?? `urn:uuid:${randomUUID()}`;
      await this.context.globalState.update(HOST, host);
      const stateValue = random(), nonce = random(), verifier = random();
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      const redirect = await this.listenForCallback(async (url, redirectUri) => {
        const returnedState = url.searchParams.get('state') ?? '';
        const a = Buffer.from(returnedState), b = Buffer.from(stateValue);
        if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Error('OAuth state validation failed.');
        if (url.searchParams.has('error')) throw new Error('ChatGPT authorization was denied or failed.');
        const code = url.searchParams.get('code');
        const received = url.searchParams.get('client_id');
        const expectedClient = previous?.clientId ?? state.pendingClientId;
        if (expectedClient && received && received !== expectedClient) throw new Error('OAuth client ID did not match the selected registration.');
        const clientId = expectedClient ?? received ?? undefined;
        if (!code || !clientId || clientId === 'dynamic_agent_client') throw new Error('OAuth callback is missing a code or issued client ID.');
        // Retain registration even if exchange fails, to avoid registering a second client.
        if (!previous) { state.pendingClientId = clientId; await this.save(state); }
        const data = await this.tokenRequest(new URLSearchParams({ grant_type: 'authorization_code', client_id: clientId, code, code_verifier: verifier, redirect_uri: redirectUri, resource: RESOURCE }));
        if (typeof data.id_token !== 'string') throw new Error('Missing ID token.');
        const verified = await jwtVerify(data.id_token, jwks, { issuer: ISSUER, audience: clientId, requiredClaims: ['exp', 'sub', 'iat'] });
        if (verified.payload.nonce !== nonce || typeof verified.payload.sub !== 'string') throw new Error('ID token validation failed.');
        if (previous && previous.sub !== verified.payload.sub) throw new Error('The selected account identity did not match.');
        const scopes = typeof data.scope === 'string' ? data.scope.split(/\s+/).filter(Boolean) : [];
        if (!hasScope(scopes)) throw new Error('ChatGPT plan usage permission was not granted.');
        if (typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string' || typeof data.expires_in !== 'number' || data.token_type !== 'Bearer') throw new Error('Incomplete token response.');
        const account: Account = { clientId, sub: verified.payload.sub, email: typeof verified.payload.email === 'string' ? verified.payload.email : undefined, accessToken: data.access_token, refreshToken: data.refresh_token, idToken: data.id_token, scopes, expiresAt: Date.now() + data.expires_in * 1000 };
        state.accounts = state.accounts.filter(x => x.clientId !== clientId); state.accounts.push(account); state.active = clientId; delete state.pendingClientId;
        await this.save(state);
      }, async redirectUri => {
        const clientId = previous?.clientId ?? state.pendingClientId ?? 'dynamic_agent_client';
        const params = new URLSearchParams({ client_id: clientId, ext_agent_host_id: host, response_type: 'code', redirect_uri: redirectUri, scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', resource: RESOURCE, state: stateValue, nonce, code_challenge_method: 'S256', code_challenge: challenge });
        if (clientId === 'dynamic_agent_client') params.set('agent_name_hint', 'Codex Tab');
        if (previous?.idToken) params.set('id_token_hint', previous.idToken);
        if (previous?.email) params.set('login_hint', previous.email);
        if (!await vscode.env.openExternal(vscode.Uri.parse(`${ISSUER}/api/accounts/authorize?${params}`))) throw new Error('Could not open browser.');
      });
      await redirect;
    } finally { this.signingIn = false; }
  }
  private async listenForCallback(handle: (url: URL, redirect: string) => Promise<void>, open: (redirect: string) => Promise<void>): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (error?: unknown) => { if (settled) return; settled = true; clearTimeout(timer); server.close(); if (error) reject(error); else resolve(); };
      const server = http.createServer((req, res) => {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1');
        if (req.method !== 'GET' || url.pathname !== '/auth/callback') { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        res.end('Return to VS Code to see the sign-in result.');
        server.close();
        void handle(url, redirectUri).then(() => finish(), finish);
      });
      let redirectUri = '';
      const timer = setTimeout(() => finish(new Error('Sign-in timed out.')), 180000);
      server.on('error', finish);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') return finish(new Error('Could not start callback listener.'));
        redirectUri = `http://127.0.0.1:${address.port}/auth/callback`;
        void open(redirectUri).catch(finish);
      });
    });
  }
  private async tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
    const response = await fetch(`${ISSUER}/api/accounts/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body, signal: AbortSignal.timeout(20000), redirect: 'error' });
    if (!response.ok) throw new Error(`OAuth token request failed (HTTP ${response.status}).`);
    return await response.json() as TokenResponse;
  }
  async accessToken(force = false): Promise<string> {
    if (this.refreshing) return this.refreshing;
    this.refreshing = this.getToken(force).finally(() => { this.refreshing = undefined; });
    return this.refreshing;
  }
  private async getToken(force: boolean): Promise<string> {
    const state = await this.load(); const account = state.accounts.find(a => a.clientId === state.active);
    if (!account?.accessToken || !account.refreshToken || !hasScope(account.scopes)) throw new Error('Sign in with ChatGPT and enable plan usage.');
    if (!force && (account.expiresAt ?? 0) > Date.now() + 60000) return account.accessToken;
    const data = await this.tokenRequest(new URLSearchParams({ grant_type: 'refresh_token', client_id: account.clientId, refresh_token: account.refreshToken, resource: RESOURCE }));
    if (typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string' || typeof data.expires_in !== 'number') throw new Error('Invalid token refresh response.');
    const scopes = typeof data.scope === 'string' ? data.scope.split(/\s+/).filter(Boolean) : account.scopes;
    if (!hasScope(scopes)) throw new Error('ChatGPT plan usage permission is no longer granted.');
    if (typeof data.id_token === 'string') { const identity = await jwtVerify(data.id_token, jwks, { issuer: ISSUER, audience: account.clientId, requiredClaims: ['exp', 'sub', 'iat'] }); if (identity.payload.sub !== account.sub) throw new Error('Refreshed identity did not match.'); account.idToken = data.id_token; }
    account.accessToken = data.access_token; account.refreshToken = data.refresh_token; account.expiresAt = Date.now() + data.expires_in * 1000; account.scopes = scopes;
    // Avoid restoring credentials if user signed out during the network request.
    const latest = await this.load(); if (latest.active !== account.clientId || !latest.accounts.find(a => a.clientId === account.clientId)?.refreshToken) throw new Error('Account changed during token refresh.');
    latest.accounts = latest.accounts.map(a => a.clientId === account.clientId ? account : a); await this.save(latest);
    return data.access_token;
  }
  async signOut(): Promise<void> {
    const state = await this.load(); const a = state.accounts.find(x => x.clientId === state.active); if (!a) return;
    const token = a.refreshToken;
    delete a.accessToken; delete a.refreshToken; delete a.idToken; delete a.expiresAt; a.scopes = []; delete state.active; await this.save(state);
    if (token) {
      try {
        const discovery = await fetch(`${ISSUER}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10000), redirect: 'error' });
        const doc = await discovery.json() as { issuer?: string; revocation_endpoint?: string };
        const endpoint = new URL(doc.revocation_endpoint ?? '');
        if (!discovery.ok || doc.issuer !== ISSUER || endpoint.origin !== ISSUER || endpoint.protocol !== 'https:') throw new Error('Invalid discovery document');
        const result = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token, token_type_hint: 'refresh_token', client_id: a.clientId }), signal: AbortSignal.timeout(10000), redirect: 'error' });
        if (!result.ok) throw new Error('Revocation failed');
      } catch { void vscode.window.showWarningMessage('Local credentials removed, but session revocation failed. Check ChatGPT connected apps.'); }
    }
  }
}
