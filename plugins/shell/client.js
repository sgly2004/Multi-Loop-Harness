(() => {
const railCss = `#mlh-rail{position:fixed;z-index:80;left:0;top:0;bottom:0;width:74px;display:flex;flex-direction:column;gap:4px;align-items:center;padding:10px 0 12px;background:#f6f4ef;border-right:1px solid #e6e1d6;font:11px/1.2 -apple-system,BlinkMacSystemFont,sans-serif}
#mlh-rail button{width:62px;border:0;background:transparent;border-radius:12px;padding:8px 0 6px;color:#5c574e;display:flex;flex-direction:column;align-items:center;gap:4px;cursor:pointer}
#mlh-rail button svg{width:18px;height:18px}
#mlh-rail button.on{background:#e7f6ee;color:#167a45}
#mlh-rail .mlh-spacer{flex:1}`
const css = `
.mlh{min-height:100%;background:#f6f4ef;color:#1d1c19;font:14px/1.45 -apple-system,BlinkMacSystemFont,sans-serif}
.mlh-page{display:grid;grid-template-columns:260px 1fr;min-height:100vh}
.mlh-list{background:#f7f4ee;border-right:1px solid #e6e1d6;padding:16px 12px}
.mlh-detail{padding:16px 20px;overflow:auto}
.mlh-list-head,.mlh-bar{display:flex;justify-content:space-between;align-items:center;margin-bottom:12px}
.mlh-item,.mlh-sub{display:block;width:100%;text-align:left;border:0;background:transparent;border-radius:10px;padding:8px 10px;color:#3c3832}
.mlh-item.on{background:#fff;box-shadow:inset 0 0 0 1px #e6e1d6}
.mlh-sub{color:#8a8478;padding-left:18px}
.mlh-board{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;align-items:start}
.mlh-col{min-width:0}
.mlh-col-label{font-size:13px;color:#6b655c;margin-bottom:8px}
.mlh-id{font-size:12px;color:#8a8478}
.mlh-card,.mlh-sheet{display:block;width:100%;text-align:left;background:#fff;border:1px solid #ece7dc;border-radius:14px;padding:12px;margin:0 0 10px;overflow:hidden;word-break:break-word}
.mlh-col.ready .mlh-card{border-color:#d7e3f5}
.mlh-col.doing .mlh-card{border-color:#f3e2b8;background:#fffaf0}
.mlh-col.review .mlh-card{border-color:#ddd4f2}
.mlh-col.done .mlh-card{border-color:#d7eadf}
.mlh-primary{background:#1f8a4c;color:#fff;border:0;border-radius:999px;padding:8px 14px;white-space:nowrap}
.mlh-bar{padding-right:52px}
.mlh-muted{color:#8a8478}
.mlh-row{display:flex;gap:8px;align-items:center}
.mlh-split{display:grid;grid-template-columns:1.4fr .8fr;gap:16px}
.mlh-modal{position:fixed;z-index:60;left:50%;top:64px;transform:translateX(-50%);width:420px;max-height:calc(100vh - 96px);overflow:auto;background:#fff;border-radius:16px;padding:16px;box-shadow:0 12px 40px rgba(40,30,10,.18)}
.mlh-field{display:flex;flex-direction:column;gap:4px;margin-bottom:8px}
.mlh-field input,.mlh-field textarea{border:1px solid #e6e1d6;border-radius:10px;padding:8px}
.mlh-island{position:fixed;z-index:40;top:14px;right:18px;width:36px;height:36px;border-radius:12px;border:0;background:#1d1c19;color:#fff}
.mlh-overlay{position:fixed;inset:0;z-index:45}
.mlh-island-card{position:absolute;top:58px;right:18px;width:320px;background:#1d1c19;color:#f6f4ef;border-radius:18px;padding:14px}
.mlh-island-card textarea{width:100%;min-height:80px;border-radius:10px}
.mlh-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.mlh-timeline{display:flex;flex-direction:column}
@media (max-width:900px){.mlh-page{grid-template-columns:1fr}.mlh-board{grid-template-columns:1fr}}
`
window.__ModuleLoader__.load({
  id: '@local/dsh-shell',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const tabs = [
      ['cowork', '协作'],
      ['tasks', '任务'],
      ['longterm', '长期'],
      ['context', '上下文'],
      ['plugins', '插件'],
    ]
    function useJson(url, deps) {
      const [state, setState] = React.useState({ data: null, error: '', loading: true })
      React.useEffect(() => {
        let stop = false
        const load = () => {
          fetch(url, { credentials: 'same-origin' }).then(response => {
            if (!response.ok) throw new Error(url + ' ' + response.status)
            return response.json()
          }).then(data => { if (!stop) setState({ data, error: '', loading: false }) })
            .catch(error => { if (!stop) setState({ data: null, error: String(error.message || error), loading: false }) })
        }
        load()
        const timer = setInterval(load, 4000)
        return () => { stop = true; clearInterval(timer) }
      }, deps || [url])
      return state
    }
    function post(url, body) {
      return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async response => {
        const data = await response.json()
        if (!response.ok || data.error) throw new Error(data.error || response.status)
        return data
      })
    }
    function Shell({ route, setRoute, openSession, openNative }) {
      const [selected, setSelected] = React.useState('')
      const [overlay, setOverlay] = React.useState(false)
      const [creating, setCreating] = React.useState(false)
      React.useEffect(() => {
        const onKey = event => { if (event.key === 'Escape') setOverlay(false) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [])
      const page = route === 'tasks' ? h(Tasks, { selected, setSelected, creating, setCreating, openSession, openNative })
        : route === 'longterm' ? h(LongTerm, { selected, setSelected, openSession, openNative })
        : route === 'context' ? h(ContextPage, { selected, setSelected })
        : route === 'plugins' ? h(Plugins, { openNative })
        : h(Settings, { openNative })
      return h('div', { className: 'mlh' }, [
        h('style', { key: 'css' }, css),
        h('div', { key: 'stage', className: 'mlh-stage' }, page),
        overlay ? h(Capture, { key: 'cap', onClose: () => setOverlay(false) }) : null,
        h('button', { key: 'island', className: 'mlh-island', type: 'button', onClick: () => setOverlay(value => !value) }, '记'),
      ])
    }
    function Tasks({ selected, setSelected, creating, setCreating, openSession }) {
      const board = useJson('/api/longterm/tasks', [])
      const schedules = useJson('/api/schedules', [])
      const [mode, setMode] = React.useState('board')
      const tasks = Array.isArray(board.data) ? board.data : []
      const current = tasks.find(task => task.id === selected) || null
      const columns = [
        ['backlog', '积压', tasks.filter(task => task.phase === 'backlog')],
        ['ready', '待办', tasks.filter(task => task.phase === 'ready')],
        ['doing', '进行中', tasks.filter(task => task.phase === 'executing' || task.phase === 'revising')],
        ['review', '评审中', tasks.filter(task => task.phase === 'reviewing')],
        ['done', '完成', tasks.filter(task => task.phase === 'accepted' || task.phase === 'blocked' || task.phase === 'cancelled')],
      ]
      return h('div', { className: 'mlh-page' }, [
        h('aside', { key: 'list', className: 'mlh-list' }, [
          h('div', { key: 'h', className: 'mlh-list-head' }, '任务'),
          h('button', { key: 'all', className: mode === 'board' ? 'mlh-item on' : 'mlh-item', type: 'button', onClick: () => setMode('board') }, '全部任务 ' + tasks.length),
          h('button', { key: 'sched', className: mode === 'schedule' ? 'mlh-item on' : 'mlh-item', type: 'button', onClick: () => setMode('schedule') }, '定时任务'),
          board.error ? h('p', { key: 'e', className: 'mlh-muted' }, board.error) : null,
        ]),
        h('section', { key: 'main', className: 'mlh-detail' }, mode === 'schedule' ? scheduleView(h, schedules) : [
          h('header', { key: 'bar', className: 'mlh-bar' }, [
            h('strong', { key: 't' }, '任务'),
            h('button', { key: 'n', className: 'mlh-primary', type: 'button', onClick: () => setCreating(true) }, '创建任务'),
          ]),
          current ? taskDetail(h, current, () => setSelected(''), openSession) : h('div', { key: 'board', className: 'mlh-board' }, columns.map(([id, label, rows]) => h('div', { key: id, className: 'mlh-col ' + id }, [
            h('div', { key: 'l', className: 'mlh-col-label' }, label + ' ' + rows.length),
            ...rows.map(task => h('button', { key: task.id, type: 'button', className: 'mlh-card', onClick: () => setSelected(task.id) }, [
              h('div', { key: 'id', className: 'mlh-id' }, task.identifier || task.id),
              h('div', { key: 'title' }, task.title),
              h('div', { key: 'm', className: 'mlh-muted' }, (task.phase || '') + ' · ' + (task.longTermTitle || '')),
            ])),
            rows.length ? null : h('p', { key: 'empty', className: 'mlh-muted' }, '没有任务'),
          ]))),
          creating ? h(CreateTask, { key: 'create', onClose: () => setCreating(false) }) : null,
        ]),
      ])
    }
    function CreateTask({ onClose }) {
      const [form, setForm] = React.useState({ title: '', objective: '', workspace: '', executorModel: 'composer-2.5', reviewerModel: 'composer-2.5', executorInstruction: '', reviewerInstruction: '' })
      const [error, setError] = React.useState('')
      function set(key, value) { setForm(current => ({ ...current, [key]: value })) }
      return h('form', { className: 'mlh-modal', onSubmit: event => {
        event.preventDefault()
        post('/api/longterm/tasks', form).then(() => onClose()).catch(reason => setError(String(reason.message || reason)))
      } }, [
        h('h2', { key: 'h' }, '创建任务'),
        field(h, '标题', form.title, value => set('title', value)),
        field(h, '目标', form.objective, value => set('objective', value), true),
        field(h, '工作区', form.workspace, value => set('workspace', value)),
        field(h, '执行模型', form.executorModel, value => set('executorModel', value)),
        field(h, '验收模型', form.reviewerModel, value => set('reviewerModel', value)),
        field(h, '执行说明', form.executorInstruction, value => set('executorInstruction', value), true),
        field(h, '验收说明', form.reviewerInstruction, value => set('reviewerInstruction', value), true),
        error ? h('p', { key: 'e' }, error) : null,
        h('div', { key: 'a', className: 'mlh-row' }, [
          h('button', { key: 'c', type: 'button', onClick: onClose }, '取消'),
          h('button', { key: 's', className: 'mlh-primary', type: 'submit' }, '创建'),
        ]),
      ])
    }
    function LongTerm({ selected, setSelected, openSession, openNative }) {
      const board = useJson('/api/longterm/board' + (selected ? '?id=' + encodeURIComponent(selected) : ''), [selected])
      const goals = board.data && board.data.goals || []
      const goal = board.data && board.data.goal
      const [tab, setTab] = React.useState('overview')
      const [node, setNode] = React.useState('')
      return h('div', { className: 'mlh-page' }, [
        h('aside', { key: 'list', className: 'mlh-list' }, [
          h('div', { key: 'h', className: 'mlh-list-head' }, '长期'),
          board.error ? h('p', { key: 'e', className: 'mlh-muted' }, board.error) : null,
          ...goals.map(item => h('button', { key: item.id, type: 'button', className: goal && goal.id === item.id ? 'mlh-item on' : 'mlh-item', onClick: () => setSelected(item.id) }, item.id + ' ' + item.title)),
          goals.length ? null : h('p', { key: 'empty', className: 'mlh-muted' }, '还没有长期目标'),
        ]),
        h('section', { key: 'main', className: 'mlh-detail' }, goal ? [
          h('header', { key: 'bar', className: 'mlh-bar' }, [
            h('div', { key: 't' }, [h('strong', null, goal.title), h('div', { className: 'mlh-muted' }, goal.status + ' · ' + (goal.modelRoute || ''))]),
            h('div', { key: 'tabs', className: 'mlh-row' }, ['overview', 'roadmap'].map(name => h('button', { key: name, type: 'button', className: tab === name ? 'mlh-item on' : 'mlh-item', onClick: () => setTab(name) }, name === 'overview' ? 'Overview' : 'Roadmap'))),
          ]),
          tab === 'overview' ? overview(h, goal, openSession, openNative) : roadmap(h, goal, node, setNode, openSession),
        ] : h('p', { className: 'mlh-muted' }, board.loading ? '正在读取' : '选择一个长期目标')),
      ])
    }
    function ContextPage({ selected, setSelected }) {
      const [group, setGroup] = React.useState('raw')
      const [source, setSource] = React.useState('')
      const [layout, setLayout] = React.useState('timeline')
      const records = useJson('/api/context/records' + (source ? '?sourceKind=' + source : ''), [source])
      const notes = useJson('/api/memory/notes?scope=global', [group])
      const wiki = useJson('/api/memory/wiki?scope=global', [group])
      const core = useJson('/api/memory/core?scope=global', [group])
      const dreams = useJson('/api/memory/dreams', [group])
      const rows = Array.isArray(records.data) ? records.data : []
      const current = rows.find(row => row.id === selected)
      return h('div', { className: 'mlh-page' }, [
        h('aside', { key: 'list', className: 'mlh-list' }, [
          h('div', { key: 'h', className: 'mlh-list-head' }, '上下文'),
          h('button', { key: 'raw', type: 'button', className: group === 'raw' ? 'mlh-item on' : 'mlh-item', onClick: () => setGroup('raw') }, '原始记录'),
          ['', 'capture', 'machine', 'subscription', 'feedback'].map(kind => h('button', { key: kind || 'all', type: 'button', className: 'mlh-sub', onClick: () => { setGroup('raw'); setSource(kind) } }, kind || '全部')),
          h('button', { key: 'mem', type: 'button', className: group === 'notes' ? 'mlh-item on' : 'mlh-item', onClick: () => setGroup('notes') }, '记忆笔记'),
          h('button', { key: 'wiki', type: 'button', className: group === 'wiki' ? 'mlh-item on' : 'mlh-item', onClick: () => setGroup('wiki') }, '知识库'),
          h('button', { key: 'core', type: 'button', className: group === 'core' ? 'mlh-item on' : 'mlh-item', onClick: () => setGroup('core') }, '核心记忆'),
          h('button', { key: 'dream', type: 'button', className: group === 'dreams' ? 'mlh-item on' : 'mlh-item', onClick: () => setGroup('dreams') }, '整理记录'),
        ]),
        h('section', { key: 'main', className: 'mlh-detail' }, group === 'raw' ? [
          h('header', { key: 'bar', className: 'mlh-bar' }, [
            h('strong', { key: 't' }, '原始记录'),
            h('button', { key: 'l', type: 'button', onClick: () => setLayout(layout === 'timeline' ? 'cards' : 'timeline') }, layout === 'timeline' ? '卡片' : '时间线'),
          ]),
          records.error ? h('p', { key: 'e' }, records.error) : null,
          current ? h('article', { key: 'd', className: 'mlh-card' }, [
            h('div', { key: 'k' }, current.sourceKind + ' · ' + new Date(current.occurredAt).toLocaleString()),
            h('p', { key: 'o' }, current.originalText || '没有原文'),
            h('p', { key: 'v', className: 'mlh-muted' }, '派生：' + current.derivedStatus + ' ' + (current.derivedText || '')),
            h('p', { key: 'r', className: 'mlh-muted' }, current.sourceRef),
          ]) : h('div', { key: 'rows', className: layout === 'cards' ? 'mlh-cards' : 'mlh-timeline' }, rows.map(row => h('button', { key: row.id, type: 'button', className: 'mlh-card', onClick: () => setSelected(row.id) }, [
            h('div', { key: 'm', className: 'mlh-muted' }, row.sourceKind + ' · ' + new Date(row.occurredAt).toLocaleString()),
            h('div', { key: 't' }, (row.originalText || '').slice(0, 140) || row.sourceRef),
          ]))),
          rows.length ? null : h('p', { key: 'empty', className: 'mlh-muted' }, '没有原始记录'),
        ] : memoryView(h, group, { notes, wiki, core, dreams })),
      ])
    }
    function Plugins({ openNative }) {
      const data = useJson('/api/shell/plugins', [])
      const bundles = data.data && data.data.bundles || []
      return h('div', { className: 'mlh-page' }, [
        h('aside', { key: 'list', className: 'mlh-list' }, [
          h('div', { key: 'h', className: 'mlh-list-head' }, '插件'),
          ...bundles.map(name => h('div', { key: name, className: 'mlh-item' }, name)),
        ]),
        h('section', { key: 'main', className: 'mlh-detail' }, [
          h('p', { key: 'n' }, (data.data && data.data.note) || data.error || '正在读取 profile'),
          h('button', { key: 'b', className: 'mlh-primary', type: 'button', onClick: () => openNative('plugins') }, '打开原生插件页'),
        ]),
      ])
    }
    function Settings({ openNative }) {
      const timeline = useJson('/api/context/timeline', [])
      const secretary = useJson('/api/secretary', [])
      const [error, setError] = React.useState('')
      const config = timeline.data && timeline.data.config
      return h('div', { className: 'mlh-page' }, [
        h('aside', { key: 'list', className: 'mlh-list' }, [
          h('div', { key: 'h', className: 'mlh-list-head' }, '设置'),
          h('div', { key: 'a', className: 'mlh-item' }, '账号与余额'),
          h('div', { key: 'c', className: 'mlh-item' }, '采集'),
          h('div', { key: 'm', className: 'mlh-item' }, '记忆'),
          h('div', { key: 's', className: 'mlh-item' }, '秘书'),
        ]),
        h('section', { key: 'main', className: 'mlh-detail' }, [
          h('h2', { key: 'h' }, '账号与余额'),
          h('p', { key: 'p', className: 'mlh-muted' }, '余额和登录状态在宿主账号里。这里不另建账户服务。'),
          h('button', { key: 'o', type: 'button', className: 'mlh-primary', onClick: () => openNative('settings') }, '打开原生账号设置'),
          h('h2', { key: 'c' }, '本机时间线'),
          h('p', { key: 'st' }, config ? ('采集 ' + (config.enabled ? '开' : '关') + ' · 暂停 ' + (config.paused ? '是' : '否')) : (timeline.error || '正在读取')),
          h('div', { key: 'b', className: 'mlh-row' }, [
            h('button', { key: 'on', type: 'button', onClick: () => post('/api/context/timeline', { enabled: true }).catch(reason => setError(String(reason.message || reason))) }, '同意采集前台应用'),
            h('button', { key: 'off', type: 'button', onClick: () => post('/api/context/timeline', { enabled: false, paused: true }).catch(reason => setError(String(reason.message || reason))) }, '关闭'),
          ]),
          h('h2', { key: 's' }, '秘书'),
          h('p', { key: 'sp' }, secretary.data && secretary.data.config ? (secretary.data.config.enabled ? '启用 · ' + secretary.data.config.model : '已停用') : (secretary.error || '')),
          h('button', { key: 'dis', type: 'button', onClick: () => post('/api/secretary', { enabled: false }).catch(reason => setError(String(reason.message || reason))) }, '停用秘书'),
          error ? h('p', { key: 'e' }, error) : null,
        ]),
      ])
    }
    function Capture({ onClose }) {
      const [text, setText] = React.useState('')
      const [error, setError] = React.useState('')
      const [tab, setTab] = React.useState('overview')
      const secretary = useJson('/api/secretary', [])
      const schedules = useJson('/api/schedules', [])
      return h('div', { className: 'mlh-overlay', onClick: onClose }, h('div', { className: 'mlh-island-card', onClick: event => event.stopPropagation() }, [
        h('div', { key: 'tabs', className: 'mlh-row' }, [
          h('button', { key: 'o', type: 'button', onClick: () => setTab('overview') }, '总览'),
          h('button', { key: 'c', type: 'button', onClick: () => setTab('capture') }, '捕捉'),
        ]),
        tab === 'overview' ? h('div', { key: 'ov' }, [
          h('div', { key: 's', className: 'mlh-muted' }, '今日日程'),
          ...(Array.isArray(schedules.data) ? schedules.data.slice(0, 4).map(item => h('div', { key: item.id }, (item.title || item.id) + ' · ' + (item.status || ''))) : [h('p', { key: 'se' }, schedules.error || '没有日程')]),
          h('div', { key: 'a', className: 'mlh-muted' }, '需要处理'),
          ...((secretary.data && secretary.data.inbox || []).filter(item => item.authorization || item.processingState === 'pending').slice(0, 5).map(item => h('div', { key: item.eventId }, item.summary))),
        ]) : h('form', { key: 'f', onSubmit: event => {
          event.preventDefault()
          post('/api/context/records', { sourceKind: 'capture', text, idempotencyKey: 'ui-' + Date.now(), sourceRef: 'quick-capture' }).then(() => onClose()).catch(reason => setError(String(reason.message || reason)))
        } }, [
          h('textarea', { key: 't', value: text, onChange: event => setText(event.target.value), placeholder: '记下来' }),
          error ? h('p', { key: 'e' }, error) : null,
          h('button', { key: 's', className: 'mlh-primary', type: 'submit' }, '保存'),
        ]),
      ]))
    }
    const icons = {
      cowork: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 10a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm8 1a2.5 2.5 0 1 0-2.5-2.5A2.5 2.5 0 0 0 16 11ZM4 19v-1a4 4 0 0 1 4-4h1a4 4 0 0 1 4 4v1"/><path d="M16 14a3.5 3.5 0 0 1 3.5 3.5V19"/></svg>',
      tasks: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 7h10M9 12h10M9 17h10"/><path d="M5 7h.01M5 12h.01M5 17h.01"/></svg>',
      longterm: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></svg>',
      context: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 4h9l3 3v13H6z"/><path d="M15 4v3h3M8 12h8M8 16h6"/></svg>',
      plugins: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9 8V4h6v4M8 8h8v4a4 4 0 0 1-8 0zM12 16v4"/></svg>',
      settings: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="3"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/></svg>',
    }
    function deepAll(selector, root = document) {
      const found = [...root.querySelectorAll(selector)]
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) found.push(...deepAll(selector, el.shadowRoot))
      }
      return found
    }
    function namedButton(name) {
      return deepAll('button').find(button => (button.getAttribute('aria-label') || '').trim() === name)
    }
    function placeRail() {
      const root = document.getElementById('root')
      const route = localStorage.getItem('mlh-route') || 'tasks'
      if (root) {
        root.style.marginLeft = route === 'cowork' ? '74px' : ''
        root.style.width = route === 'cowork' ? 'calc(100vw - 74px)' : ''
      }
      const rail = document.getElementById('mlh-rail')
      const page = deepAll('.mlh')[0]
      if (!rail || !page) return
      const origin = page.getBoundingClientRect().x
      page.style.paddingLeft = Math.max(0, 74 - origin) + 'px'
    }
    function fitChrome(host, route, attempt) {
      const rail = document.getElementById('mlh-rail')
      if (route === 'cowork') {
        try { host.layout.selectPanel(null) } catch (error) { console.error(error) }
        if (rail) delete rail.dataset.collapsed
        const expand = namedButton('打开侧边栏')
        if (expand && attempt === 0) expand.click()
      } else {
        try { host.layout.selectPanel('dsh-shell'); if (rail) rail.dataset.panel = 'ok' } catch (error) { if (rail) rail.dataset.panel = String(error && error.message || error) }
        if (rail && !rail.dataset.collapsed) {
          const collapse = namedButton('收起侧边栏')
          if (collapse) {
            collapse.click()
            rail.dataset.collapsed = '1'
          }
        }
      }
      placeRail()
      const ready = route === 'cowork' || deepAll('.mlh').length > 0
      const chrome = route === 'cowork' || !!(rail && rail.dataset.collapsed)
      if (!(ready && chrome) && attempt < 240) setTimeout(() => fitChrome(host, route, attempt + 1), 50)
    }
    function paintRail(ctx) {
      if (!document.getElementById('mlh-rail-css')) {
        const style = document.createElement('style')
        style.id = 'mlh-rail-css'
        style.textContent = railCss
        document.head.appendChild(style)
      }
      let rail = document.getElementById('mlh-rail')
      if (!rail) {
        rail = document.createElement('nav')
        rail.id = 'mlh-rail'
        rail.setAttribute('aria-label', '主导航')
        document.body.appendChild(rail)
      }
      const current = localStorage.getItem('mlh-route') || 'tasks'
      const button = (id, label) => `<button type="button" data-route="${id}" class="${current === id ? 'on' : ''}">${icons[id] || ''}<span>${label}</span></button>`
      rail.innerHTML = tabs.map(([id, label]) => button(id, label)).join('') + '<div class="mlh-spacer"></div>' + button('settings', '设置')
      fitChrome(ctx, current, 0)
      rail.querySelectorAll('button').forEach(button => {
        button.onclick = () => {
          const route = button.getAttribute('data-route')
          localStorage.setItem('mlh-route', route)
          window.dispatchEvent(new Event('mlh-route'))
          fitChrome(ctx, route, 0)
        }
      })
    }
    return {
      inject: ['slots', 'layout', 'uiWorkspace'],
      apply(ctx) {
        const openSession = id => ctx.uiWorkspace.openSession(id)
        const openNative = id => { try { ctx.layout.selectPanel(id) } catch (error) { console.error(error) } }
        paintRail(ctx)
        window.addEventListener('mlh-route', () => paintRail(ctx))
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-shell' }, function Page() {
          const [route, setRoute] = React.useState(localStorage.getItem('mlh-route') || 'tasks')
          React.useEffect(() => {
            const sync = () => setRoute(localStorage.getItem('mlh-route') || 'tasks')
            window.addEventListener('mlh-route', sync)
            return () => window.removeEventListener('mlh-route', sync)
          }, [])
          return h(Shell, { route, setRoute, openSession, openNative })
        }))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'dsh-shell', order: 5, label: () => '工作台',
        }, function Icon({ size }) { return h('span', { style: { fontSize: size ? size - 8 : 12 } }, '工') }))
      },
    }
  },
})
function field(h, label, value, onChange, area) {
  return h('label', { key: label, className: 'mlh-field' }, [
    h('span', { key: 'l' }, label),
    area ? h('textarea', { key: 'i', value, onChange: event => onChange(event.target.value) }) : h('input', { key: 'i', value, onChange: event => onChange(event.target.value) }),
  ])
}
function scheduleView(h, schedules) {
  const rows = Array.isArray(schedules.data) ? schedules.data : []
  return h('div', null, [
    h('h2', { key: 'h' }, '定时任务'),
    schedules.error ? h('p', { key: 'e' }, schedules.error) : null,
    ...rows.map(item => h('article', { key: item.id || item.error, className: 'mlh-card' }, [
      h('strong', { key: 't' }, item.title || item.error || item.id),
      h('div', { key: 'm', className: 'mlh-muted' }, [item.kind, item.status, item.scheduledAt].filter(Boolean).join(' · ')),
    ])),
    rows.length ? null : h('p', { key: 'empty', className: 'mlh-muted' }, '没有读到原生日程'),
  ])
}
function taskDetail(h, task, close, openSession) {
  return h('article', { className: 'mlh-sheet' }, [
    h('button', { key: 'c', type: 'button', onClick: close }, '返回看板'),
    h('h2', { key: 't' }, task.title),
    h('p', { key: 'm', className: 'mlh-muted' }, [task.identifier, task.phase, task.longTermId].filter(Boolean).join(' · ')),
    h('p', { key: 'o' }, task.objective || task.description || '目标未记录'),
    h('p', { key: 's' }, '执行会话：' + ((task.attempts || []).map(item => item.sessionId).filter(Boolean).join('，') || '还没有')),
    (task.attempts || []).find(item => item.sessionId) ? h('button', { key: 'open', type: 'button', onClick: () => openSession(task.attempts.find(item => item.sessionId).sessionId) }, '打开会话') : null,
    h('pre', { key: 'json' }, JSON.stringify({ reviews: task.reviews, submissions: task.submissions, evaluation: task.evaluation }, null, 2)),
  ])
}
function overview(h, goal, openSession, openNative) {
  return h('div', { className: 'mlh-split' }, [
    h('div', { key: 'a' }, [
      h('h3', { key: 'd' }, 'Destination'),
      h('p', { key: 'g' }, goal.map && (goal.map.destination || goal.goal)),
      h('h3', { key: 'f' }, 'Frontier'),
      ...(goal.frontier || []).map(task => h('p', { key: task.id }, task.title)),
      h('h3', { key: 'fog' }, 'Fog'),
      ...((goal.map && goal.map.fog) || []).map(item => h('p', { key: item }, item)),
      (goal.map && goal.map.fog && goal.map.fog.length) ? null : h('p', { key: 'nf', className: 'mlh-muted' }, '没有 Fog'),
    ]),
    h('aside', { key: 'b' }, [
      h('p', { key: 'o' }, 'Owner 会话'),
      goal.dshSessionId ? h('button', { key: 's', type: 'button', onClick: () => openSession(goal.dshSessionId) }, goal.dshSessionId) : h('p', { key: 'ns', className: 'mlh-muted' }, '会话未建立'),
      goal.dshScheduleId ? h('button', { key: 'sch', type: 'button', onClick: () => openNative('schedules') }, '日程 ' + goal.dshScheduleId) : h('p', { key: 'nsch', className: 'mlh-muted' }, '日程未建立'),
      h('p', { key: 'c' }, '运行 ' + (goal.counts ? goal.counts.running : 0) + ' · 阻塞 ' + (goal.counts ? goal.counts.blocked : 0)),
    ]),
  ])
}
function roadmap(h, goal, node, setNode, openSession) {
  const tasks = goal.tasks || []
  const current = tasks.find(task => task.id === node)
  return h('div', { className: 'mlh-split' }, [
    h('div', { key: 'nodes' }, tasks.map(task => h('button', { key: task.id, type: 'button', className: 'mlh-card', onClick: () => setNode(task.id) }, [
      h('strong', { key: 't' }, task.title),
      h('div', { key: 'm', className: 'mlh-muted' }, (task.phase || '') + (task.routeValid === false ? ' · 依据已失效' : '')),
      h('div', { key: 'u', className: 'mlh-muted' }, '上游 ' + ((task.upstream || []).map(item => item.identifier).join('、') || '无')),
    ]))),
    h('aside', { key: 'd' }, current ? [
      h('h3', { key: 't' }, current.title),
      h('p', { key: 'o' }, current.objective || '目标未记录'),
      h('p', { key: 'r' }, current.routeValid === false ? '验收还在，但这条依据已经失效' : '依据状态：' + String(current.routeValid)),
      (current.attempts || []).find(item => item.sessionId) ? h('button', { key: 's', type: 'button', onClick: () => openSession(current.attempts.find(item => item.sessionId).sessionId) }, '打开执行会话') : null,
    ] : [h('p', { key: 'e', className: 'mlh-muted' }, '选择一个节点')]),
  ])
}
function memoryView(h, group, data) {
  if (group === 'notes') {
    const notes = Array.isArray(data.notes.data) ? data.notes.data : []
    return h('div', null, [data.notes.error ? h('p', { key: 'e' }, data.notes.error) : null, ...notes.map(note => h('article', { key: note.id, className: 'mlh-card' }, [h('strong', { key: 't' }, note.title), h('div', { key: 'm', className: 'mlh-muted' }, note.type + ' · ' + note.basis + ' · ' + note.status), h('p', { key: 'c' }, note.content), h('p', { key: 's', className: 'mlh-muted' }, (note.sourceRefs || []).join('，'))]))])
  }
  if (group === 'wiki') {
    const pages = Array.isArray(data.wiki.data) ? data.wiki.data : []
    return h('div', null, pages.map(page => h('article', { key: page.slug, className: 'mlh-card' }, [h('strong', { key: 's' }, page.slug), h('pre', { key: 'c' }, page.content)])))
  }
  if (group === 'core') return h('pre', null, JSON.stringify(data.core.data, null, 2))
  const dreams = Array.isArray(data.dreams.data) ? data.dreams.data : []
  return h('div', null, dreams.map(item => h('article', { key: item.id, className: 'mlh-card' }, [h('strong', { key: 'i' }, item.id), h('pre', { key: 'r' }, JSON.stringify(item.report, null, 2))])))
}
})()
