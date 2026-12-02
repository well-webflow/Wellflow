# Wellspring — summary of changes for review

Build: `assets/index-oeNSug0N.js`, `bundle.zip` sha256 `b9b99082…`.

## Changes/Fixes

- Replaced native browser confirm() calls with in-panel confirmation and webflow.notify
- Replaced the loader's spinner dependency with a CSS animation in the compiled stylesheet
- Removed react-loader-spinner, and with it styled-components runtime style injection
- Build now fails on confirm(), insertRule or styled-components in the bundle

## Improvements

- Confirmations are keyboard accessible: Cancel is focused by default, Escape cancels
- The loader honours prefers-reduced-motion and is announced to screen readers
- Bundle is 11.8 KB smaller

## Resolution notes

- Replace Native Browser Confirmation Dialogs — resolved
- Remove Runtime Style Injection from the Loader — resolved; zero insertRule, zero styled-components
- No CSP claim is made: the dependency is gone because it was never needed
- Correction: our prohibited-popups.md response called those calls click-gated; it now records their removal
- Not in this build: OAuth callback completion, slider guidance, nested-slider validation
