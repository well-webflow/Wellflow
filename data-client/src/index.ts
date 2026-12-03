import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { AppEnv } from './types';
import { requireDesignerAuth } from './auth';
import { getToken, saveInstall, saveState, consumeState, deleteInstall, OAUTH_STATE_TTL_MS, type OAuthFlow } from './db';
import { ensureScriptRegistered, applyScript, getAppliedScripts, WebflowError, TokenRevokedError, removeScriptEverywhere } from './webflow';
import { RELEASES, describeUpdate } from './releases';

interface TokenResponse {
	access_token: string;
	token_type: string;
}

interface SitesResponse {
	// shortName is what addresses a site in the Designer: webflow.com/design/<shortName>
	sites: Array<{ id: string; displayName: string; shortName?: string }>;
}

const SCOPES = ['sites:read', 'pages:read', 'authorized_user:read', 'custom_code:read', 'custom_code:write'].join(' ');

// Update src/releases.ts first, then bump this and the hash, then deploy the worker, then publish the extension.
const WATERFALL_VERSION = '1.6.0';

export const WELL_WATERFALL = {
	displayName: 'Well Waterfall',
	version: WATERFALL_VERSION,
	hostedLocation: `https://cdn.jsdelivr.net/npm/well-waterfall@${WATERFALL_VERSION}/dist/well-waterfall.umd.js`,
	// SHA-256 of dist/well-waterfall.umd.js in the published tarball for the version above.
	// Recompute on every bump: npm pack well-waterfall@<version>, then
	// openssl dgst -sha256 -binary dist/well-waterfall.umd.js | openssl base64 -A
	integrityHash: 'sha256-tkslpcSrmMuy9PzYsw8BK6mcLAEH8BxWnfYGdm7RkXg=',
	location: 'footer' as const,
};

const app = new Hono<AppEnv>();

/**
 * Names the browser session that started an OAuth authorization. /auth sets it, the callback
 * reads it back, and the state recorded in D1 is only valid for the session it was issued to.
 */
const OAUTH_SESSION_COOKIE = 'wf_oauth_sid';

// The production Designer Extension origin. For local development, list extra origins
// (e.g. http://localhost:1337) in CORS_DEV_ORIGINS in .dev.vars; never set it in production.
const EXTENSION_ORIGINS = ['https://6a5e8b1540168e9c517f1e0b.webflow-ext.com'];

/**
 * Only loopback origins may be added through CORS_DEV_ORIGINS. The variable exists for
 * `wrangler dev`, and a stray value on the deployed Worker would otherwise hand a public
 * origin access to authorized endpoints. This makes that mistake impossible rather than
 * relying on the comment above being obeyed.
 */
function isLoopbackOrigin(origin: string): boolean {
	try {
		const { protocol, hostname } = new URL(origin);
		return protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]');
	} catch {
		return false;
	}
}

app.use(
	'/sites/*',
	cors({
		origin: (origin, c) => {
			if (EXTENSION_ORIGINS.includes(origin)) return origin;

			const env = c.env as AppEnv['Bindings'];
			const devOrigins = env.CORS_DEV_ORIGINS?.split(',').map((o) => o.trim()) ?? [];
			return devOrigins.includes(origin) && isLoopbackOrigin(origin) ? origin : null;
		},
		allowHeaders: ['Content-Type', 'X-Webflow-Id-Token'],
		allowMethods: ['GET', 'POST', 'OPTIONS'],
	}),
);

// All /sites/:siteId/* routes require Designer auth
app.use('/sites/:siteId/*', requireDesignerAuth);

