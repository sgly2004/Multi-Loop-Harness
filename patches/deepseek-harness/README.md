# Collwe shell integration

The local shell currently uses a DeepSeek Harness checkout at commit
`841f76d3c51966375ebed9b25512ebce4ac02079`. The checkout is intentionally
excluded from this repository. `collwe-shell.patch` records the shell and
conversation branding changes against that revision; `collwe-icon.svg` is the
image used by the conversation welcome screen.

For a clean checkout at that revision, apply the patch from its root with
`git apply /path/to/dsh-rsi/patches/deepseek-harness/collwe-shell.patch`, then
copy `collwe-icon.svg` into `apps/web/public/` and rebuild the web client. Check
the patch before applying it to an existing checkout; it can contain other local
changes. Do not apply the patch a second time.

`collwe-shell.patch` widens the layout face the shell registers: `ILayout`
gains `setSidebarWidth`, `geometry` and `setRightbarWidth`. The upstream
sidebar test keeps its own layout mock, so that mock has to grow the same three
members or the client aggregate type check rejects it. That is what
`dsh-ui-sidebar-layout-mock.patch` does: it only completes the test's mock,
changing no production code. Apply it after `collwe-shell.patch`.

The web profile must include the local `@local/dsh-open-design`,
`@local/dsh-story-library`, and `@local/dsh-infinite-canvas` bundles, along
with `@oh-story/dsh` (tested with 0.1.30). Link the local bundles to their
directories under `plugins/`. The infinite canvas launcher expects
`@basketikun/infinite-canvas` 1.0.0 installed under
`.dsh-home/vendor/infinite-canvas` and Node at `.tools/node/bin/node`.
These runtime installations and their user data are not checked in.
