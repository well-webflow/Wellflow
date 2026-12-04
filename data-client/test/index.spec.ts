import { env, fetchMock } from 'cloudflare:test';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import app, { WELL_WATERFALL } from '../src/index';
import { describeUpdate } from '../src/releases';
import { getToken, saveInstall } from '../src/db';

const SITE = 'site123';
const ACCESS_TOKEN = 'access-token';
const WEBFLOW = 'https://api.webflow.com';
const SESSION = 'session-abc';
const SESSION_COOKIE = 'wf_oauth_sid';

const SCHEMA = [
	'CREATE TABLE IF NOT EXISTS installs (site_id TEXT PRIMARY KEY, access_token TEXT NOT NULL, token_iv TEXT NOT NULL, scopes TEXT, installed_at TEXT NOT NULL, updated_at TEXT NOT NULL)',
	"CREATE TABLE IF NOT EXISTS oauth_states (state TEXT PRIMARY KEY, session_id TEXT NOT NULL, created_at INTEGER NOT NULL, flow TEXT NOT NULL DEFAULT 'marketplace')",
];

const request = (path: string, method = 'GET') =>
	app.request(path, { method, headers: { 'X-Webflow-Id-Token': 'id-token' } }, env);

const webflow = () => fetchMock.get(WEBFLOW);

const resolveOk = () =>
	webflow()
		.intercept({ path: '/beta/token/resolve', method: 'POST' })
		.reply(200, { id: 'u1', email: 'a@b.c', firstName: 'A', lastName: 'B', siteId: SITE });

beforeAll(() => {
	fetchMock.activate();
	fetchMock.disableNetConnect();
});

beforeEach(async () => {
	for (const sql of SCHEMA) await env.DB.prepare(sql).run();
	await saveInstall(env, { siteId: SITE, accessToken: ACCESS_TOKEN, scopes: 'sites:read' });
});

// Storage is isolated per test, so only the mocks need checking here.
afterEach(() => {
	fetchMock.assertNoPendingInterceptors();
});

describe('auth middleware', () => {
	it('keeps the install when only the ID token is bad', async () => {
		webflow().intercept({ path: '/beta/token/resolve', method: 'POST' }).reply(401, 'bad id token');
		webflow().intercept({ path: '/v2/token/introspect' }).reply(200, {});

		const res = await request(`/sites/${SITE}/status`);

		expect(res.status).toBe(401);
		expect(await getToken(env, SITE)).toBe(ACCESS_TOKEN);
	});

	it('drops the install when the access token is revoked', async () => {
		webflow().intercept({ path: '/beta/token/resolve', method: 'POST' }).reply(401, 'revoked');
		webflow().intercept({ path: '/v2/token/introspect' }).reply(401, 'revoked');

		const res = await request(`/sites/${SITE}/status`);

		expect(res.status).toBe(401);
		expect(await getToken(env, SITE)).toBeNull();
	});

	it('makes no Webflow calls once the install is gone', async () => {
		await env.DB.prepare('DELETE FROM installs').run();

		const res = await request(`/sites/${SITE}/status`);

		expect(res.status).toBe(401);
	});

	it('gives the same response for every auth failure', async () => {
		const bodies = [];

		// No ID token
		bodies.push(await (await app.request(`/sites/${SITE}/status`, {}, env)).json());

		// ID token for a different site
		webflow()
			.intercept({ path: '/beta/token/resolve', method: 'POST' })
			.reply(200, { id: 'u1', email: 'a@b.c', firstName: 'A', lastName: 'B', siteId: 'other-site' });
		const mismatch = await request(`/sites/${SITE}/status`);
		expect(mismatch.status).toBe(401);
		bodies.push(await mismatch.json());

		// Site with no install
		const unknown = await request('/sites/unknown-site/status');
		expect(unknown.status).toBe(401);
		bodies.push(await unknown.json());

		expect(new Set(bodies.map((b) => JSON.stringify(b))).size).toBe(1);
	});
});

