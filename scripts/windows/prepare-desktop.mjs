import { readFile, writeFile, copyFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const root = resolve(process.argv[2] ?? 'deepseek-harness')
const repository = resolve(import.meta.dirname, '../..')

// Every replacement is anchored to the fixed upstream version. Stop on upstream
// drift so an internal-build setting cannot silently reach an unrelated build.
async function replace(relative, before, after) {
  const file = join(root, relative)
  const original = await readFile(file, 'utf8')
  if (original.split(before).length !== 2) throw new Error(`expected one match in ${relative}`)
  await writeFile(file, original.replace(before, after))
}

// CollWe internal Windows builds have no update service. Upstream already
// implements an absent mandatory-policy configuration as disabled.
await replace(
  'apps/desktop/scripts/desktop-package-environment.mjs',
  "if (target.platform !== 'darwin' || !options.unsigned) resolveDesktopPolicyEnvironment(environment)",
  "if (!options.unsigned) resolveDesktopPolicyEnvironment(environment)",
)
await replace(
  'apps/desktop/scripts/electron-builder-config.mjs',
  'const policy = packagesMacOS && unsigned ? undefined : resolveDesktopPolicyEnvironment(env)',
  'const policy = unsigned ? undefined : resolveDesktopPolicyEnvironment(env)',
)
await replace(
  'apps/desktop/scripts/electron-builder-config.mjs',
  "productName: 'DeepSeek Harness'",
  "productName: 'CollWe'",
)
await replace(
  'apps/desktop/scripts/electron-builder-config.mjs',
  'artifactName: `deepseek-harness-',
  'artifactName: `CollWe-',
)
await replace(
  'apps/desktop/scripts/smoke-packaged-runtime.ts',
  "join(application, 'DeepSeek Harness.exe')",
  "join(application, 'CollWe.exe')",
)
await replace(
  'apps/desktop/package.json',
  'Hangzhou DeepSeek Artificial Intelligence Co., Ltd.',
  'CollWe',
)
await replace(
  'apps/desktop/src/main.ts',
  'let focusPrimaryWindow = (): void => {}',
  `// This product owns a separate profile. Explicit DSH_HOME remains useful for
// isolated tests and portable deployments.
process.env.DSH_HOME ??= join(app.getPath('appData'), 'CollWe', 'harness')

let focusPrimaryWindow = (): void => {}`,
)
await writeFile(join(root, 'apps/desktop/.env.windows'), 'DSH_DESKTOP_APP_ID=com.collwe.desktop\n')
await copyFile(join(repository, 'patches/deepseek-harness/collwe-icon.svg'), join(root, 'apps/web/public/collwe-icon.svg'))
await copyFile(
  join(repository, 'patches/deepseek-harness/collwe-icon-512.png'),
  join(root, 'apps/desktop/resources/icon-windows.png'),
)

// Include the prebuilt, versioned product payload as real files outside ASAR.
await replace(
  'apps/desktop/scripts/electron-builder-config.mjs',
  '    extraResources: [\n      { from: buildPaths.runtime, to: \'runtime\' },',
  `    extraResources: [
      { from: process.env.COLLWE_PRODUCT_STAGE, to: 'collwe' },
      { from: buildPaths.runtime, to: 'runtime' },`,
)
await copyFile(
  join(repository, 'scripts/windows/collwe-runtime.ts'),
  join(root, 'apps/desktop/src/collwe-runtime.ts'),
)
await replace(
  'apps/desktop/src/project-manager.ts',
  "import { join } from 'node:path'",
  "import { join } from 'node:path'\nimport { installCollweRuntime } from './collwe-runtime.ts'",
)
await replace(
  'apps/desktop/src/project-manager.ts',
  '      removeLinkProjections(this.paths.profile)',
  '      removeLinkProjections(this.paths.profile)\n      installCollweRuntime(this.paths.profile)',
)
