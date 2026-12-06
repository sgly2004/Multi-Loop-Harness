(() => {
window.__ModuleLoader__.load({
  id: '@local/dsh-wayfinder',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const phases = [
      ['ready', 'Ready'],
      ['executing', 'Executing'],
      ['revising', 'Revising'],
      ['reviewing', 'Reviewing'],
      ['blocked', 'Blocked'],
      ['accepted', 'Accepted'],
      ['cancelled', 'Cancelled'],
      ['backlog', 'Backlog'],
    ]
    let openSession = function () {}
    let openSchedule = function () {}
    let openFile = function () {}
    function sessionLink(h, id, label) {
      if (!id || String(id).indexOf(':') >= 0) return h('span', null, label || id || '未建立')
      return h('button', { type: 'button', style: linkButton, onClick: () => openSession(id) }, label || id)
    }
    function fileAddress(sessionId, path) {
      const encoded = String(path).replace(/\\/g, '/').split('/').map(part => encodeURIComponent(part).replace(/%3A/gi, ':')).join('/')
      return 'dsh-resource://file/session/' + encodeURIComponent(sessionId).replace(/%3A/gi, ':') + '/' + encoded
    }
    function Icon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 6, cy: 16, r: 1.7, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 18, cy: 8, r: 1.7, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M8 15.2L16 9', stroke: 'currentColor', strokeWidth: 1.6 }))
    }
    function Page() {
      const [board, setBoard] = React.useState(null)
      const [error, setError] = React.useState('')
      const [goalId, setGoalId] = React.useState('')
      const [tab, setTab] = React.useState('overview')
      const [taskId, setTaskId] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [kind, setKind] = React.useState('')
      const [quick, setQuick] = React.useState('')
      const [layout, setLayout] = React.useState('list')
      const [title, setTitle] = React.useState('')
      const [goalText, setGoalText] = React.useState('')
      React.useEffect(() => {
        let stop = false
        const load = () => {
          const url = goalId ? '/api/longterm/board?id=' + encodeURIComponent(goalId) : '/api/longterm/board'
          fetch(url, { credentials: 'same-origin' }).then(response => {
            if (!response.ok) throw new Error('Long term 读取失败 ' + response.status)
            return response.json()
          }).then(body => { if (!stop) { setBoard(body); setError('') } })
            .catch(reason => { if (!stop) setError(String(reason.message || reason)) })
        }
        load()
        const timer = setInterval(load, 2000)
        return () => { stop = true; clearInterval(timer) }
      }, [goalId])
      const goal = board && board.goal
      const tasks = goal ? goal.tasks : []
      const current = tasks.find(task => task.id === taskId) || null
      function post(path, body) {
        return fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
          .then(response => response.json())
      }
      if (!goal) {
        return h('div', { style: page }, [
          h('h1', { style: titleStyle }, 'Long term'),
          error ? h('p', null, error) : null,
          h('p', { style: meta }, '创建一个目标。之后由 Agent 自己探索、派发、验收和改路线。'),
          h('input', { 'aria-label': '标题', placeholder: '标题', value: title, onChange: event => setTitle(event.target.value), style: field }),
          h('textarea', { 'aria-label': '目标', placeholder: '只写目标，不写任务清单', value: goalText, onChange: event => setGoalText(event.target.value), style: { ...field, minHeight: '88px' } }),
          h('button', { type: 'button', style: button, onClick: () => post('/api/longterm/goals', { title, goal: goalText, workspace: '' }).then(body => { if (body.error) setError(body.error); else if (body.id) setGoalId(body.id) }) }, '创建并查看'),
        ])
      }
      const visible = tasks.filter(task => {
        if (kind && task.kind !== kind) return false
        if (quick === 'frontier' && !(goal.frontier || []).some(item => item.id === task.id)) return false
        if (quick === 'blocked' && task.phase !== 'blocked') return false
        const text = query.trim().toLowerCase()
        if (!text) return true
        return (task.identifier + ' ' + task.title).toLowerCase().includes(text)
      })
      return h('div', { style: page }, [
        h('header', { style: header }, [
          h('div', null, [
            h('div', { style: meta }, 'Long term'),
            h('h1', { style: titleStyle }, goal.title),
            h('div', { style: meta }, goal.status + ' · ' + goal.ownerSessionId + ' · 模型 ' + (goal.modelCalls ?? '未记录') + '/' + (goal.budget ? goal.budget.maxModelCalls : '未记录')),
            h('div', { style: meta }, [
              'DSH ', sessionLink(h, goal.dshSessionId, goal.dshSessionId || '会话未建立'),
              ' · ', goal.dshJobId ? sessionLink(h, goal.dshSessionId, '作业 ' + goal.dshJobId) : '作业未建立',
              ' · ', goal.dshScheduleId ? h('button', { type: 'button', style: linkButton, onClick: () => openSchedule() }, '日程 ' + goal.dshScheduleId) : '日程未建立',
            ]),
          ]),
          h('div', { style: { display: 'flex', gap: '8px' } }, [
            h('select', { 'aria-label': '目标', value: goal.id, onChange: event => setGoalId(event.target.value), style: field }, (board.goals || []).map(item => h('option', { key: item.id, value: item.id }, item.id + ' ' + item.status))),
            h('button', { type: 'button', style: button, onClick: () => post('/api/longterm/run', { id: goal.id }) }, '启动'),
            h('button', { type: 'button', style: button, onClick: () => post('/api/longterm/stop', { id: goal.id }) }, '停止'),
          ]),
        ]),
        h('nav', { style: tabs }, ['overview', 'issues', 'milestones', 'runs'].map(name => h('button', {
          key: name, type: 'button', onClick: () => { setTab(name); setTaskId('') },
          style: { ...tabButton, fontWeight: tab === name ? 700 : 500 },
        }, { overview: 'Overview', issues: 'Issues', milestones: 'Milestones', runs: 'Runs' }[name]))),
        error ? h('p', null, error) : null,
        current ? detail(h, current, tasks, setTaskId, goal.dshSessionId) : tab === 'overview' ? overview(h, goal, task => { setTab('issues'); setTaskId(task.id) }) : tab === 'issues' ? issues(h, visible, tasks.length, { query, setQuery, kind, setKind, quick, setQuick, layout, setLayout }, setTaskId) : tab === 'milestones' ? milestones(h, goal) : runs(h, goal),
      ])
    }
    function sessionRow(id, row, workspace, archived, pinned) {
      const title = String(row.title || '').trim()
      const display = String(row.displayTitle || '').trim()
      const blank = Boolean(row.blank)
      return {
        id: String(id),
        title: title || (!blank && display && display !== String(id) ? display : ''),
        cwd: row.cwd || workspace.path || '',
        updatedAt: row.updatedAt || 0,
        pinned: pinned.has(id),
        running: Boolean(row.running),
        blank,
        origin: row.origin || '',
        archived: archived.has(id),
      }
    }
    function sessionBrowser(ctx) {
      const workspaces = ctx.workspaces.list.getSnapshot()
      const sessions = ctx.sessions.list.getSnapshot()
      const archived = new Set(workspaces.archivedSessionIds || [])
      const pinned = new Set(workspaces.pinnedSessionIds || [])
      const items = (workspaces.items || []).map(workspace => {
        const rows = []
        let newestBlank = null
        for (const id of workspace.sessionIds || []) {
          const row = sessions.byId[id]
          if (!row) continue
          const item = sessionRow(id, row, workspace, archived, pinned)
          if (item.blank) {
            if (!newestBlank || item.updatedAt >= newestBlank.updatedAt) newestBlank = item
            continue
          }
          rows.push(item)
        }
        if (newestBlank) rows.unshift(newestBlank)
        const pinnedRows = rows.filter(row => row.pinned && !row.archived)
        const rest = rows.filter(row => !row.pinned || row.archived)
        return {
          id: String(workspace.workspaceId),
          title: workspace.title || '',
          path: workspace.path || '',
          sessions: pinnedRows.concat(rest),
        }
      })
      return { items }
    }
    function releaseRetain(retain) {
      if (typeof retain === 'function') retain()
    }
    async function renameSession(ctx, id, title) {
      const retain = ctx.sessions.retain(id, { source: 'mainView', facets: { conversation: true } })
      try {
        const binding = ctx.sessions.binding(id)
        if (!binding || !binding.session || !binding.session.rename) throw new Error('这个会话还不能重命名')
        const result = await binding.session.rename(title)
        if (result && result.ok === false) throw new Error(result.error && result.error.message || '重命名失败')
      } finally {
        releaseRetain(retain)
      }
    }
    function safeSlot(renderSlot, key, props, options) {
      try {
        return renderSlot(key, props || {}, options)
      } catch (error) {
        return h('p', { style: { padding: 24 } }, '这一块视图没有接上：' + (error && error.message || error))
      }
    }
    class ShellBoundary extends React.Component {
      constructor(props) {
        super(props)
        this.state = { error: '' }
      }
      static getDerivedStateFromError(error) {
        return { error: error && error.message || String(error) }
      }
      render() {
        if (this.state.error) return h('p', { style: { padding: 24 } }, '页面渲染失败：' + this.state.error)
        return this.props.children
      }
    }
    function PresentationMount() {
      const [mod, setMod] = React.useState(null)
      const [failure, setFailure] = React.useState('')
      React.useEffect(() => {
        let stop = false
        if (!window.process) window.process = { env: { NODE_ENV: 'production' }, browser: true, cwd: () => '/', versions: { node: '22.0.0' }, nextTick: fn => queueMicrotask(fn) }
        if (!window.global) window.global = window
        import('/api/mlh/mount.js').then(loaded => {
          if (!stop) setMod(loaded)
        }).catch(reason => {
          if (!stop) setFailure(reason instanceof Error ? reason.message : String(reason))
        })
        return () => { stop = true }
      }, [])
      if (failure) return h('p', { style: { padding: 24 } }, '客户端脚本没有加载：' + failure)
      if (!mod) return h('p', { style: { padding: 24 } }, '正在加载客户端')
      if (!mod.HarnessClient) return h('p', { style: { padding: 24 } }, '客户端脚本没有导出 HarnessClient')
      return h('div', { style: { display: 'flex', flex: '1 1 auto', width: '100%', height: '100%', minWidth: 0, minHeight: 0 } }, h(mod.HarnessClient))
    }
    function installShell(ctx) {
      document.documentElement.dataset.mlhProduct = 'true'
      if (!document.querySelector('link[data-mlh-client]')) {
        const link = document.createElement('link')
        link.rel = 'stylesheet'
        link.href = '/api/mlh/presentation.css'
        link.dataset.mlhClient = '1'
        document.head.appendChild(link)
      }
      ctx.slots.register({
        name: 'root',
        priority: -1,
        children: {
          sidebar: { kind: 'single', scope: 'root' },
          main: { kind: 'keyed', scope: 'root' },
          rightbar: { kind: 'single', scope: 'root' },
          'shell.bottom': { kind: 'single', scope: 'root' },
          'shell.overlay': { kind: 'list', scope: 'root' },
          'shell.leading': { kind: 'single', scope: 'root' },
        },
      }, function ProductShell({ renderSlot, renderFactorySlot }) {
        window.__MLH_REQUIRE__ = require
        window.__MLH_HOST__ = {
          openSession(id) { ctx.uiWorkspace.openSession(id) },
          createSession(workspaceId) {
            return new Promise((resolve, reject) => {
              try {
                Promise.resolve(ctx.uiWorkspace.openWorkspace(workspaceId, id => resolve(id))).catch(reject)
              } catch (error) {
                reject(error)
              }
            })
          },
          sessionBrowser() { return sessionBrowser(ctx) },
          subscribeSessions(listener) {
            const stopSessions = ctx.sessions.list.subscribe(listener)
            const stopWorkspaces = ctx.workspaces.list.subscribe(listener)
            return () => { stopSessions(); stopWorkspaces() }
          },
          pinSession(id) { return ctx.uiWorkspace.pinSession(id) },
          unpinSession(id) { return ctx.uiWorkspace.unpinSession(id) },
          archiveSession(id) { return ctx.uiWorkspace.archiveSession(id) },
          unarchiveSession(id) { return ctx.uiWorkspace.unarchiveSession(id) },
          renameSession(id, title) { return renameSession(ctx, id, title) },
          stopSession(id) {
            const scoped = ctx.sessions && ctx.sessions.scope ? ctx.sessions.scope(id) : null
            const conversation = scoped && scoped.get ? scoped.get('conversation') : null
            if (!conversation || !conversation.cancel) return Promise.reject(new Error('这个会话没有可停止的对话'))
            return conversation.cancel().then(() => ({ stopped: true, detail: '已停止当前回合，会话还在。' }))
          },
          continueSession(id) {
            const scoped = ctx.sessions && ctx.sessions.scope ? ctx.sessions.scope(id) : null
            const conversation = scoped && scoped.get ? scoped.get('conversation') : null
            if (!conversation || !conversation.send) return Promise.reject(new Error('这个会话不能继续'))
            return conversation.send('继续刚才停下的工作。沿用这个会话已有的上下文，不要新开会话。').then(() => ({ continued: true, detail: '已在原会话发送继续。' }))
          },
          renderSettings(id) {
            if (!renderFactorySlot) return h('p', { className: 'p-6 text-sm' }, '当前宿主没有设置工厂。')
            try {
              return renderFactorySlot('settings.section.view', { id, close() {} })
            } catch (error) {
              return h('p', { className: 'p-6 text-sm' }, '原生设置没有接上：' + (error && error.message || error))
            }
          },
          revealPath(path) {
            return fetch('/api/dsh/reveal', {
              method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ path }),
            }).then(async response => {
              const body = await response.json().catch(() => ({}))
              if (!response.ok) throw new Error(body.error || '无法打开文件夹')
              return body
            })
          },
          layoutSnapshot() {
            return ctx.layout && ctx.layout.geometry ? ctx.layout.geometry.getSnapshot() : null
          },
          subscribeLayout(listener) {
            if (!ctx.layout || !ctx.layout.geometry) return () => {}
            return ctx.layout.geometry.subscribe(listener)
          },
          setRightbarWidth(px) {
            if (ctx.layout && ctx.layout.setRightbarWidth) ctx.layout.setRightbarWidth(px)
          },
          renderMain(name, props, options) { return safeSlot(renderSlot, name, props, options) },
          renderPanel(id) { return safeSlot(renderSlot, 'main', {}, { entryKey: id }) },
          mountSlot(container, key, props, options) {
            const ReactDOM = require('react-dom/client')
            const entries = ctx.slots.entriesOfSlot(key)
            const only = options && options.only
            const entry = only
              ? entries.find(item => String((item.options && (item.options.id || item.options.key)) || '') === only)
              : entries[0]
            const root = ReactDOM.createRoot(container)
            root.render(entry && entry.component ? h(entry.component, props || {}) : null)
            return () => root.unmount()
          },
          renderRightbar(props) { return safeSlot(renderSlot, 'rightbar', props) },
          renderOverlay() { return safeSlot(renderSlot, 'shell.overlay', {}) },
          renderBottom() { return safeSlot(renderSlot, 'shell.bottom', {}) },
          renderLeading() { return safeSlot(renderSlot, 'shell.leading', {}) },
        }
        return h('div', {
          'data-mlh-product-shell': 'true',
          style: { position: 'fixed', inset: 0, zIndex: 2, display: 'flex', flexDirection: 'column', width: '100vw', height: '100vh', minWidth: 0, minHeight: 0, background: 'Canvas' },
        }, [
          h(ShellBoundary, null, h(PresentationMount)),
          h('div', { 'data-shell-overlay': 'true', style: { position: 'absolute', inset: 0, zIndex: 40, pointerEvents: 'none' } }, safeSlot(renderSlot, 'shell.overlay', {})),
          h('div', { 'data-shell-bottom': 'true', style: { position: 'relative', zIndex: 25, flex: '0 0 auto' } }, safeSlot(renderSlot, 'shell.bottom', {})),
        ])
      })
    }
    return {
      inject: ['slots', 'uiWorkspace', 'sessions', 'workspaces', 'layout', 'sidebarRight'],
      apply(ctx) {
        let cachedPanels = []
        let cachedKey = ''
        function pluginPanels() {
          let panels = []
          let mains = []
          try { panels = ctx.slots.entriesOfSlot('sidebar.panellist') } catch (error) { panels = [] }
          try { mains = ctx.slots.entries('main') } catch (error) { mains = [] }
          const mainKeys = new Set(mains.map(entry => entry.options && entry.options.key).filter(Boolean))
          const next = panels.map(entry => {
            const options = entry.options || {}
            const id = String(options.id || '')
            let label = id
            try { label = String(typeof options.label === 'function' ? options.label() : (options.label || id)) } catch (error) { label = id }
            return { id, label, order: Number(options.order || 0), hasMain: mainKeys.has(id) }
          }).filter(item => item.id && item.hasMain).sort((left, right) => left.order - right.order || left.id.localeCompare(right.id))
          const key = next.map(item => `${item.id}\u0000${item.label}\u0000${item.order}`).join('\n')
          if (key === cachedKey) return cachedPanels
          cachedPanels = next
          cachedKey = key
          return cachedPanels
        }
        window.__MLH_PLUGIN_PANELS__ = {
          snapshot: pluginPanels,
          subscribe(listener) {
            const stopPanels = ctx.slots.subscribe('sidebar.panellist', listener)
            const stopMain = ctx.slots.subscribe('main', listener)
            return () => { stopPanels(); stopMain() }
          },
        }
        openSession = id => ctx.uiWorkspace.openSession(id)
        openSchedule = () => ctx.layout.selectPanel('schedules')
        openFile = (sessionId, path) => ctx.sidebarRight.openResource(fileAddress(sessionId, path))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-wayfinder' }, Page))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'dsh-wayfinder', order: 41, label: () => 'Long term',
        }, Icon))
        try {
          installShell(ctx)
        } catch (error) {
          console.error('产品壳没有接上根布局', error)
        }
      },
    }
    function overview(h, goal, openTask) {
      const latest = (goal.milestones || []).slice(-1)[0]
      return h('div', { style: split }, [
        h('section', null, [
          block(h, 'Destination', [h('p', null, goal.map.destination || goal.goal), h('p', { style: meta }, (goal.map.constraints || []).join(' · ') || '约束未记录')]),
          block(h, '最近汇报', latest ? [h('strong', null, latest.title), h('p', null, latest.report ? latest.report.body : '未记录')] : [h('p', { style: meta }, '还没有里程碑')]),
          block(h, 'Frontier（' + goal.frontier.length + '）', goal.frontier.length ? goal.frontier.map(task => h('button', { key: task.id, type: 'button', style: linkButton, onClick: () => openTask(task) }, task.title)) : [h('p', { style: meta }, '当前没有可执行任务')]),
          block(h, 'Decisions so far', (goal.map.decisions || []).length ? goal.map.decisions.map(item => {
            const task = (goal.tasks || []).find(row => row.id === item.taskId)
            const mark = task && task.routeValid === false ? ' · 已失效' : ''
            return h('p', { key: item.taskId }, item.title + '：' + item.answer + mark)
          }) : [h('p', { style: meta }, '还没有被证据改写的决策')]),
          block(h, '路线历史', (goal.decisionHistory || []).length ? goal.decisionHistory.map(item => h('p', { key: item.revision + item.taskId + item.answer, style: meta }, 'r' + item.revision + ' ' + item.title + '：' + item.answer + (item.superseded ? ' · 已被取代' : ''))) : [h('p', { style: meta }, '还没有旧决定')]),
          block(h, 'Not yet specified', (goal.map.fog || []).length ? goal.map.fog.map(item => h('p', { key: item }, item)) : [h('p', { style: meta }, '没有留下 Fog')]),
          h('p', { style: meta }, 'Out of scope：' + ((goal.map.outOfScope || []).join('、') || '未记录')),
        ]),
        h('aside', { style: side }, [
          block(h, '当前状态', [
            h('p', null, 'Owner: ' + goal.status),
            h('p', null, goal.wait ? '等待：' + goal.wait.reason : '等待：没有挂起的唤醒'),
          ]),
          block(h, '资源', [h('p', null, '剩余调用 ' + (goal.callsLeft ?? '未记录')), h('p', null, '并发上限 ' + (goal.budget ? goal.budget.concurrency : '未记录'))]),
          block(h, '里程碑', (goal.milestones || []).map(item => h('p', { key: item.id }, (item.status === 'reached' ? '✓ ' : '○ ') + item.title))),
          block(h, '计数', [h('p', null, '运行 ' + goal.counts.running + ' · 待验收 ' + goal.counts.reviewing + ' · 阻塞 ' + goal.counts.blocked)]),
        ]),
      ])
    }
    function issues(h, visible, total, filter, openTask) {
      const groups = phases.map(([phase, label]) => [phase, label, visible.filter(task => task.phase === phase)]).filter(([, , rows]) => rows.length)
      return h('div', null, [
        h('div', { style: tabs }, [
          h('input', { 'aria-label': '搜索任务', placeholder: '搜索任务', value: filter.query, onChange: event => filter.setQuery(event.target.value), style: field }),
          h('button', { type: 'button', style: button, onClick: () => filter.setQuick(filter.quick === 'frontier' ? '' : 'frontier') }, 'Frontier'),
          h('button', { type: 'button', style: button, onClick: () => filter.setQuick(filter.quick === 'blocked' ? '' : 'blocked') }, 'Blocked'),
          h('select', { 'aria-label': '类型', value: filter.kind, onChange: event => filter.setKind(event.target.value), style: field }, [h('option', { value: '' }, 'Type'), h('option', { value: 'decision' }, 'Decision'), h('option', { value: 'execution' }, 'Execution')]),
          h('button', { type: 'button', style: button, onClick: () => filter.setLayout(filter.layout === 'list' ? 'board' : 'list') }, filter.layout === 'list' ? 'Board' : 'List'),
          h('span', { style: meta }, '共 ' + total + '，当前 ' + visible.length),
        ]),
        visible.length === 0 ? h('p', { style: empty }, '没有任务。空列表来自权威查询，不是分页被截断。') : filter.layout === 'board'
          ? h('div', { style: boardGrid }, groups.map(([phase, label, rows]) => h('section', { key: phase }, [
            h('h2', { style: groupTitle }, label + ' (' + rows.length + ')'),
            rows.map(task => h('button', { key: task.id, type: 'button', style: card, onClick: () => openTask(task.id) }, [
              h('strong', null, task.title),
              h('div', { style: meta }, task.kind + ' · ' + task.attemptCount + '/' + task.attemptBudget + (task.blockers.length ? ' · 阻塞' : '')),
            ])),
          ])))
          : groups.map(([phase, label, rows]) => h('section', { key: phase }, [
            h('h2', { style: groupTitle }, label + ' (' + rows.length + ')'),
            rows.map(task => h('button', { key: task.id, type: 'button', style: rowButton, onClick: () => openTask(task.id) }, [
              h('span', { style: meta }, task.identifier),
              h('strong', null, task.title),
              h('span', null, task.kind),
              h('span', null, task.executor.role),
              h('span', null, task.attemptCount + '/' + task.attemptBudget),
              h('span', { style: meta }, (task.routeValid === false ? '已失效 · ' : '') + (task.blockers.map(item => item.identifier).join(', ') || '—')),
            ])),
          ])),
      ])
    }
    function milestones(h, goal) {
      const rows = goal.milestones || []
      if (!rows.length) return h('p', { style: empty }, '还没有汇报。里程碑不是任务计数，也不是审批。')
      return h('div', null, rows.map(item => h('article', { key: item.id, style: card }, [
        h('h2', { style: { fontSize: '15px' } }, item.title),
        h('p', { style: meta }, item.status + ' · ' + (item.notified ? '已入会话 ' + (item.delivery || '') : '未送达 ' + (item.delivery || '')) + ' · ' + item.criteria),
        h('p', { style: meta }, item.trace ? '轨迹 ' + (item.trace.fromSeq ?? item.trace.fromRun ?? '无') + '–' + (item.trace.toSeq ?? item.trace.toRun ?? '无') : '轨迹未记录'),
        h('p', null, item.report ? item.report.body : '报告未记录'),
      ])))
    }
    function runs(h, goal) {
      const rows = goal.runs || []
      if (!rows.length) return h('p', { style: empty }, '还没有运行。')
      return h('table', { style: { width: '100%', borderCollapse: 'collapse' } }, [
        h('thead', null, h('tr', null, ['角色', '任务', '模型', '状态', '会话', '轨迹', '错误'].map(label => h('th', { key: label, style: cell }, label)))),
        h('tbody', null, rows.map(run => h('tr', { key: run.id }, [
          h('td', { style: cell }, run.role),
          h('td', { style: cell }, run.taskId || 'owner'),
          h('td', { style: cell }, run.model),
          h('td', { style: cell }, run.state),
          h('td', { style: cell }, sessionLink(h, run.sessionId, run.sessionId)),
          h('td', { style: cell }, run.trace && run.trace.fromSeq ? run.trace.fromSeq + '–' + run.trace.toSeq : (run.trace && run.trace.unavailable) || '—'),
          h('td', { style: cell }, run.error || '—'),
        ]))),
      ])
    }
    function detail(h, task, tasks, select, sessionId) {
      return h('div', { style: split }, [
        h('article', null, [
          h('button', { type: 'button', style: linkButton, onClick: () => select('') }, '← Issues'),
          h('h1', { style: titleStyle }, task.identifier + ' · ' + task.title),
          h('p', null, task.objective),
          h('p', { style: meta }, task.rationale),
          block(h, 'Contract v' + task.contractVersion, [
            h('p', null, '产出：' + JSON.stringify(task.executor.outputContract)),
            h('p', null, '验收：' + (task.reviewer.acceptanceCriteria || []).join('；')),
          ]),
          block(h, 'Executor', [
            h('p', null, task.executor.role),
            h('p', null, task.executor.instruction),
            h('p', { style: meta }, 'Skills ' + JSON.stringify(task.executor.resolvedSkills || task.executor.skills) + ' · ' + task.executor.modelRoute),
          ]),
          block(h, 'Reviewer', [
            h('p', null, task.reviewer.role),
            h('p', null, task.reviewer.instruction),
            h('p', { style: meta }, 'Skills ' + (task.reviewer.skills || []).join(', ')),
          ]),
          block(h, 'Attempts', task.attempts.length ? task.attempts.map(attempt => h('div', { key: attempt.id, style: { marginBottom: '8px' } }, [
            h('div', null, ['#' + attempt.n + ' ' + attempt.role + ' · ' + attempt.status + ' · ', attempt.cursorChatId ? sessionLink(h, attempt.cursorChatId, attempt.role === 'reviewer' ? '打开评审会话' : '打开执行会话') : '会话还没建立']),
            h('div', { style: meta }, (task.reviews.find(review => review.sessionId === attempt.sessionId) || {}).verdict || ''),
          ])) : [h('p', { style: meta }, '还没有尝试')]),
          block(h, '产物', (task.artifacts || []).length ? task.artifacts.map(item => h('div', { key: item.path }, item.present && sessionId ? h('button', { type: 'button', style: linkButton, onClick: () => openFile(sessionId, item.path) }, item.name) : h('span', null, item.name + (item.present ? '' : ' · 不存在')))) : [h('p', { style: meta }, '合同没有工作区产物')]),
          block(h, 'Submissions', (task.submissions || []).map(item => h('pre', { key: item.id, style: meta }, JSON.stringify(item.body)))),
          block(h, 'Reviews', (task.reviews || []).map(item => h('div', { key: item.submissionId + item.verdict, style: { marginBottom: '8px' } }, [
            h('div', null, item.verdict + ' · ' + (item.score ?? '无分数')),
            h('div', { style: meta }, '缺陷：' + (item.defects || []).join('；')),
            h('div', { style: meta }, '证据：' + (item.evidence || []).join('；')),
            h('pre', { style: meta }, JSON.stringify(item.verification || [])),
          ]))),
          block(h, '依赖', [
            h('p', null, '上游：' + ((task.upstream && task.upstream.length) ? '' : (task.blockers || []).map(item => item.title).join('， '))),
            h('div', null, (task.upstream || []).map(item => h('button', { key: item.id, type: 'button', style: linkButton, onClick: () => select(item.id) }, item.identifier + ' ' + item.title + ' · ' + item.status))),
            h('div', null, (task.blocking || []).map(id => {
              const linked = tasks.find(item => item.id === id)
              return h('button', { key: id, type: 'button', style: linkButton, onClick: () => select(id) }, linked ? linked.identifier + ' ' + linked.title : id)
            })),
          ]),
          block(h, '最终评价', [h('p', null, task.evaluation ? task.evaluation.outcome + ' · ' + task.evaluation.contribution : '尚未终止，或评价为未记录')]),
          block(h, 'Activity', task.activity.length ? task.activity.map(item => h('p', { key: item.at + item.kind, style: meta }, item.kind + ' · ' + item.actor)) : [h('p', { style: meta }, '没有活动')]),
        ]),
        h('aside', { style: side }, [
          h('p', null, 'Status ' + task.phase + (task.routeValid === false ? ' · 已验收但当前路线不再采用' : '')),
          h('p', null, 'Kind ' + task.kind),
          h('p', null, 'Budget ' + task.attemptCount + '/' + task.attemptBudget),
          h('p', null, 'Blocked by ' + (task.blockers.map(item => item.title).join(', ') || '无')),
          h('p', { style: meta }, task.skillBlock ? '技能未加载：' + task.skillBlock : '技能已解析'),
        ]),
      ])
    }
    function block(h, title, children) {
      return h('section', { style: card }, [h('h2', { style: groupTitle }, title), ...children])
    }
  },
})

