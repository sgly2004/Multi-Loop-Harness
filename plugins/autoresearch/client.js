(() => {
window.__ModuleLoader__.load({
  id: '@local/dsh-autoresearch',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    function Icon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('circle', { cx: 12, cy: 12, r: 2.1, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 6, cy: 7, r: 1.5, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 18.5, cy: 7.5, r: 1.5, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('circle', { cx: 17.5, cy: 17.5, r: 1.5, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M7.3 8.1L10.2 10.6M17.2 8.6L13.8 10.7M16.3 16.4L13.7 13.7', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round' }))
    }
    function Page() {
      const [projects, setProjects] = React.useState([])
      const [error, setError] = React.useState('')
      const [selected, setSelected] = React.useState('')
      const [tab, setTab] = React.useState('overview')
      React.useEffect(() => {
        let stop = false
        const load = () => {
          fetch('/api/dsh-autoresearch/board', { credentials: 'same-origin' }).then(response => {
            if (!response.ok) throw new Error('科研状态读取失败 ' + response.status)
            return response.json()
          }).then(body => { if (!stop) { setProjects(body.projects || []); setError('') } })
            .catch(reason => { if (!stop) setError(String(reason.message || reason)) })
        }
        load()
        const timer = setInterval(load, 3000)
        return () => { stop = true; clearInterval(timer) }
      }, [])
      const current = projects.find(project => project.projectId === selected) || projects[0] || null
      const tabs = [['overview', '认识'], ['evidence', '证据'], ['exploration', '探索']]
      const railKids = [h('div', { style: { padding: '14px 14px 8px', fontSize: '16px', fontWeight: 650 } }, '科研')]
      projects.forEach(project => {
        const active = current && current.projectId === project.projectId
        const problem = ((project.problems || [])[0] || {}).statement || '还没有问题'
        railKids.push(h('button', {
          key: project.projectId, type: 'button', onClick: () => setSelected(project.projectId),
          style: { ...itemButton, background: active ? 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.12))' : 'transparent', borderColor: active ? 'var(--dsw-alias-border-subtle, #e4e0d8)' : 'transparent' },
        }, [
          h('div', { style: meta }, project.projectId),
          h('div', { style: clamp }, project.title || project.projectId),
          h('div', { style: { ...meta, marginTop: '4px', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' } }, problem),
        ]))
      })
      const mainKids = []
      if (error) mainKids.push(h('div', { style: { color: '#9b2c2c' } }, error))
      if (!current) {
        mainKids.push(h('div', { style: empty }, '还没有科研项目。创建一个 autoresearch 项目并写下问题之后，认识会出现在这里。'))
      } else {
        mainKids.push(h('div', { style: meta }, '问题、假设和主张分开记。任务完成不会把假设写成成立。'))
        mainKids.push(h('h1', { style: { fontSize: '22px', margin: '6px 0 4px' } }, current.title || current.projectId))
        mainKids.push(h('div', { style: { ...meta, marginBottom: '12px' } }, current.destination || current.projectId))
        mainKids.push(h('div', { style: { display: 'flex', gap: '6px', marginBottom: '14px' } }, tabs.map(([id, label]) => h('button', {
          key: id, type: 'button', onClick: () => setTab(id),
          style: { border: 0, borderRadius: '8px', padding: '6px 10px', cursor: 'pointer', color: 'inherit', fontWeight: tab === id ? 700 : 500, background: tab === id ? 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.12))' : 'transparent' },
        }, label))))
        mainKids.push(tab === 'overview' ? overview(h, current) : tab === 'evidence' ? evidence(h, current) : exploration(h, current))
      }
      return h('div', { style: shell }, [
        h('aside', { style: rail }, railKids),
        h('main', { style: { overflow: 'auto', padding: '16px 22px 28px' } }, mainKids),
      ])
    }
    function overview(h, project) {
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '760px' } },
        objects(h, '问题', project.problems, item => item.statement, item => item.status),
        objects(h, '假设', project.hypotheses, item => item.statement, item => item.status),
        objects(h, '主张', project.claims, item => item.statement, item => item.status))
    }
    function evidence(h, project) {
      const items = project.evidence || []
      if (!items.length) return h('div', { style: empty }, '还没有证据。证据要带引用，适用性未确认时不会改变假设或主张。')
      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '760px' } },
        items.map(item => h('article', { key: item.id, style: card },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('span', { style: pill }, effectText(item.effect)), h('span', { style: pill }, item.effective ? '已生效' : '未生效')),
          h('div', { style: { marginTop: '8px', lineHeight: 1.5 } }, item.summary || item.ref),
          item.summary ? h('div', { style: { ...meta, marginTop: '4px' } }, item.ref) : null,
          h('div', { style: meta }, '作用 ' + item.direct_type + ' ' + item.direct_id + ' · 适用性 ' + item.applicability))))
    }
    function exploration(h, project) {
      const runs = project.runs || []
      const stall = (project.stallState || {}).stall_state || 'observing'
      return h('div', { style: { maxWidth: '760px' } },
        h('article', { style: card }, h('div', { style: meta }, '停滞'), h('div', { style: { fontWeight: 650, marginTop: '4px' } }, stall), project.stallState && project.stallState.cooldown ? h('div', { style: meta }, '同一窗口内不会立刻再探索') : null),
        runs.length === 0
          ? h('div', { style: { ...empty, marginTop: '12px' } }, '还没有探索记录。停滞成立之后，探索会留下视角、去重和提案，但不会在这里创建任务。')
          : runs.map(run => h('article', { key: run.id, style: { ...card, marginTop: '12px' } },
            h('div', { style: { fontWeight: 640 } }, run.id + ' · ' + run.status),
            h('div', { style: meta }, '提案 ' + run.raw_count + ' 条，去重后 ' + run.deduped_count + ' 条'))))
    }
    function objects(h, title, items, text, status) {
      return h('article', { style: card },
        h('h2', { style: { fontSize: '14px', margin: '0 0 8px' } }, title),
        !(items || []).length ? h('div', { style: meta }, '还没有' + title) : (items || []).map(item => h('div', { key: item.id, style: { padding: '8px 0', borderTop: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)' } },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', gap: '12px' } }, h('span', { style: meta }, item.id), h('span', { style: pill }, stateText(status(item)))),
          h('div', { style: { marginTop: '4px', lineHeight: 1.5 } }, text(item)))))
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'dsh-autoresearch' }, Page))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'dsh-autoresearch', order: 42, label: () => '科研',
        }, Icon))
      },
    }
  },
})