describe('status', () => {
	// Returns the status body for a site whose applied Waterfall script is at `version`.
	const statusWithVersion = async (version: string | undefined) => {
		resolveOk();
		webflow()
			.intercept({ path: `/v2/sites/${SITE}/custom_code` })
			.reply(200, { scripts: [{ id: 'well_waterfall', location: 'footer', ...(version ? { version } : {}) }] });

		return (await request(`/sites/${SITE}/status`)).json() as Promise<Record<string, unknown>>;
	};

	it('treats a 401 from custom code as revocation', async () => {
		resolveOk();
		webflow().intercept({ path: `/v2/sites/${SITE}/custom_code` }).reply(401, 'revoked');

		const res = await request(`/sites/${SITE}/status`);

		expect(await res.json()).toMatchObject({ authorized: false, installed: false, updateKind: 'none' });
		expect(await getToken(env, SITE)).toBeNull();
	});

	it('reports no update when the site is on the pinned version', async () => {
		expect(await statusWithVersion(WELL_WATERFALL.version)).toMatchObject({
			installed: true,
			installedVersion: WELL_WATERFALL.version,
			updateKind: 'none',
			updateReleases: [],
		});
	});

	it('flags a site behind the pin as breaking across the 1.7.0 rename', async () => {
		// 1.7.0 renamed every attribute prefix to wtf-, so any site on an older version
		// crosses a breaking release on the way to the pin and has to be warned.
		const body = await statusWithVersion('1.5.1');

		expect(body).toMatchObject({ installed: true, installedVersion: '1.5.1', updateKind: 'breaking' });
		expect(body.updateReleases).toMatchObject([{ version: '1.7.0', breaking: true }]);
	});

	// The kind and the list come from the release history, so these cover the logic against
	// their own fixtures rather than whatever happens to be shipped.
	describe('describeUpdate', () => {
		const RELEASES_FIXTURE = [
			{ version: '2.0.0', date: '2026-01-03', breaking: true, summary: 'Breaking.' },
			{ version: '1.1.0', date: '2026-01-02', summary: 'Routine.' },
			{ version: '1.0.1', date: '2026-01-01', summary: 'Routine.' },
		];

		it('is routine when the hop crosses no breaking release', () => {
			const update = describeUpdate('1.0.0', '1.1.0', RELEASES_FIXTURE);

			expect(update.kind).toBe('routine');
			expect(update.releases.map((r) => r.version)).toEqual(['1.1.0', '1.0.1']);
		});

		it('is breaking when the hop crosses a breaking release', () => {
			const update = describeUpdate('1.0.0', '2.0.0', RELEASES_FIXTURE);

			expect(update.kind).toBe('breaking');
			expect(update.releases.map((r) => r.version)).toEqual(['2.0.0', '1.1.0', '1.0.1']);
		});

		it('is none when the installed version is at or past the target', () => {
			expect(describeUpdate('2.0.0', '2.0.0', RELEASES_FIXTURE).kind).toBe('none');
			expect(describeUpdate('2.1.0', '2.0.0', RELEASES_FIXTURE).kind).toBe('none');
		});

		it('is none when the installed version cannot be read', () => {
			expect(describeUpdate(null, '2.0.0', RELEASES_FIXTURE).kind).toBe('none');
			expect(describeUpdate('not-a-version', '2.0.0', RELEASES_FIXTURE).kind).toBe('none');
		});
	});

	it('does not nag when the version cannot be read', async () => {
		expect(await statusWithVersion(undefined)).toMatchObject({ installed: true, updateKind: 'none' });
	});

	it('does not offer a downgrade when the site is ahead of the pin', async () => {
		expect(await statusWithVersion('9.9.9')).toMatchObject({ updateKind: 'none', updateReleases: [] });
	});
});

describe('releases', () => {
	it('serves the changelog for the Setup tab', async () => {
		resolveOk();

		const body = (await (await request(`/sites/${SITE}/releases`)).json()) as {
			latestVersion: string;
			releases: Array<{ version: string; summary: string }>;
		};

		expect(body.latestVersion).toBe(WELL_WATERFALL.version);
		expect(Array.isArray(body.releases)).toBe(true);

		// RELEASES is deliberately empty for now. Both checks re-arm the moment an entry is
		// added: the newest one should be the version being pinned, and each needs a headline.
		if (body.releases.length > 0) {
			expect(body.releases[0].version).toBe(WELL_WATERFALL.version);
			expect(body.releases.every((r) => r.summary.length > 0)).toBe(true);
		}
	});
});

describe('install', () => {
	it('recovers when the version turns out to be registered already', async () => {
		const registered = { id: 'well_waterfall', displayName: WELL_WATERFALL.displayName, version: WELL_WATERFALL.version };
		resolveOk();

		// Nothing registered on the first read...
		webflow().intercept({ path: `/v2/sites/${SITE}/registered_scripts` }).reply(200, { registeredScripts: [] });
		// ...but Webflow rejects the registration, and doesn't document a status for "already there"
		webflow()
			.intercept({ path: `/v2/sites/${SITE}/registered_scripts/hosted`, method: 'POST' })
			.reply(400, 'already registered');
		// Re-reading finds it, so the install carries on
		webflow()
			.intercept({ path: `/v2/sites/${SITE}/registered_scripts` })
			.reply(200, { registeredScripts: [registered] });

		webflow().intercept({ path: `/v2/sites/${SITE}/custom_code` }).reply(200, { scripts: [] });
		webflow().intercept({ path: `/v2/sites/${SITE}/custom_code`, method: 'PUT' }).reply(200, {});
		webflow()
			.intercept({ path: `/v2/sites/${SITE}/custom_code` })
			.reply(200, { scripts: [{ id: 'well_waterfall', location: 'footer', version: WELL_WATERFALL.version }] });

		const res = await request(`/sites/${SITE}/install-waterfall`, 'POST');

		expect(await res.json()).toMatchObject({ ok: true, scriptId: 'well_waterfall' });
	});

	it('still fails when registration fails and nothing is there', async () => {
		resolveOk();
		webflow().intercept({ path: `/v2/sites/${SITE}/registered_scripts` }).reply(200, { registeredScripts: [] });
		webflow()
			.intercept({ path: `/v2/sites/${SITE}/registered_scripts/hosted`, method: 'POST' })
			.reply(400, 'bad integrity hash');
		webflow().intercept({ path: `/v2/sites/${SITE}/registered_scripts` }).reply(200, { registeredScripts: [] });

		const res = await request(`/sites/${SITE}/install-waterfall`, 'POST');

		expect(res.status).toBe(502);
	});
});

