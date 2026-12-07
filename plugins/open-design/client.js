(() => {
window.__ModuleLoader__.load({
  id: '@local/dsh-open-design',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    function Icon({ size }) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': 'true' },
        h('rect', { x: 3.5, y: 5, width: 17, height: 12.5, rx: 2, stroke: 'currentColor', strokeWidth: 1.6 }),
        h('path', { d: 'M7 14.5L10.2 9.2L13 12.2L16.8 8', stroke: '#8C6A45', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }
    function Page() {
      const [status, setStatus] = React.useState(null)
      const [project, setProject] = React.useState(() => new URLSearchParams(window.location.search).get('project') || '')
      React.useEffect(() => {
        let stop = false
        const load = () => {
          fetch('/api/open-design/status', { credentials: 'same-origin' }).then(response => response.json()).then(body => {
            if (!stop) setStatus(body)
          }).catch(reason => {
            if (!stop) setStatus({ state: 'error', error: String(reason.message || reason) })
          })
        }
        load()
        const timer = setInterval(load, 2000)
        const syncProject = () => setProject(new URLSearchParams(window.location.search).get('project') || '')
        window.addEventListener('popstate', syncProject)
        return () => { stop = true; clearInterval(timer); window.removeEventListener('popstate', syncProject) }
      }, [])
      if (!status || status.state === 'starting' || !status.webUrl) {
        return h('p', { style: { padding: 24 } }, status && status.error ? status.error : '设计工作台正在启动')
      }
      if (status.state === 'error') return h('p', { style: { padding: 24 } }, status.error || '设计工作台没有起来')
      const src = project ? status.webUrl.replace(/\/$/, '') + '/projects/' + encodeURIComponent(project) : status.webUrl
      return h('iframe', {
        title: 'OpenDesign',
        src,
        'data-open-design-project': project,
        style: { border: 0, width: '100%', height: '100%', background: '#f4f1ea' },
      })
    }
    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'open-design' }, Page))
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: 'open-design', order: 80, label: () => '设计',
        }, Icon))
      },
    }
  },
})
})()
