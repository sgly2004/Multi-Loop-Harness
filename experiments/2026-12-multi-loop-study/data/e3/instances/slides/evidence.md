# Incident review notes from actual LT-0020 and E1 audit

- LT-0020 emitted 58,162 task.failed events across 3 task IDs. 47,947 exhausted, 10,207 paused, 8 with no error field.
- A pre-fix regression test timed out waiting for the scheduler to idle. After a task state transition was added, the same fixture emitted one failure and idled.
- E1 inspected 40 failure attempts and 20 normal submission controls. 22 of 33 attempts recorded as exit_without_submission had an API error in the observed native trace.
- 8 of 20 submitted controls received PASS. 9 received REVISE, 2 received REJECT, 1 did not receive a review.
- One submission had three required empty files, illustrating why protocol acceptance and hash evidence are insufficient.
- All subsequent live comparisons are pinned to BUPT DeepSeek V4 Flash; no other model is authorized. No model-vs-model conclusion is supported.
- Evidence links: https://github.com/sgly2004/Multi-Loop-Harness/issues/33 and https://gist.github.com/sgly2004/61881c35b29f51e14ec1347b47cf9117