// Status endpoint - protected by requireDesignerAuth middleware
app.get('/sites/:siteId/status', async (c) => {
	const siteId = c.req.param('siteId');
	const token = c.get('accessToken'); // Retrieved from middleware after auth

	const unknown = (authorized: boolean) =>
		c.json({
			authorized,
			installed: false,
			installedVersion: null as string | null,
			latestVersion: WELL_WATERFALL.version,
			updateKind: 'none' as const,
			updateReleases: [] as typeof RELEASES,
		});

	if (!token) {
		return unknown(false);
	}

	try {
		// Check if Waterfall is installed by fetching applied scripts
		const scripts = await getAppliedScripts(token, { type: 'site', id: siteId });
		const waterfall = scripts.find((s) => s.id.includes('waterfall'));

		if (!waterfall) return unknown(true);

		// Note: this only sees site-level custom code. A stale copy applied to an
		// individual page is invisible here, because checking pages costs one API
		// call each and this runs on every panel open.
		const update = describeUpdate(waterfall.version ?? null, WELL_WATERFALL.version);

		return c.json({
			authorized: true,
			installed: true,
			installedVersion: update.from,
			latestVersion: update.to,
			updateKind: update.kind,
			updateReleases: update.releases,
		});
	} catch (err) {
		// If token was revoked, stop using it and report the site as unauthorized
		if (err instanceof TokenRevokedError) {
			console.log(`Token revoked for site ${siteId} during status check, cleaning up`);
			await deleteInstall(c.env, siteId);
			return unknown(false);
		}

		console.error('Status check error:', err);
		return unknown(true);
	}
});

/**
 * The full release history, for the changelog in the extension's Setup tab.
 *
 * Served rather than bundled so that adding a release is a Worker deploy, with no
 * extension rebuild. It sits under /sites/:siteId so it inherits the CORS and auth
 * middleware above, though the list itself is the same for every site.
 */
app.get('/sites/:siteId/releases', (c) => {
	return c.json({ latestVersion: WELL_WATERFALL.version, releases: RELEASES });
});

app.post('/sites/:siteId/install-waterfall', async (c) => {
	const siteId = c.req.param('siteId');
	const token = c.get('accessToken'); // Retrieved from middleware after auth

	try {
		const script = await ensureScriptRegistered(token, siteId, WELL_WATERFALL);
		await applyScript(
			token,
			{ type: 'site', id: siteId },
			{
				id: script.id,
				version: script.version,
				location: WELL_WATERFALL.location,
			},
		);

		return c.json({
			ok: true,
			scriptId: script.id,
			version: script.version,
			needsPublish: true,
			message: 'Waterfall installed. Publish your site to make the changes live.',
		});
	} catch (err) {
		// If token was revoked, clean up and return 401
		if (err instanceof TokenRevokedError) {
			console.log(`Token revoked for site ${siteId} during install, cleaning up`);
			await deleteInstall(c.env, siteId);
			return c.json({ error: 'Authorization has been revoked. Please re-authorize.' }, 401);
		}

		if (err instanceof WebflowError) {
			console.error(err.message);
			return c.json({ error: 'Webflow API error', status: err.status }, 502);
		}
		throw err;
	}
});

app.post('/sites/:siteId/uninstall', async (c) => {
	const siteId = c.req.param('siteId');
	const token = c.get('accessToken'); // Retrieved from middleware after auth

	try {
		// Remove Waterfall scripts from site and all pages
		const scriptsRemoved = await removeScriptEverywhere(token, siteId, 'waterfall');

		// Delete the stored OAuth token
		await deleteInstall(c.env, siteId);

		return c.json({
			ok: true,
			scriptsRemoved,
			message:
				scriptsRemoved > 0
					? 'Waterfall uninstalled. Publish your site to make the changes live.'
					: 'Waterfall was not installed on this site.',
		});
	} catch (err) {
		// If token was revoked (401), just clean up the database
		if (err instanceof TokenRevokedError) {
			console.log(`Token already revoked for site ${siteId}, cleaning up database`);
			await deleteInstall(c.env, siteId);
			return c.json({
				ok: true,
				scriptsRemoved: 0,
				message: 'Authorization was already revoked. Database cleaned up.',
			});
		}

		if (err instanceof WebflowError) {
			console.error('Uninstall error:', err.message);
			return c.json({ error: 'Failed to uninstall', details: err.message }, 502);
		}

		throw err;
	}
});