const shell = { height: '100%', minHeight: 0, display: 'grid', gridTemplateColumns: '260px minmax(0, 1fr)', background: 'var(--dsw-alias-bg-layer-1, transparent)', color: 'var(--dsw-alias-label-primary, inherit)', font: '13px/1.45 system-ui, sans-serif' }
const rail = { borderRight: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', overflow: 'auto' }
const itemButton = { display: 'block', width: 'calc(100% - 16px)', margin: '0 8px 6px', textAlign: 'left', border: '1px solid transparent', borderRadius: '10px', color: 'inherit', cursor: 'pointer', padding: '10px 12px' }
const clamp = { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden', fontWeight: 640, lineHeight: 1.4, marginTop: '2px' }
const card = { border: '1px solid var(--dsw-alias-border-subtle, #e4e0d8)', borderRadius: '12px', padding: '14px', background: 'var(--dsw-alias-bg-layer-1, transparent)' }
const meta = { color: 'var(--dsw-alias-label-secondary, #6d6a64)', fontSize: '12px' }
const pill = { borderRadius: '999px', padding: '1px 8px', background: 'var(--dsw-alias-bg-layer-2, rgba(127,127,127,0.12))', fontSize: '11px' }
const empty = { padding: '22px', border: '1px dashed var(--dsw-alias-border-subtle, #d8d3ca)', borderRadius: '12px' }
function stateText(status) {
  return { open: '仍开放', supported: '得到支持', weakened: '被削弱', refuted: '被否定', candidate: '候选', established: '已成立' }[status] || status
}
function effectText(effect) {
  return { support: '支持', weaken: '削弱', refute: '否定', unanswered: '尚未回答' }[effect] || effect
}
})()
