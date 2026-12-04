/**
 * The Waterfall release history the app reasons about.
 *
 * This list is hand-maintained on purpose. The library ships no CHANGELOG, and the
 * generated `scripts/reference-data.json` carries no `since` metadata, so none of
 * this can be derived from the package — it has to be written down when a release
 * is pinned.
 *
 * It lives in the Worker rather than in the Designer Extension so that a new release
 * reaches every site on a `wrangler deploy`, with no extension rebuild and no App
 * review cycle in between.
 *
 * ## When pinning a new Waterfall version in WELL_WATERFALL, add an entry here.
 *
 * Set `breaking: true` when upgrading *past* that version can change how an already
 * built slider behaves — not just when the API changed. Two things qualify:
 *
 *   1. An attribute was renamed or removed. Waterfall silently ignores attributes it
 *      does not recognise, so the setting quietly reverts to its default rather than
 *      erroring. See docs/migration-1.5.md in the Waterfall repo.
 *   2. A runtime default flipped, so a slider carrying no new attribute at all still
 *      renders or behaves differently.
 *
 * If in doubt, mark it breaking. A needless warning costs a click; a missed one
 * silently changes a published site.
 */
export interface Release {
	version: string;
	/** ISO date (YYYY-MM-DD), from the npm publish time. */
	date: string;
	/** Upgrading past this version can change an existing slider. See the note above. */
	breaking?: boolean;
	/** One line, shown as the entry's headline. */
	summary: string;
	/** Specifics, shown as bullets under the summary. */
	changes?: string[];
	/** Link to a migration guide, shown on breaking entries. */
	migrationUrl?: string;
}

/** Newest first. */
export const RELEASES: Release[] = [
	// Add newest-first. An entry here is what makes an upgrade report as breaking; a hop
	// that crosses no listed release reads as routine.
	{
		version: '1.7.0',
		date: '2026-12-04',
		breaking: true,
		summary: 'Every attribute prefix changed from waterfall- to wtf-.',
		changes: [
			'The attribute naming a slider is now wtf-instance instead of waterfall.',
			'Control elements use wtf-el instead of waterfall-el.',
			'Every setting follows the same rule: waterfall-loop is now wtf-loop, and so on.',
			'Old attributes are ignored rather than translated, so any setting left on the old name falls back to its default.',
		],
	},
];

export type UpdateKind = 'none' | 'routine' | 'breaking';

export interface UpdateInfo {
	kind: UpdateKind;
	/** The version on the site, or null when it could not be read. */
	from: string | null;
	/** The version this app pins. */
	to: string;
	/** Releases newer than `from`, up to and including `to`. Newest first. */
	releases: Release[];
}

/**
 * Compares two `x.y.z` strings. Returns a negative number when `a` is older than
 * `b`, 0 when they match, positive when `a` is newer. Returns null when either
 * side isn't a version we can read, so callers can decline to guess.
 */
export function compareVersions(a: string, b: string): number | null {
	const parse = (v: string) => {
		const parts = v.trim().split('.');
		if (parts.length === 0 || parts.length > 3) return null;
		const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : null));
		return nums.some((n) => n === null) ? null : (nums as number[]);
	};

	const left = parse(a);
	const right = parse(b);
	if (!left || !right) return null;

	for (let i = 0; i < 3; i++) {
		const diff = (left[i] ?? 0) - (right[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

/**
 * Works out what moving a site from `installed` to `target` would mean.
 *
 * A hop counts as breaking when any release marked breaking falls in the half-open
 * range (installed, target] — that is, when the upgrade crosses it. Being *on* a
 * breaking version is fine; it's passing one that changes a site.
 *
 * An unreadable or newer-than-target installed version yields 'none', so a site is
 * never nagged on the strength of a version string we don't understand.
 */
export function describeUpdate(installed: string | null, target: string, releases: Release[] = RELEASES): UpdateInfo {
	const none: UpdateInfo = { kind: 'none', from: installed, to: target, releases: [] };

	if (!installed) return none;

	const behind = compareVersions(installed, target);
	if (behind === null || behind >= 0) return none;

	// Everything newer than what's installed, up to and including the target.
	const crossed = releases.filter((release) => {
		const afterInstalled = compareVersions(release.version, installed);
		const atOrBeforeTarget = compareVersions(release.version, target);
		return afterInstalled !== null && afterInstalled > 0 && atOrBeforeTarget !== null && atOrBeforeTarget <= 0;
	});

	return {
		kind: crossed.some((release) => release.breaking) ? 'breaking' : 'routine',
		from: installed,
		to: target,
		releases: crossed,
	};
}
