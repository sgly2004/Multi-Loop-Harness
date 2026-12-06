# Handoff E2 protocol (experimental, opt-in)

`handoff.ts` is an adapter-driven trial protocol, not a CLI and not a production DSH adapter. Import and call `runTrial` explicitly from a trusted isolated experiment host. Nothing here changes the normal long-term runtime. A real experiment still needs an adapter that provisions a separate DSH home, workspace and longterm database for each trial; implements native DSH execution with the existing role permissions and `longterm_submit`; reads the committed submission from that trial's database; and calls the ordinary independent reviewer. Never point it at a live goal, live session, or production workspace. Adapter implementations must prevent side effects outside the clone and supply auditable clone proof. The callbacks are a trust boundary: this protocol by itself does not enforce isolation or prove authenticity.

Freeze only observed contract, file bytes/list, progress and actual ordered session history; provide source, capture time and hash. Preserve native session state separately. Verify that a native session was really restored before reporting A or B as replayable. A prompt containing copied messages is not a native session. C uses full actual history; D uses actual compact contract/files/progress; E uses D plus an explicitly authorized stronger route and otherwise records `unavailable`; F uses a verified existing JSON candidate and the ordinary store contract check. `extractAndSubmitVerified` verifies workspace, exact candidate SHA-256, executor identity, attempt state, epoch and contract through `LongTermStore.submit`; the adapter must still invoke the independent reviewer. It must not synthesize a candidate or create evidence.

Each invocation creates a UUID directory with `raw.json` plus an `index.jsonl` entry under the specified output directory. Keep raw records and frozen inputs private: they can contain sensitive conversation content. A `completed` trial means the review callback returned; inspect the stored review verdict separately. `not_replayable`, `unavailable`, `no_submission`, and `failed` are outcomes, not successes. Fixture tests validate protocol behavior only; they do not establish production session restoration or a real-world success rate.

Run protocol checks with:

```sh
node --test --experimental-strip-types plugins/longterm/test/handoff-experiment.test.ts
```
