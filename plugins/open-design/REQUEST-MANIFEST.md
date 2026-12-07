# OpenDesign request manifest

This copy is isolated from the original untracked plugin. The runtime command still launches a **fresh** headless DSH process per request; it does not implement native DSH session continuation. The protocol's resumed response represents replay of an existing OpenDesign conversation, not a restored native session.

For the first execution, the final positional argument passed to `dsh-headless-project.mjs` is exactly the daemon-supplied `command.prompt`, with `OD_PROJECT_DIR` set to `command.cwd`. This preserves the daemon's cold request as received, including its supplied system, template, design-system, and user-brief material.

For later executions using `resume_session_id`, the final positional argument contains: an instruction to inspect the live project directory as the authoritative current state; every previously successful prompt and returned assistant output in order; and the current daemon-supplied prompt. The actual current files are not embedded or snapshotted: the executor must read them. The saved replay state is under `DSH_HOME/open-design/data/dsh-replay`, scoped by a hash of the opaque session ID and checked against the project path. Missing or mismatched state produces `resume_rejected`; failed turns are not silently recorded as successful history.

The replay state contains the conversation text and should be protected as user data. Files are created mode 0600 and the containing directory mode 0700. Project files and daemon storage can change independently. After an unclean process termination a `.lock` file may remain and must be reviewed and removed before retrying; the code fails closed instead of risking concurrent writes. The replay may increase context size; it is not equivalent to native continuation and does not preserve hidden tool events or a full native session. It preserves no guarantees about instructions or state never supplied to the shim or visible on disk.

Each child receives a unique private temporary model patch. The local stub tests inspect the actual child argument, working-directory environment and patch before simulating the headless result; they exercise cold, hot, missing-state, and concurrent route isolation without contacting a model. Runtime credentials and live requests were not copied or used.

Verification: `node --experimental-strip-types --test test/cli.test.ts test/replay.test.mjs`.
