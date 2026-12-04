(() => {
window.__ModuleLoader__.load({
  id: '@local/dsh-task',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const lanes = [
      ['backlog', '待办池'],
      ['ready', '可开始'],
      ['executing', '执行中'],
      ['reviewing', '验收中'],
      ['paused', '暂停'],
      ['blocked', '阻塞'],
      ['failed', '失败'],
      ['done', '已完成'],
      ['cancelled', '已取消'],
    ]
    const labelOf = Object.fromEntries(lanes)
    function Icon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 4, y: 4, width: 16, height: 16, rx: 2, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M8 9.5H16M8 14.5H13', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))
    }
    function Page() {
      const [tasks, setTasks] = React.useState([])
      const [error, setError] = React.useState('')
      const [selected, setSelected] = React.useState('')
      const [query, setQuery] = React.useState('')
      const [tab, setTab] = React.useState('contract')
      React.useEffect(() => {
        let stop = false
        const load = () => {
          fetch('/api/dsh-task/board', { credentials: 'same-origin' }).then(response => {
            if (!response.ok) throw new Error('任务看板读取失败 ' + response.status)
            return response.json()
          }).then(body => { if (!stop) { setTasks(body.tasks || []); setError('') } })
            .catch(reason => { if (!stop) setError(String(reason.message || reason)) })
        }
        load()
        const timer = setInterval(load, 3000)
        return () => { stop = true; clearInterval(timer) }
      }, [])
      const visible = tasks.filter(task => {
        const text = query.trim().toLowerCase()
        if (!text) return true
        return (task.id + ' ' + task.title + ' ' + (task.objective || '')).toLowerCase().includes(text)
      })
      const current = tasks.find(task => task.id === selected) || null
      if (current) return detail(h, current, tab, setTab, () => setSelected(''))
      const primary = ['backlog', 'ready', 'executing', 'reviewing', 'blocked', 'done']
      const shown = lanes.filter(([status]) => primary.includes(status) || visible.some(task => task.status === status))
      const counts = lanes.map(([status, label]) => h('span', { key: status, style: countChip }, label + ' ' + visible.filter(task => task.status === status).length))
      return h('div', { style: pageStyle }, [
        h('div', { style: toolbar }, [
          h('div', null, [
            h('div', { style: { fontSize: '16px', fontWeight: 650 } }, '任务'),
            h('div', { style: muted }, '待办、可开始、执行、验收、阻塞、完成都会留在看板上'),
          ]),
          h('input', {
            value: query, placeholder: '搜索任务', 'aria-label': '搜索任务',
            onChange: event => setQuery(event.target.value),
            style: search,
          }),
        ]),
        h('div', { style: countRow }, counts),
        error ? h('div', { style: { color: '#9b2c2c', padding: '0 16px' } }, error) : null,
        visible.length === 0
          ? h('div', { style: empty }, '还没有任务。会话调用 task_create 之后，卡片会出现在对应的状态列里。')
          : h('div', { style: board }, shown.map(([status, label]) => {
            const items = visible.filter(task => task.status === status)
            const cards = items.length
              ? items.map(task => h('button', {
                key: task.id, type: 'button', style: card, onClick: () => { setSelected(task.id); setTab('contract') },
              }, [
                h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '8px' } }, [
                  h('span', { style: mono }, task.id),
                  h('span', { style: pill }, task.type),
                ]),
                h('div', { style: { fontWeight: 640, marginTop: '8px', lineHeight: 1.4 } }, task.title || task.id),
                h('div', { style: { ...muted, marginTop: '8px' } }, (task.projectId || '独立任务') + ' · 第 ' + task.attempt + ' / ' + task.attemptBudget + ' 次'),
              ]))
              : [h('div', { style: { ...muted, padding: '8px 4px' } }, '这一列还没有')]
            return h('section', { key: status, style: column }, [
              h('header', { style: columnHead }, [h('span', null, label), h('span', { style: muted }, String(items.length))]),
              ...cards,
            ])
          })),
      ])
    }
    function detail(h, task, tab, setTab, back) {
      const tabs = [['contract', '合同'], ['delivery', '交付'], ['record', '记录']]
      return h('div', { style: { ...pageStyle, overflow: 'auto' } },
        h('div', { style: { padding: '16px 22px 8px' } },
          h('button', { type: 'button', onClick: back, style: backButton }, '返回看板'),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', marginTop: '12px' } },
            h('span', { style: mono }, task.id),
            h('span', { style: pill }, labelOf[task.status] || task.status),
            h('span', { style: pill }, task.type)),
          h('h1', { style: { fontSize: '22px', margin: '8px 0 0' } }, task.title || task.id)),
        h('div', { style: { display: 'flex', gap: '6px', padding: '0 22px 12px' } },
          tabs.map(([id, label]) => h('button', {
            key: id, type: 'button', onClick: () => setTab(id),
            style: { ...tabButton, fontWeight: tab === id ? 700 : 500, background: tab === id ? 'var(--dsw-alias-bg-layer-2, #eceae4)' : 'transparent' },
          }, label))),
        h('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 280px', gap: '16px', padding: '0 22px 24px' } },
          h('div', { style: panel }, tab === 'contract' ? contract(h, task) : tab === 'delivery' ? delivery(h, task) : record(h, task)),
          h('aside', { style: panel },
            row(h, '项目', task.projectId || '独立'),
            row(h, '启动许可', task.startPermission ? '已允许' : '未允许'),
            row(h, '尝试', task.attempt + ' / ' + task.attemptBudget),
            row(h, '执行会话', task.executorSessionId || '还没有人领取'),
            row(h, '验收会话', task.reviewerSessionId || '还没有验收'),
            task.blockReason ? row(h, '阻塞', task.blockReason) : null,
            task.feedback ? row(h, '退回意见', task.feedback) : null,
            h('div', { style: { marginTop: '14px', fontWeight: 650 } }, '依赖'),
            (task.dependencies || []).length === 0
              ? h('div', { style: muted }, '没有前置任务')
              : (task.dependencies || []).map(id => h('div', { key: id, style: { marginTop: '4px' } }, id)))))
    }
    function contract(h, task) {
      const criteria = task.criteria || []
      const checks = criteria.length
        ? criteria.map(item => h('div', { key: item.id, style: criterion }, [
          h('span', { style: mono }, item.id),
          h('span', { style: { lineHeight: 1.5 } }, item.text),
        ]))
        : [h('div', { style: muted }, '没有验收指标')]
      return h('div', null, [
        h('section', { style: callout }, [
          h('div', { style: kicker }, '执行目标'),
          h('div', { style: muted }, '这一段交给执行会话。执行时按它做，不在这里判断做完没有。'),
          h('div', { style: { marginTop: '8px', lineHeight: 1.55 } }, task.objective || '合同里没有目标'),
        ]),
        block(h, '动机', task.motivation || '合同里没有动机'),
        h('div', { style: { ...kicker, marginTop: '16px' } }, '验收指标'),
        h('div', { style: { ...muted, marginBottom: '4px' } }, '验收会话逐项给结论。指标和执行目标是合同的两半，不能互相代替。'),
        ...checks,
      ])
    }
    function delivery(h, task) {
      const items = task.submissions || []
      if (!items.length) return h('div', { style: muted }, '还没有提交。执行会话调用 task_submit 之后，产物会出现在这里。')
      return h('div', null, items.map(item => h('article', { key: item.id, style: { marginBottom: '14px' } },
        h('div', { style: mono }, item.id),
        h('div', { style: { marginTop: '4px' } }, item.summary || '没有摘要'),
        h('div', { style: { marginTop: '8px', fontWeight: 640 } }, '产物'),
        lines(h, item.artifacts),
        h('div', { style: { marginTop: '8px', fontWeight: 640 } }, '发现'),
        lines(h, item.findings),
        h('div', { style: { marginTop: '8px', fontWeight: 640 } }, '局限'),
        lines(h, item.limitations),
        h('div', { style: { marginTop: '8px', fontWeight: 640 } }, '还没解决'),
        lines(h, item.unresolved))))
    }
    function record(h, task) {
      const items = task.reviews || []
      if (!items.length) return h('div', { style: muted }, '还没有验收记录。')
      return h('div', null, items.map(item => h('article', { key: item.id, style: { marginBottom: '14px' } },
        h('div', null, h('span', { style: pill }, item.verdict), h('span', { style: { ...mono, marginLeft: '8px' } }, item.id)),
        item.scientificResult ? h('div', { style: { marginTop: '6px' } }, '科学结论 ' + item.scientificResult) : null,
        item.overrideReason ? h('div', { style: { marginTop: '6px' } }, '人工覆盖：' + item.overrideReason) : null,
        (item.checks || []).map((check, index) => h('div', { key: index, style: { marginTop: '6px' } }, (check.criterionId || '') + ' ' + (check.verdict || '') + ' ' + (check.evidence || ''))))))
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-task' }, Page))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'dsh-task', order: 40, label: () => '任务',
        }, Icon))
      },
    }
  },
})

