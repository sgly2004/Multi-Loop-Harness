#!/usr/bin/env node
// Launch with `node --import tsx/esm` and cwd set to the harness checkout.
// Profile modules resolve from that cwd; the session workspace is captured
// only after this process enters the OpenDesign project.
import { pathToFileURL } from 'node:url'

const harness = process.env.OD_HARNESS
const project = process.env.OD_PROJECT_DIR
if (!harness || !project) {
  process.stderr.write('dsh-headless-project: OD_HARNESS and OD_PROJECT_DIR are required\n')
  process.exit(1)
}

process.chdir(harness)
await import(pathToFileURL(`${harness}/apps/cli/src/profile-boot.ts`).href)
process.chdir(project)
const { runCli } = await import(pathToFileURL(`${harness}/apps/cli/src/bin.ts`).href)
await runCli()
