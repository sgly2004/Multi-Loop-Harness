# Infinite Canvas upstream patch

The Infinite Canvas workbench is a pinned upstream package, not a fork in this
repository. The package is installed from npm into the product runtime:

    $DSH_HOME/vendor/infinite-canvas/node_modules/@basketikun/infinite-canvas

Version 1.0.0 of that package ships a single bundled server at
`dist/index.js`. The npm tarball carries no commit of its own, so the patch
below is pinned by the digest of the file it was produced against:

    sha256 4ce1d78dcb857bfedc0ed92e4d3ca924128f4ee8a6b0285c757a5626157dd123  dist/index.js

Applying the patch produces:

    sha256 0fd2f9a17c78ebc50147d951068416b183315015fd37fa1330ed0966e3de3219  dist/index.js

## What the patch changes

`infinite-canvas-1.0.0-collwe-runtime.patch` adds two things the host
cannot live without, and nothing else.

1. **Conditional project writes.** The upstream project storage has no
   compare-and-swap: `PUT /api/storage/projects/:key` overwrites whatever is
   there. The canvas UI saves the project document on every edit, so a host
   tool writing nodes at the same time would silently drop one of the two
   writes. The patch lets a writer pass `expectedUpdatedAt`; the storage
   compares it against the stored document inside the same committed write and
   raises `STORAGE_CONFLICT` (HTTP 409) when the document moved on. A
   conflicting write fails loudly instead of overwriting.

2. **Instance identity.** `GET /health` and `GET /config` now report the
   `COLLWE_CANVAS_INSTANCE_ID` the launcher handed to the process, plus the
   `features.conditionalProjectWrite` flag. The host uses the instance id to
   prove that a request reached the instance it started and not another
   service that happens to answer on the same port.

## How to apply it

The script in `scripts/infinite-canvas-patch.sh` applies, checks and reverts
the patch. It needs only a POSIX shell and `git apply` (or `patch`).

    scripts/infinite-canvas-patch.sh check    # is the installed copy patched?
    scripts/infinite-canvas-patch.sh apply    # apply it to the installed copy
    scripts/infinite-canvas-patch.sh revert   # restore the pristine upstream

The vendor directory defaults to `$DSH_HOME/vendor/infinite-canvas`; pass a
different path as the first argument. `apply` refuses to touch a copy whose
digest is neither the pristine one nor the patched one, so a drifted upstream
is reported instead of being rewritten.

Apply the patch right after installing the package, before starting the host:
the host refuses to write canvas nodes while the upstream cannot do a
conditional write, and says so in the runtime status.
