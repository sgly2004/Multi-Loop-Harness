# Handoff E2 protocol (experimental, opt-in)

`handoff.ts` is an adapter-driven trial protocol, not a CLI and not a production DSH adapter. Import and call `runTrial` explicitly from a trusted isolated experiment host. Nothing here changes the normal long-term runtime. A real experiment still needs an adapter that provisions a separate DSH home, workspace and longterm database for each trial; implements native DSH execution with the existing role permissions and `longterm_submit`; reads the committed submission from that trial's database; and calls the ordinary independent reviewer. Never point it at a live goal, live session, or production workspace. Adapter implementations must prevent side effects outside the clone and supply auditable clone proof. The callbacks are a trust boundary: this protocol by itself does not enforce isolation or prove authenticity.

Freeze only observed contract, file bytes/list, progress and actual ordered session history; provide source, capture time and hash. Preserve native session state separately. Verify that a native session was really restored before reporting A or B as replayable. A prompt containing copied messages is not a native session. C uses full actual history; D uses actual compact contract/files/progress; E uses D plus an explicitly authorized stronger route and otherwise records `unavailable`; F uses a verified existing JSON candidate and the ordinary store contract check. `extractAndSubmitVerified` verifies workspace, exact candidate SHA-256, executor identity, attempt state, epoch and contract through `LongTermStore.submit`; the adapter must still invoke the independent reviewer. It must not synthesize a candidate or create evidence.

Each invocation creates a UUID directory with `raw.json` plus an `index.jsonl` entry under the specified output directory. Keep raw records and frozen inputs private: they can contain sensitive conversation content. A `completed` trial means the review callback returned; inspect the stored review verdict separately. `not_replayable`, `unavailable`, `no_submission`, and `failed` are outcomes, not successes. Fixture tests validate protocol behavior only; they do not establish production session restoration or a real-world success rate.

Run protocol checks with:

```sh
node --test --experimental-strip-types plugins/longterm/test/handoff-experiment.test.ts
```

## Native original-session hook

An isolated host can explicitly wrap `new DshRoleModel()` with `submissionRetry(model, store, 'A' | 'B')` before passing it to the existing engine. It retries at most once per attempt only after an executor returns without a recorded submission, reserves and charges an additional model call, and resumes the returned native child ID. The host applies a scoped read/glob/grep/`longterm_submit` allowlist before delivering the handoff and removes that mask afterward. Missing sessions fail closed; there is no replacement session or automatic replay. The normal runtime does not enable the wrapper. New-session C/D and semantic independent review still require a separately implemented production adapter.

## Offline E1 controls and checkpoint probe

`e1-controls.ts E1_DIR OUTPUT_DIR control-07 control-08 control-10` reconstructs fresh isolated attempts from E1's recorded bodies and matching historical artifact bytes, then uses `LongTermStore.submit` and a distinct reviewer session to check required fields, exact hashes and nonempty files. It is an offline engineering control, not recovery from an original pre-submission checkpoint or a semantic assessment. Original submitted records are not modified. The verifier deliberately rejects zero-byte artifacts even when their hash matches.

`checkpoint-probe.mjs DSH_ROOT LOG PROJECT_KEY SESSION_ID NEW_PROBE_ROOT` copies only the selected zstd session log to a new isolated `sdk-minimal` home and calls the native SDK `resumeSession` without sending a model turn. It uses an unreachable localhost provider and no real credentials. Its result records an actual restore response, not an assumption about session replay. Historical subagent sessions may require their original root session and additional state; do not treat a copied transcript as a restored session.