describe('uninstall', () => {
	it('stops calling pages after a 401', async () => {
		resolveOk();
		webflow().intercept({ path: `/v2/sites/${SITE}/custom_code` }).reply(200, { scripts: [] });
		webflow()
			.intercept({ path: `/v2/sites/${SITE}/pages` })
			.reply(200, {
				pages: [
					{ id: 'p1', siteId: SITE, title: 'Home' },
					{ id: 'p2', siteId: SITE, title: 'About' },
				],
			});
		webflow().intercept({ path: '/v2/pages/p1/custom_code' }).reply(401, 'revoked');

		// No interceptor for p2: with net connect disabled, any call to it would fail the test.
		const res = await request(`/sites/${SITE}/uninstall`, 'POST');

		expect(await res.json()).toMatchObject({ ok: true, scriptsRemoved: 0, message: expect.stringContaining('revoked') });
		expect(await getToken(env, SITE)).toBeNull();
	});
});

describe('oauth install start', () => {
	it('binds the state it issues to an HttpOnly session cookie', async () => {
		const res = await app.request('/auth', {}, env);

		expect(res.status).toBe(302);

		const cookie = res.headers.get('Set-Cookie') ?? '';
		expect(cookie).toContain(`${SESSION_COOKIE}=`);
		expect(cookie).toContain('HttpOnly');
		expect(cookie).toContain('SameSite=Lax');

		const sessionId = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(cookie)?.[1];
		const state = new URL(res.headers.get('Location')!).searchParams.get('state');

		expect(sessionId).toBeTruthy();
		expect(state).toBeTruthy();

		// The state is only usable by the browser holding that cookie
		const row = await env.DB.prepare('SELECT session_id FROM oauth_states WHERE state = ?')
			.bind(state)
			.first<{ session_id: string }>();

		expect(row?.session_id).toBe(sessionId);
	});

	it('records which flow the install was started from', async () => {
		const flowOf = async (path: string) => {
			const res = await app.request(path, {}, env);
			const state = new URL(res.headers.get('Location')!).searchParams.get('state');
			const row = await env.DB.prepare('SELECT flow FROM oauth_states WHERE state = ?').bind(state).first<{ flow: string }>();
			return row?.flow;
		};

		expect(await flowOf('/auth?flow=panel')).toBe('panel');
		// A Marketplace install arrives with nothing, and an unrecognised value is not trusted
		expect(await flowOf('/auth')).toBe('marketplace');
		expect(await flowOf('/auth?flow=bogus')).toBe('marketplace');
	});

	it('issues a different state and session on every request', async () => {
		const first = await app.request('/auth', {}, env);
		const second = await app.request('/auth', {}, env);

		const stateOf = (res: Response) => new URL(res.headers.get('Location')!).searchParams.get('state');

		expect(stateOf(first)).not.toBe(stateOf(second));
		expect(first.headers.get('Set-Cookie')).not.toBe(second.headers.get('Set-Cookie'));
	});
});