app.get('/auth', async (c) => {
	// This is the App's own Install URL: it mints a fresh, single-use state per request and
	// binds it to this browser before redirecting to Webflow. The callback then rejects any
	// state that is missing, unknown, expired, already used, or issued to another browser.
	const state = crypto.randomUUID();
	const sessionId = crypto.randomUUID();
	const redirectUri = new URL('/oauth/callback', c.req.url).toString();

	// The extension opens this with ?flow=panel. Anything else, including a missing or
	// unrecognised value, is a Marketplace install - the flow whose window is never closed.
	const flow: OAuthFlow = c.req.query('flow') === 'panel' ? 'panel' : 'marketplace';

	setCookie(c, OAUTH_SESSION_COOKIE, sessionId, {
		httpOnly: true,
		// Always true in production: the Worker is only served over HTTPS on its custom domain.
		// It relaxes solely under `wrangler dev`, where the flow runs over http://localhost and
		// the browser would otherwise drop the cookie.
		secure: new URL(c.req.url).protocol === 'https:',
		sameSite: 'Lax',
		path: '/',
		maxAge: OAUTH_STATE_TTL_MS / 1000,
	});

	await saveState(c.env, state, sessionId, flow);

	const url = new URL('https://webflow.com/oauth/authorize');
	url.searchParams.set('response_type', 'code');
	url.searchParams.set('client_id', c.env.WEBFLOW_CLIENT_ID);
	url.searchParams.set('redirect_uri', redirectUri);
	url.searchParams.set('scope', SCOPES);
	url.searchParams.set('state', state);

	return c.redirect(url.toString());
});

/** Site names come from the Webflow API, so they are escaped before going into the markup. */
const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);

const shell = (title: string, body: string, script = '') => `<!doctype html>
<html lang="en">
	<head>
		<meta charset="utf-8" />
		<meta name="viewport" content="width=device-width, initial-scale=1" />
		<title>${escapeHtml(title)} · Wellspring</title>
		<style>
			body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #1e1e1e; color: #f5f5f5; display: grid; place-items: center; min-height: 100vh; margin: 0; }
			main { max-width: 460px; padding: 24px; }
			h1 { font-size: 18px; margin: 0 0 8px; }
			p { font-size: 14px; line-height: 1.5; color: #bdbdbd; margin: 0 0 12px; }
			ul { list-style: none; padding: 0; margin: 0 0 16px; }
			li { margin: 0 0 8px; font-size: 14px; }
			a { color: #b8dee8; }
			.actions { margin-top: 16px; }
			.actions a { display: inline-block; padding: 8px 14px; border: 1px solid #3b838c; border-radius: 4px; text-decoration: none; }
		</style>
	</head>
	<body>
		<main>${body}</main>${script}
	</body>
</html>`;

/**
 * Shown only when the authorization was started from the extension's own popup, which the
 * panel is polling for. Closing it there returns the user to the Designer they came from.
 */
const closingPage = (title: string, message: string) =>
	shell(
		title,
		`<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>`,
		'<script>setTimeout(() => window.close(), 3000);</script>',
	);

/**
 * Stays open, and always leaves something to act on. Used for every Marketplace install and
 * for every failure, including failures of the popup flow: an error the user cannot read is
 * no better than no error at all.
 */
const outcomePage = (title: string, message: string, actions: Array<{ href: string; label: string }> = []) =>
	shell(
		title,
		`<h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p>` +
			(actions.length
				? `<div class="actions">${actions
						.map((a) => `<a href="${escapeHtml(a.href)}">${escapeHtml(a.label)}</a>`)
						.join(' ')}</div>`
				: ''),
	);

/** The persistent confirmation a Marketplace install lands on. */
const installedPage = (sites: SitesResponse['sites']) =>
	shell(
		'Wellspring installed',
		`<h1>Wellspring is installed</h1>` +
			`<p>Authorized for ${sites.length} site${sites.length === 1 ? '' : 's'}. Open a site in the Designer, then find Wellspring in the Apps panel to finish setting it up.</p>` +
			(sites.length
				? `<ul>${sites
						.map((site) => {
							const name = escapeHtml(site.displayName);
							return site.shortName
								? `<li><a href="https://webflow.com/design/${encodeURIComponent(site.shortName)}">${name}</a></li>`
								: `<li>${name}</li>`;
						})
						.join('')}</ul>`
				: '') +
			`<p>You can close this window when you are done.</p>`,
	);

