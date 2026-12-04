# Wellspring — summary of changes for review

Build: `assets/index-C6j0bh1F.js`, `bundle.zip` sha256 `8c54bf98…`.

## Changes/Fixes

- Replaced native browser confirm() calls with in-panel confirmation and webflow.notify
- Replaced the loader's spinner dependency with a CSS animation in the compiled stylesheet
- Removed react-loader-spinner, and with it styled-components runtime style injection
- Build now fails on confirm(), insertRule or styled-components in the bundle
- Create now refuses a selection that cannot hold a slider, and says what to select
- OAuth callback no longer closes itself; Marketplace installs land on a page that stays open
- The install window closes only for the popup the extension opened, verified server-side
- Every OAuth failure page now stays open and offers a retry

## Improvements

- Confirmations are keyboard accessible: Cancel is focused by default, Escape cancels
- The loader honours prefers-reduced-motion and is announced to screen readers
- Bundle is 11.8 KB smaller

## Resolution notes

- Prevent Accidental Nested Slider Creation — resolved; creating inside a slide stays allowed
- Creating inside a slide is the supported nested configuration, so it is not blocked
- OAuth Callback Does Not Provide a Persistent Installation Outcome — resolved
- Replace Native Browser Confirmation Dialogs — resolved
- Remove Runtime Style Injection from the Loader — resolved; zero insertRule, zero styled-components
- No CSP claim is made: the dependency is gone because it was never needed
- Correction: our prohibited-popups.md response called those calls click-gated; it now records their removal
- Not in this build: slider setup guidance