const page = { height: '100%', overflow: 'auto', padding: '16px 20px 32px', color: 'var(--dsw-alias-label-primary, inherit)', background: 'var(--dsw-alias-bg-layer-1, transparent)', font: '13px/1.45 ui-sans-serif, system-ui, sans-serif' }
const header = { display: 'flex', justifyContent: 'space-between', gap: '16px', alignItems: 'flex-start' }
const titleStyle = { fontSize: '18px', margin: '2px 0' }
const meta = { color: 'var(--dsw-alias-label-secondary, #6d6a64)', fontSize: '12px' }
const tabs = { display: 'flex', gap: '8px', alignItems: 'center', margin: '12px 0', flexWrap: 'wrap' }
const tabButton = { border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '6px 2px' }
const button = { border: '1px solid var(--dsw-alias-border-subtle, #d8d3ca)', background: 'transparent', color: 'inherit', borderRadius: '8px', padding: '6px 10px', cursor: 'pointer' }
const field = { border: '1px solid var(--dsw-alias-border-subtle, #d8d3ca)', background: 'transparent', color: 'inherit', borderRadius: '8px', padding: '6px 8px' }
const split = { display: 'grid', gridTemplateColumns: 'minmax(0, 2fr) minmax(220px, 1fr)', gap: '16px' }
const side = { position: 'sticky', top: '12px', alignSelf: 'start' }
const card = { border: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', borderRadius: '10px', padding: '12px', marginBottom: '10px', textAlign: 'left', color: 'inherit', background: 'transparent', width: '100%' }
const groupTitle = { fontSize: '12px', letterSpacing: '0.04em', margin: '0 0 8px' }
const rowButton = { display: 'grid', gridTemplateColumns: '72px minmax(0, 1.4fr) 90px 140px 50px 120px', gap: '8px', width: '100%', textAlign: 'left', border: 0, borderBottom: '1px solid var(--dsw-alias-border-subtle, #eee)', background: 'transparent', color: 'inherit', padding: '8px 0', cursor: 'pointer' }
const linkButton = { border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, display: 'block', textAlign: 'left' }
const boardGrid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }
const cell = { textAlign: 'left', padding: '6px', borderBottom: '1px solid var(--dsw-alias-border-subtle, #eee)', fontWeight: 500 }
const empty = { padding: '18px', border: '1px dashed var(--dsw-alias-border-subtle, #d8d3ca)', borderRadius: '10px' }
})()