const pageStyle = { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column', background: 'var(--dsw-alias-bg-layer-1, transparent)', color: 'var(--dsw-alias-label-primary, inherit)', font: '13px/1.45 system-ui, sans-serif' }
const toolbar = { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '16px', padding: '14px 16px 4px' }
const countRow = { display: 'flex', flexWrap: 'wrap', gap: '6px', padding: '4px 16px 8px' }
const countChip = { borderRadius: '999px', padding: '3px 8px', background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.12))', fontSize: '12px' }
const callout = { border: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', borderRadius: '10px', padding: '12px', marginBottom: '14px', background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.08))' }
const kicker = { fontSize: '12px', fontWeight: 700, letterSpacing: '0.04em' }
const muted = { color: 'var(--dsw-alias-label-secondary, #6d6a64)', fontSize: '12px' }
const mono = { fontFamily: 'ui-monospace, monospace', fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #6d6a64)' }
const search = { width: '240px', height: '32px', borderRadius: '8px', border: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', background: 'var(--dsw-alias-bg-layer-2, transparent)', color: 'inherit', padding: '0 10px' }
const board = { flex: 1, minHeight: 0, display: 'flex', gap: '10px', overflow: 'auto', padding: '8px 16px 16px', alignItems: 'stretch' }
const column = { width: '250px', minWidth: '250px', display: 'flex', flexDirection: 'column', gap: '8px', background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.08))', borderRadius: '12px', padding: '8px' }
const columnHead = { display: 'flex', justifyContent: 'space-between', fontWeight: 650, padding: '4px 4px 0' }
const card = { textAlign: 'left', border: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-1, transparent)', color: 'inherit', padding: '10px', cursor: 'pointer' }
const pill = { borderRadius: '999px', padding: '1px 8px', background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.12))', fontSize: '11px' }
const empty = { margin: '8px 16px', padding: '28px', border: '1px dashed var(--dsw-alias-border-subtle, #d8d3ca)', borderRadius: '12px' }
const panel = { border: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', borderRadius: '12px', padding: '14px', background: 'var(--dsw-alias-bg-layer-1, transparent)' }
const backButton = { border: 0, background: 'transparent', color: 'inherit', cursor: 'pointer', padding: 0, fontSize: '12px' }
const tabButton = { border: 0, borderRadius: '8px', padding: '6px 10px', cursor: 'pointer', color: 'inherit' }
const criterion = { display: 'flex', gap: '10px', marginTop: '8px', paddingTop: '8px', borderTop: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)' }

function block(h, title, text) {
  return h('div', { style: { marginBottom: '12px' } }, h('div', { style: muted }, title), h('div', { style: { marginTop: '4px', lineHeight: 1.55 } }, text))
}
function row(h, name, value) {
  return h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '12px', marginTop: '8px' } }, h('span', { style: muted }, name), h('span', { style: { textAlign: 'right' } }, String(value)))
}
function lines(h, items) {
  const list = Array.isArray(items) ? items : []
  if (!list.length) return h('div', { style: muted }, '没有')
  return h('div', null, list.map((item, index) => h('div', { key: index, style: { marginTop: '4px' } }, typeof item === 'string' ? item : JSON.stringify(item))))
}
})()
