# E4 mechanical results

Status: one authorized BUPT DeepSeek V4 Flash model completed 24 of 48 planned cells (four conditions × six tasks). The remaining 24 cells require a second authorized model and are unrun; see `ledger.json`. No new model calls were made for this note.

Each cell below is provider-reported **total tokens / elapsed seconds** for its latest completed attempt. Totals sum all model requests in that attempt, including repeated context; elapsed time includes tool handling and any pacing. The initial preflight and first successful trials ran before pacing was introduced, so elapsed values are not controlled latency comparisons. Failed attempts are excluded from this table; their reported usage, when available, remains in the original JSONL.

| Task | P0 | P1 | P2 | P3 |
| --- | ---: | ---: | ---: | ---: |
| sales | 2,629 / 4.595 | 5,357 / 6.923 | 5,395 / 6.219 | 2,880 / 12.017 |
| inventory | 2,993 / 12.310 | 4,747 / 7.068 | 6,621 / 18.320 | 2,291 / 9.053 |
| logs | 2,611 / 12.032 | 4,416 / 15.152 | 5,456 / 15.824 | 2,856 / 3.706 |
| grades | 2,619 / 11.976 | 4,282 / 15.228 | 5,266 / 19.079 | 2,095 / 9.065 |
| schedule | 2,863 / 12.086 | 5,826 / 17.753 | 6,058 / 18.095 | 3,050 / 11.020 |
| dedupe | 2,747 / 11.962 | 5,582 / 17.638 | 6,340 / 17.994 | 2,992 / 12.054 |

Production and exact final delivery each passed 6/6 per arm. Protocol traces passed P0 0/6, P1 6/6, P2 6/6 and P3 6/6. P1 explicitly described the procedure as optional, but all six executions followed it; it therefore did not provide a noncompliant control. P3 progress was written by the controller, so its protocol score reflects that external mechanism. Each cell has one successful observation and the tasks reached a production ceiling; these data offer no rationale for expanding the same task set or for claiming a performance improvement.

P1 and P2 use the same protocol text, prefixed respectively by “Optional procedure:” and “Required procedure:”. For the sales prompt each has 480 characters and the provider reported 516 input tokens on its initial request, including system message and tool definitions. This is an observed match for that request, not a tokenizer-wide proof of matching across every task or later turn. The P0 sales prompt has 213 characters and 459 initial input tokens; P3 has 300 characters and 475 initial input tokens.

The completed attempts total 97,972 provider-reported tokens. The route was authorized as free for this study; this note makes no independent billing verification or inferred monetary-cost claim. Three initial attempts received 429 errors and remain in the 27-row JSONL and their original run directories; subsequent separately stored attempts completed those cells. A 30-request user limit was observed in a later response header without a reset-window header, after which requests were spaced by at least three seconds. See `results.jsonl` and `runs/` for per-call usage, prompts, tool outputs and timestamps.
