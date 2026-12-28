/** Optional sign-in with a Wikimedia account (OAuth 2.0 with PKCE). We ask for identity only. */
const BASE = 'https://meta.wikimedia.org/w/rest.php/oauth2';

export interface WikimediaLogin {
  clientId: string;
  clientSecret: string;
  userAgent: string;
  fetch?: typeof fetch;
}

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

export async function beginLogin(login: WikimediaLogin, redirectUri: string): Promise<{ url: string; state: string; verifier: string }> {
  const state = base64url(crypto.getRandomValues(new Uint8Array(24)));
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const query = new URLSearchParams({
    response_type: 'code',
    client_id: login.clientId,
    redirect_uri: redirectUri,
    state,
    code_challenge: base64url(new Uint8Array(digest)),
    code_challenge_method: 'S256',
  });
  return { url: `${BASE}/authorize?${query}`, state, verifier };
}

export async function finishLogin(
  login: WikimediaLogin, redirectUri: string, code: string, verifier: string,
): Promise<{ sub: string; username: string }> {
  const request = login.fetch ?? fetch;
  const grant = await request(`${BASE}/access_token`, {
    method: 'POST',
    headers: { 'User-Agent': login.userAgent },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: login.clientId,
      client_secret: login.clientSecret,
      redirect_uri: redirectUri,
      code_verifier: verifier,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!grant.ok) throw new Error(`Wikimedia refused the sign-in (${grant.status})`);
  const { access_token: token } = (await grant.json()) as { access_token?: string };
  if (!token) throw new Error('Wikimedia sent no token');
  const profile = await request(`${BASE}/resource/profile`, {
    headers: { Authorization: `Bearer ${token}`, 'User-Agent': login.userAgent },
    signal: AbortSignal.timeout(20_000),
  });
  if (!profile.ok) throw new Error(`Wikimedia would not say who that was (${profile.status})`);
  const { sub, username } = (await profile.json()) as { sub?: string | number; username?: string };
  if (!sub || !username) throw new Error('Wikimedia sent an incomplete profile');
  return { sub: String(sub), username };
}