app.get('/oauth/callback', async (c) => {
	const code = c.req.query('code');
	const state = c.req.query('state');
	// Set by /auth on the browser that started this flow. A callback arriving without it, or
	// carrying a different one, did not come from a flow this Worker began for this browser.
	const sessionId = getCookie(c, OAUTH_SESSION_COOKIE) ?? '';

	// Starting over is the one action that always helps, so every failure offers it. The flow
	// comes from the consumed state where it is known, never from this request's query string.
	const retry = (flow: OAuthFlow = 'marketplace') => ({
		href: flow === 'panel' ? '/auth?flow=panel' : '/auth',
		label: 'Try again',
	});

	// The user denied access (or Webflow reported another error): nothing to exchange
	if (c.req.query('error')) {
		const denied = state ? await consumeState(c.env, state, sessionId) : null;
		deleteCookie(c, OAUTH_SESSION_COOKIE, { path: '/' });
		return c.html(
			outcomePage('Authorization cancelled', 'Wellspring was not connected to your site.', [retry(denied?.flow)]),
		);
	}

	if (!code || !state) {
		return c.html(
			outcomePage(
				'Authorization incomplete',
				'This authorization did not come back with everything needed to finish it.',
				[retry()],
			),
			400,
		);
	}

	const consumed = await consumeState(c.env, state, sessionId);
	if (!consumed) {
		return c.html(
			outcomePage(
				'Authorization expired',
				'This authorization link has expired, was already used, or was started in a different browser.',
				[retry()],
			),
			400,
		);
	}

	// The state is spent; the cookie has nothing left to prove.
	deleteCookie(c, OAUTH_SESSION_COOKIE, { path: '/' });

	const redirectUri = new URL('/oauth/callback', c.req.url).toString();

	const tokenRes = await fetch('https://api.webflow.com/oauth/access_token', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			client_id: c.env.WEBFLOW_CLIENT_ID,
			client_secret: c.env.WEBFLOW_CLIENT_SECRET,
			code,
			grant_type: 'authorization_code',
			redirect_uri: redirectUri,
		}),
	});

	if (!tokenRes.ok) {
		console.error('Token exchange failed', tokenRes.status, await tokenRes.text());
		return c.html(
			outcomePage('Authorization failed', "Webflow couldn't complete the authorization.", [retry(consumed.flow)]),
			502,
		);
	}

	const { access_token } = await tokenRes.json<TokenResponse>();

	const sitesRes = await fetch('https://api.webflow.com/v2/sites', {
		headers: { Authorization: `Bearer ${access_token}`, accept: 'application/json' },
	});
	if (!sitesRes.ok) {
		console.error('Listing authorized sites failed', sitesRes.status, await sitesRes.text());
		return c.html(
			outcomePage('Authorization failed', "Webflow couldn't read the sites this authorization covers.", [
				retry(consumed.flow),
			]),
			502,
		);
	}
	const { sites } = await sitesRes.json<SitesResponse>();

	for (const site of sites) {
		await saveInstall(c.env, { siteId: site.id, accessToken: access_token, scopes: SCOPES });
	}

	// Only a popup the extension opened is closed, and only on success. Everything else gets a
	// page that stays put: a Marketplace install has no panel waiting behind it to pick up.
	if (consumed.flow === 'panel') {
		return c.html(
			closingPage('Wellspring connected', `Connected to ${sites.length} site(s). This window will close automatically.`),
		);
	}

	return c.html(installedPage(sites));
});

app.onError((err, c) => {
	// Logged in full, reported as nothing: an error message here can carry a Webflow API
	// response body (see WebflowError) or a D1 error, neither of which belongs in a response.
	console.error('Unhandled error:', err instanceof Error ? err.stack : err);
	return c.json({ error: 'Internal error' }, 500);
});

export default app;
