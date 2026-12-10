/**
 * The upstream CLI stores its MCP configuration under os.homedir(), even when
 * --data-dir is provided. Keep that CLI state beside this Canvas instance's
 * data so starting CollWe cannot overwrite another Canvas installation.
 */
import os from 'node:os'
import { syncBuiltinESMExports } from 'node:module'

const canvasHome = process.env.COLLWE_CANVAS_HOME
if (!canvasHome) throw new Error('COLLWE_CANVAS_HOME is required')
os.homedir = () => canvasHome
syncBuiltinESMExports()
