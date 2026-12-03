(() => {
window.__ModuleLoader__.load({
  id: '@local/dsh-wayfinder',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    function Icon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 6, cy: 17, r: 1.6, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 12, cy: 11, r: 1.6, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 18, cy: 6, r: 1.6, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M7.4 15.8L10.6 12.2M13.3 10L16.6 7.2', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))
    }
    function Page() {
      const [projects, setProjects] = React.useState([])
      const [error, setError] = React.useState('')
      const [selected, setSelected] = React.useState('')
      const [tab, setTab] = React.useState('route')
      React.useEffect(() => {
        let stop = false
        const load = () => {
          fetch('/api/dsh-wayfinder/board', { credentials: 'same-origin' }).then(response => {
            if (!response.ok) throw new Error('项目地图读取失败 ' + response.status)
            return response.json()
          }).then(body => { if (!stop) { setProjects(body.projects || []); setError('') } })
            .catch(reason => { if (!stop) setError(String(reason.message || reason)) })
        }
        load()
        const timer = setInterval(load, 3000)
        return () => { stop = true; clearInterval(timer) }
      }, [])
      const current = projects.find(project => project.id === selected) || projects[0] || null
      const railKids = [
        h('div', { style: { padding: '14px 14px 8px', fontSize: '16px', fontWeight: 650 } }, '路径'),
      ]
      if (error) railKids.push(h('div', { style: { color: '#9b2c2c', padding: '0 14px' } }, error))
      if (projects.length === 0) railKids.push(h('div', { style: { padding: '14px', opacity: 0.7 } }, '还没有项目。'))
      projects.forEach(project => {
        const active = current && current.id === project.id
        const open = (project.tasks || []).filter(task => task.status !== 'done' && task.status !== 'cancelled').length
        const fog = asList((project.map || {}).fog).length
        railKids.push(h('button', {
          key: project.id, type: 'button', onClick: () => setSelected(project.id),
          style: { ...projectButton, background: active ? 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.12))' : 'transparent', borderColor: active ? 'var(--dsw-alias-border-subtle, #e4e0d8)' : 'transparent' },
        }, [
          h('div', { style: clamp }, [h('span', { style: meta }, project.id + ' '), project.title]),
          h('div', { style: { ...meta, marginTop: '4px' } }, statusText(project.status) + ' · ' + open + ' 个未收束 · ' + fog + ' 处迷雾'),
        ]))
      })
      return h('div', { style: shell }, [
        h('aside', { style: rail }, railKids),
        h('main', { style: main }, current ? mapView(h, current, tab, setTab) : h('div', { style: { padding: '28px' } }, '先创建一个项目，这里会画出从现状到目的地的路线。')),
      ])
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-wayfinder' }, Page))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'dsh-wayfinder', order: 41, label: () => '路径',
        }, Icon))
      },
    }
  },
})

const shell = { height: '100%', minHeight: 0, display: 'grid', gridTemplateColumns: '280px minmax(0, 1fr)', background: 'var(--dsw-alias-bg-layer-1, transparent)', color: 'var(--dsw-alias-label-primary, inherit)', font: '13px/1.45 system-ui, sans-serif' }
const rail = { borderRight: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', overflow: 'auto' }
const main = { minWidth: 0, minHeight: 0, overflow: 'hidden' }
const projectButton = { display: 'block', width: 'calc(100% - 16px)', margin: '0 8px 6px', textAlign: 'left', border: '1px solid transparent', borderRadius: '10px', color: 'inherit', cursor: 'pointer', padding: '10px 12px', minHeight: '58px' }
const clamp = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontWeight: 640, lineHeight: 1.4 }
const tabButton = { border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: '8px 10px', borderRadius: '8px 8px 0 0' }
const meta = { color: 'var(--dsw-alias-label-secondary, #6d6a64)', fontSize: '12px' }
const card = { border: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', borderRadius: '12px', padding: '14px', background: 'var(--dsw-alias-bg-layer-1, transparent)' }
const heading = { fontSize: '13px', margin: '0 0 10px', letterSpacing: '0.04em' }

function statusText(status) {
  return { running: '进行中', paused: '已暂停', exhausted: '预算耗尽', accepted: '已收束', cancelled: '已取消' }[status] || status
}
function taskText(status) {
  return { backlog: '待办', ready: '可开始', executing: '执行中', reviewing: '验收中', paused: '暂停', blocked: '阻塞', failed: '失败', done: '已完成', cancelled: '已取消' }[status] || status
}

function asList(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.trim()) return [value]
  return []
}
function kindText(kind) {
  return { now: '现状', path: '候选路径', open: '未闭合候选', fog: '迷雾', goal: '目的地', gap: '缺口' }[kind] || kind
}
function whenText(value) {
  const time = Number(value)
  if (!time) return '写入时间未记'
  return new Date(time).toLocaleString('zh-CN', { hour12: false })
}