describe('oauth callback', () => {
	const saveState = (state: string, createdAt = Date.now(), sessionId = SESSION, flow = 'marketplace') =>
		env.DB.prepare('INSERT INTO oauth_states (state, session_id, created_at, flow) VALUES (?, ?, ?, ?)')
			.bind(state, sessionId, createdAt, flow)
			.run();

	// The two calls the callback makes once the state checks out
	const exchangeOk = (sites: Array<{ id: string; displayName: string; shortName?: string }>) => {
		webflow().intercept({ path: '/oauth/access_token', method: 'POST' }).reply(200, { access_token: 'new-token' });
		webflow().intercept({ path: '/v2/sites' }).reply(200, { sites });
	};
	const stateExists = async (state: string) =>
		!!(await env.DB.prepare('SELECT 1 FROM oauth_states WHERE state = ?').bind(state).first());
	// Defaults to the session the state was issued to; pass null to send no cookie at all.
	const callback = (query: string, sessionId: string | null = SESSION) =>
		app.request(`/oauth/callback?${query}`, sessionId ? { headers: { Cookie: `${SESSION_COOKIE}=${sessionId}` } } : {}, env);

	it('shows a cancelled page when the user denies access', async () => {
		await saveState('s1');

		// No interceptors: with net connect disabled, any Webflow call would fail the test
		const res = await callback('error=access_denied&state=s1');

		expect(res.status).toBe(200);
		expect(await res.text()).toContain('Authorization cancelled');
		expect(await stateExists('s1')).toBe(false);
	});

	it('rejects a callback with no code', async () => {
		const res = await callback('state=s1');

		expect(res.status).toBe(400);
		expect(await res.text()).toContain('Authorization incomplete');
	});

	it('rejects an expired state', async () => {
		await saveState('old', Date.now() - 16 * 60 * 1000);

		const res = await callback('code=abc&state=old');

		expect(res.status).toBe(400);
		expect(await res.text()).toContain('Authorization expired');
	});

	// No interceptors in the three tests below: with net connect disabled, reaching the token
	// exchange at all would fail the test. That is the point - the code is never exchanged.
	it('rejects a state issued to a different browser', async () => {
		await saveState('s2');

		const res = await callback('code=abc&state=s2', 'someone-elses-session');

		expect(res.status).toBe(400);
		expect(await res.text()).toContain('Authorization expired');
		// Left in place: a replayed state must not cancel the real browser's pending install
		expect(await stateExists('s2')).toBe(true);
	});

	it('rejects a callback carrying no session cookie', async () => {
		await saveState('s3');

		const res = await callback('code=abc&state=s3', null);

		expect(res.status).toBe(400);
		expect(await stateExists('s3')).toBe(true);
	});

	it('rejects a state that was never issued', async () => {
		const res = await callback('code=abc&state=never-issued');

		expect(res.status).toBe(400);
		expect(await res.text()).toContain('Authorization expired');
	});

	it('closes the window only for an install the extension started', async () => {
		await saveState('panel-state', Date.now(), SESSION, 'panel');
		exchangeOk([{ id: SITE, displayName: 'Demo Site', shortName: 'demo-site' }]);

		const res = await callback('code=abc&state=panel-state');
		const html = await res.text();

		expect(res.status).toBe(200);
		expect(html).toContain('window.close');
	});

	it('leaves a marketplace install on a page that stays open', async () => {
		await saveState('market-state');
		exchangeOk([{ id: SITE, displayName: 'Demo Site', shortName: 'demo-site' }]);

		const res = await callback('code=abc&state=market-state');
		const html = await res.text();

		expect(res.status).toBe(200);
		// Nothing closes the window, and the user is told where to go next
		expect(html).not.toContain('window.close');
		expect(html).toContain('Apps panel');
		expect(html).toContain('https://webflow.com/design/demo-site');
		expect(html).toContain('Demo Site');
	});

	it('takes the flow from the stored state, not the callback URL', async () => {
		// Minted as a marketplace install; the request claims otherwise
		await saveState('forged');
		exchangeOk([{ id: SITE, displayName: 'Demo Site', shortName: 'demo-site' }]);

		const res = await callback('code=abc&state=forged&flow=panel');

		expect(await res.text()).not.toContain('window.close');
	});

	it('escapes a site name rather than placing it in the markup as-is', async () => {
		await saveState('escaping');
		exchangeOk([{ id: SITE, displayName: '<script>pwn()</script>', shortName: 'demo-site' }]);

		const html = await (await callback('code=abc&state=escaping')).text();

		expect(html).not.toContain('<script>pwn()');
		expect(html).toContain('&lt;script&gt;pwn()');
	});

	it('offers a way to start again on every failure, and closes nothing', async () => {
		await saveState('denied', Date.now(), SESSION, 'panel');

		const pages = [
			await callback('error=access_denied&state=denied'),
			await callback('state=no-code'),
			await callback('code=abc&state=never-issued-either'),
		];

		for (const res of pages) {
			const html = await res.text();
			expect(html).toContain('/auth');
			expect(html).toContain('Try again');
			expect(html).not.toContain('window.close');
		}
	});
});

describe('cors', () => {
	const preflight = (origin: string) =>
		app.request(
			`/sites/${SITE}/status`,
			{ method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'GET' } },
			env,
		);

	it('allows the production extension origin', async () => {
		const res = await preflight('https://6a5e8b1540168e9c517f1e0b.webflow-ext.com');
		expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://6a5e8b1540168e9c517f1e0b.webflow-ext.com');
	});

	it('does not allow localhost unless CORS_DEV_ORIGINS lists it', async () => {
		const res = await preflight('http://localhost:1337');
		expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
	});
});
