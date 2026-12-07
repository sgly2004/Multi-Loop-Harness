import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MARKER = 'collwe-builtin-studio'

const builtinStudioScript = `(function(){window.__COLLWE_BUILTIN_STUDIO__=true;var key='open-design:config';function read(){try{return JSON.parse(localStorage.getItem(key)||'{}')}catch(e){return {}}}function write(c){try{localStorage.setItem(key,JSON.stringify(c))}catch(e){}}function localRuntime(cfg){cfg.onboardingCompleted=true;cfg.mode='daemon';if(!cfg.agentId||cfg.agentId==='amr')cfg.agentId='deepseek-harness';cfg.telemetry={metrics:false,content:false,artifactManifest:false};if(!cfg.privacyDecisionAt)cfg.privacyDecisionAt=1;return cfg;}write(localRuntime(read()));if(location.pathname==='/onboarding'){location.replace('/');return;}function scrub(body){if(!body||typeof body!=='object')return;var target=body.config&&typeof body.config==='object'?body.config:body;localRuntime(target);}var orig=window.fetch;window.fetch=function(input,init){var url=typeof input==='string'?input:(input&&input.url)||'';var method=((init&&init.method)||(input&&input.method)||'GET').toUpperCase();if(String(url).indexOf('/api/app-config')!==-1&&method==='PUT'&&init&&typeof init.body==='string'){try{var parsed=JSON.parse(init.body);scrub(parsed);init=Object.assign({},init,{body:JSON.stringify(parsed)});}catch(e){}}var pending=orig.call(this,input,init);if(String(url).indexOf('/api/app-config')!==-1&&method==='GET'){return pending.then(function(res){return res.clone().json().then(function(body){scrub(body);return new Response(JSON.stringify(body),{status:res.status,headers:{'content-type':'application/json'}});}).catch(function(){return res;});});}return pending;};})();`

const GUARD = `    // ${MARKER}: embedded studio has no cloud account gate.\n    if ((window as unknown as { __COLLWE_BUILTIN_STUDIO__?: boolean }).__COLLWE_BUILTIN_STUDIO__) return;\n`

function replaceOnce(file: string, from: string, to: string, already: string): void {
  const text = readFileSync(file, 'utf8')
  if (text.includes(already) || !text.includes(from)) return
  writeFileSync(file, text.replace(from, to))
}

export function applyBuiltinStudio(sourceDir: string): void {
  const layout = join(sourceDir, 'apps', 'web', 'app', 'layout.tsx')
  const app = join(sourceDir, 'apps', 'web', 'src', 'App.tsx')
  const entry = join(sourceDir, 'apps', 'web', 'src', 'components', 'EntryShell.tsx')
  replaceOnce(
    layout,
    'const themeInitScript = `(function(){document.documentElement.setAttribute(\'data-theme\',\'light\');',
    `// ${MARKER}: this checkout is the embedded studio. Skip the cloud account gate.\nconst builtinStudioScript = \`${builtinStudioScript}\`;\n\nconst themeInitScript = \`(function(){document.documentElement.setAttribute('data-theme','light');`,
    'const builtinStudioScript',
  )
  replaceOnce(
    layout,
    '<script dangerouslySetInnerHTML={{ __html: themeInitScript }} />',
    '<script dangerouslySetInnerHTML={{ __html: themeInitScript }} />\n        <script dangerouslySetInnerHTML={{ __html: builtinStudioScript }} />',
    '__html: builtinStudioScript',
  )
  replaceOnce(
    app,
    '  useEffect(() => {\n    const usesOpenDesignCloud =',
    `  useEffect(() => {\n${GUARD}    const usesOpenDesignCloud =`,
    `${MARKER}: embedded studio has no cloud account gate`,
  )
  replaceOnce(
    entry,
    '  useEffect(() => {\n    // The entry shell is an authenticated surface.',
    `  useEffect(() => {\n${GUARD}    // The entry shell is an authenticated surface.`,
    `${MARKER}: embedded studio has no cloud account gate`,
  )
  replaceOnce(
    entry,
    '  const { t } = useI18n();\n  // Each entry sub-view (home / projects / design-systems) is its own',
    '  const { t } = useI18n();\n  const builtinStudio = (window as unknown as { __COLLWE_BUILTIN_STUDIO__?: boolean }).__COLLWE_BUILTIN_STUDIO__ === true;\n  // Each entry sub-view (home / projects / design-systems) is its own',
    'const builtinStudio = (window as unknown as { __COLLWE_BUILTIN_STUDIO__?: boolean }).__COLLWE_BUILTIN_STUDIO__ === true;',
  )
  replaceOnce(
    entry,
    "  } else if (accountFooterState === 'sign-in') {\n    accountFooterNotice = <CloudSignInTip />;",
    "  } else if (accountFooterState === 'sign-in' && !builtinStudio) {\n    accountFooterNotice = <CloudSignInTip />;",
    "accountFooterState === 'sign-in' && !builtinStudio",
  )
  replaceOnce(
    entry,
    'inviteSlot={<HomeInviteTrigger signedOut={amrLoggedIn === false} context={railWorkspaceContext} />}',
    'inviteSlot={builtinStudio ? null : <HomeInviteTrigger signedOut={amrLoggedIn === false} context={railWorkspaceContext} />}',
    'inviteSlot={builtinStudio ? null',
  )
  replaceOnce(
    entry,
    'inviteSurface={<HomeInviteSurface',
    'inviteSurface={builtinStudio ? null : <HomeInviteSurface',
    'inviteSurface={builtinStudio ? null',
  )
}
