# Custom Code disclosure — for the public listing Description

This goes in the App listing's **Description** field, not in Additional Notes. The reviewer's
objection is about the listing users read before installing, so a reviewer-only note does not
answer it. Keep the `custom_code:write` scope: the App really does apply code, so the fix is the
disclosure, not dropping the scope.

The guidelines ask for four things — what code, what it does, where it runs, why. Each is labelled
below so a reviewer can tick them off.

---

## What Wellspring adds to your site

Wellspring installs one JavaScript file on your site: the Waterfall runtime.

**What it is.** `well-waterfall.umd.js`, about 200 KB, served from the jsDelivr CDN at a fixed
version (`well-waterfall@1.6.0`) and pinned with a Subresource Integrity hash. Your visitors
always load the exact file we published and submitted for review — we cannot change it after the
fact.

**What it does.** It reads the Waterfall data attributes that Wellspring writes onto your elements
in the Designer and turns those elements into working sliders: navigation, pagination, autoplay,
scrollbars, effects, thumbnails, and the rest of the settings you pick in the panel. It is the
Swiper slider library plus Wellspring's attribute layer.

**Where it runs.** On your published site only, loaded in the site-wide footer so it is available
on every page. It does not run inside the Designer, and it does nothing on a page that has no
Waterfall slider.

**Why it is needed.** The Designer side of Wellspring only writes settings onto your elements.
Those settings need code running on the published page to become an actual slider. This is that
code.

**What it does not do.** It makes no network requests, loads no additional code, sets no cookies,
and collects no analytics or visitor data.

**Installing and removing it.** The script is added only when you click Install Code in the
Wellspring panel, and you publish your site to make it live. Uninstall removes it from your site
and from every page; publish again to clear it from the live site. Updates ship as new pinned
versions through an App update — the contents of a version already on your sites never change.

---

## Short description (140 characters)

Only if you want the disclosure visible before the listing is expanded:

> Build custom sliders in the Webflow Designer. Adds one pinned script to your published site to
> run them. Free, no tracking.

(123 characters.)

## Also do this

- **Show it in the demo video and screenshots.** The listing has to match behaviour, so the Install
  Code step and the "publish your site" prompt should both appear. A listing that discloses the
  script while the video skips past installing it invites the same objection from the other side.
- **Leave Additional Notes as it is.** It already covers the pinned URL, the integrity hash, and the
  immutability rule under "Code delivered to customer sites". That section is the technical
  evidence; this one is the user-facing disclosure. Both should exist.