function mapView(h, project, tab, setTab) {
  function routeGraph(h, project) {
    const graph = buildGraph(project)
    const laid = layoutGraph(graph)
    const edges = laid.edges.map((edge, index) => h('path', {
      key: edge.from + '-' + edge.to + index,
      d: edge.d,
      fill: 'none',
      stroke: 'var(--dsw-alias-label-secondary, #8a867e)',
      strokeWidth: 1.4,
      strokeDasharray: edge.dashed ? '4 4' : undefined,
    }))
    const cards = laid.nodes.map(node => h('div', {
      key: node.id,
      style: { position: 'absolute', left: node.x + 'px', top: node.y + 'px', width: node.w + 'px', minHeight: node.h + 'px', boxSizing: 'border-box', ...card, borderStyle: node.kind === 'fog' || node.kind === 'gap' ? 'dashed' : 'solid' },
    }, [
      h('div', { style: { fontSize: '11px', fontWeight: 700, letterSpacing: '0.04em', color: 'var(--dsw-alias-label-secondary, #6d6a64)' } }, kindText(node.kind)),
      h('div', { style: { fontWeight: 650, marginTop: '4px', lineHeight: 1.35 } }, node.name),
      h('div', { style: { marginTop: '6px', lineHeight: 1.45 } }, node.text),
      h('div', { style: { ...meta, marginTop: '8px' } }, node.state + ' · ' + whenText(node.createdAt)),
      node.hang ? h('div', { style: { ...meta, marginTop: '4px' } }, node.hang) : null,
      node.condition ? h('div', { style: { ...meta, marginTop: '4px' } }, '成立于 ' + node.condition) : null,
    ]))
    return h('section', { style: card }, [
      h('h2', { style: heading }, '路径图'),
      h('div', { style: meta }, '边表示从这里可以走到那里。几条候选可以分叉，也可以汇合。迷雾不是这一路上的一步：每条迷雾用虚线挂在它的 from 上，没有 from 就挂在现状，并且不连到目的地。'),
      h('div', { style: { position: 'relative', height: laid.height + 'px', marginTop: '14px', overflowX: 'auto' } }, [
        h('svg', { width: laid.width, height: laid.height, style: { position: 'absolute', inset: 0 } }, edges),
        ...cards,
      ]),
    ])
  }
  function buildGraph(project) {
    const map = project.map || {}
    const createdAt = map.createdAt
    const raw = asList(map.paths)
    const nodes = [{ id: 'now', kind: 'now', name: '现状', text: textOf(asList(map.understanding)[0]) || '还没有写下当前认识。', state: '进行中', createdAt }]
    const edges = []
    const ids = new Set(['now'])
    raw.forEach((item, index) => {
      const object = item && typeof item === 'object'
      const id = object && item.id ? String(item.id) : 'path-' + index
      ids.add(id)
      const open = object ? item.open === true : false
      nodes.push({
        id,
        kind: open ? 'open' : 'path',
        name: object && (item.name || item.title) ? (item.name || item.title) : '候选',
        text: object ? (item.text || '') : String(item),
        condition: object ? (item.condition || '') : '',
        from: object && Array.isArray(item.from) && item.from.length ? item.from.map(String) : ['now'],
        open,
        state: open ? '仍开放' : '已写下',
        createdAt: object && item.createdAt ? item.createdAt : createdAt,
      })
    })
    nodes.forEach(node => {
      if (!node.from) return
      node.from.forEach(source => {
        if (!ids.has(source)) return
        edges.push({ from: source, to: node.id })
      })
    })
    const pointed = new Set(nodes.flatMap(node => node.from || []))
    nodes.forEach(node => {
      if (node.id === 'now' || node.open || pointed.has(node.id)) return
      edges.push({ from: node.id, to: 'goal' })
    })
    asList(map.fog).forEach((item, index) => {
      const object = item && typeof item === 'object'
      const from = object && Array.isArray(item.from) && item.from.length ? item.from.map(String) : ['now']
      const id = object && item.id ? String(item.id) : 'fog-' + index
      nodes.push({
        id, kind: 'fog', name: object && (item.title || item.name) ? (item.title || item.name) : '迷雾',
        text: object ? (item.text || '') : String(item), from, state: '未揭开', createdAt: object && item.createdAt ? item.createdAt : createdAt,
        hang: '挂在 ' + from.map(id => id === 'now' ? '现状' : id === 'goal' ? '目的地' : id).join('、') + '，不连到目的地',
      })
      from.forEach(source => {
        if (ids.has(source)) edges.push({ from: source, to: id, dashed: true })
      })
    })
    if (!raw.length) edges.push({ from: 'now', to: 'goal', dashed: true })
    nodes.push({ id: 'goal', kind: 'goal', name: '目的地', text: project.destination || '没有目的地', state: project.status === 'accepted' ? '已到达' : '未到达', createdAt })
    return { nodes, edges }
  }
  function layoutGraph(graph) {
    const rank = { now: 0 }
    for (let pass = 0; pass < graph.nodes.length; pass += 1) {
      graph.edges.forEach(edge => {
        if (edge.to === 'goal' || edge.dashed) return
        if (rank[edge.from] == null) return
        rank[edge.to] = Math.max(rank[edge.to] || 0, rank[edge.from] + 1)
      })
    }
    const solidMax = Math.max(0, ...graph.nodes.filter(node => node.kind !== 'fog' && node.id !== 'goal').map(node => rank[node.id] || 0))
    rank.goal = solidMax + 1
    graph.nodes.forEach(node => { if (node.kind === 'fog') rank[node.id] = (rank[node.from && node.from[0]] || 0) + 0.5 })
    const columns = new Map()
    graph.nodes.forEach(node => {
      const key = String(rank[node.id] || 0)
      const column = columns.get(key) || []
      column.push(node)
      columns.set(key, column)
    })
    const order = [...columns.keys()].sort((a, b) => Number(a) - Number(b))
    const width = 230
    const height = 168
    const gapX = 72
    const gapY = 28
    const nodes = []
    order.forEach((key, columnIndex) => {
      columns.get(key).forEach((node, index) => {
        nodes.push({ ...node, x: columnIndex * (width + gapX), y: index * (height + gapY), w: width, h: height })
      })
    })
    const byId = Object.fromEntries(nodes.map(node => [node.id, node]))
    const edges = graph.edges.filter(edge => byId[edge.from] && byId[edge.to]).map(edge => {
      const source = byId[edge.from]
      const target = byId[edge.to]
      const x1 = source.x + source.w
      const y1 = source.y + 36
      const x2 = target.x
      const y2 = target.y + 36
      const bend = Math.max(24, (x2 - x1) / 2)
      return { ...edge, d: 'M ' + x1 + ' ' + y1 + ' C ' + (x1 + bend) + ' ' + y1 + ', ' + (x2 - bend) + ' ' + y2 + ', ' + x2 + ' ' + y2 }
    })
    const bottom = nodes.reduce((max, node) => Math.max(max, node.y + node.h), 180)
    const right = nodes.reduce((max, node) => Math.max(max, node.x + node.w), 240)
    return { nodes, edges, width: right + 8, height: bottom + 8 }
  }
  const map = project.map || {}
  const tabs = [['route', '路线'], ['known', '认识'], ['decision', '决策']]
  const panel = tab === 'route'
    ? [routeGraph(h, project)]
    : tab === 'known'
      ? [
        h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '12px' } }, [
          factList(h, '已经知道', map.understanding, 'know'),
          factList(h, '迷雾', map.fog, 'fog'),
        ]),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: '12px', marginTop: '12px' } }, [
          factList(h, '约束', map.constraints, 'plain'),
          factList(h, '不做', map.outOfScope, 'plain'),
        ]),
      ]
      : [decisionList(h, project.decisions || [])]
  const body = [
    h('div', { style: { padding: '16px 22px 0', borderBottom: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)' } }, [
      h('div', { style: meta }, project.id + ' · 修订 ' + (map.revision ?? 1)),
      h('h1', { style: { fontSize: '20px', margin: '4px 0 4px', lineHeight: 1.35 } }, project.title),
      h('div', { style: { lineHeight: 1.5, marginBottom: '12px' } }, project.destination),
      h('div', { role: 'tablist', 'aria-label': '项目地图', style: { display: 'flex', gap: '4px' } }, tabs.map(([id, label]) => h('button', {
        key: id, type: 'button', role: 'tab', 'aria-selected': tab === id, onClick: () => setTab(id),
        style: { ...tabButton, fontWeight: tab === id ? 700 : 500, borderBottom: tab === id ? '2px solid var(--dsw-alias-label-primary, currentColor)' : '2px solid transparent' },
      }, label))),
    ]),
    h('div', { style: { minHeight: 0, overflow: 'auto', padding: '16px 22px 28px' } }, panel),
  ]
  return h('div', { style: { height: '100%', minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 300px' } }, [
    h('div', { style: { minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' } }, body),
    sideRail(h, project),
  ])
}

function textOf(item) {
  if (item && typeof item === 'object') return item.text || item.title || item.statement || ''
  return item == null ? '' : String(item)
}

function factList(h, title, items, tone) {
  const list = asList(items)
  const rows = list.length
    ? list.map((item, index) => h('div', { key: title + index, style: { display: 'flex', gap: '8px', padding: '6px 0', lineHeight: 1.5 } }, [
      mark(h, tone),
      h('div', null, textOf(item)),
    ]))
    : [h('div', { style: meta }, '还没有')]
  return h('section', { style: card }, [h('h2', { style: heading }, title), ...rows])
}

function mark(h, tone) {
  const color = tone === 'fog' ? '#9a6b12' : tone === 'know' ? '#2f6f4e' : 'currentColor'
  return h('span', { style: { width: '8px', height: '8px', marginTop: '6px', borderRadius: tone === 'fog' ? '2px' : '50%', background: color, flex: '0 0 auto' } })
}

function decisionList(h, decisions) {
  const rows = decisions.length
    ? decisions.map(item => h('div', { key: item.id, style: { padding: '8px 0', borderTop: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', opacity: item.superseded ? 0.45 : 1 } }, [
      h('div', null, item.statement),
      h('div', { style: meta }, '依据 ' + (item.evidence || '未写')),
    ]))
    : [h('div', { style: meta }, '还没有决策。事实变化后，被替代的决策会留在这里。')]
  return h('section', { style: { ...card, marginTop: '12px' } }, [h('h2', { style: heading }, '决策'), ...rows])
}

function sideRail(h, project) {
  const tasks = project.tasks || []
  const taskRows = tasks.length
    ? tasks.map(task => h('div', { key: task.id, style: { display: 'grid', gridTemplateColumns: '58px minmax(0, 1fr)', gap: '8px', padding: '8px 0', borderTop: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)' } }, [
      h('span', { style: meta }, task.id),
      h('div', null, [
        h('div', null, task.title),
        h('div', { style: meta }, taskText(task.status) + (task.purpose ? ' · ' + task.purpose : '')),
      ]),
    ]))
    : [h('div', { style: meta }, '还没有挂到这个项目上的任务。')]
  return h('aside', { style: { borderLeft: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', overflow: 'auto', padding: '16px' } }, [
    h('div', { style: card }, [
      h('h2', { style: heading }, '现在在等什么'),
      h('div', { style: { lineHeight: 1.5 } }, project.pendingWakeId ? '有一条规划还没写回地图。' : '没有待写回的规划。任务完成不会自动改这条路线。'),
      h('div', { style: { ...meta, marginTop: '8px' } }, '状态 ' + statusText(project.status) + ' · 剩余预算 ' + project.budgetRemaining + ' / ' + project.budgetTotal + (project.hold ? ' · 已暂停委托' : '')),
    ]),
    h('div', { style: { ...card, marginTop: '12px' } }, [h('h2', { style: heading }, '这条路上的任务'), ...taskRows]),
  ])
}
})()
