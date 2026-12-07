(() => {
  window.__ModuleLoader__.load({ id: '@local/dsh-story-library', factory(require) {
    const React = require('react'), h = React.createElement
    function Icon({size}) {return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none','aria-hidden':'true'},h('path',{d:'M4 5.5c3-1 5.5-.5 8 1.2 2.5-1.7 5-2.2 8-1.2v13c-3-1-5.5-.5-8 1.2-2.5-1.7-5-2.2-8-1.2zM12 6.7v13',stroke:'currentColor',strokeWidth:1.5}))}
    function Page() {
      const [rows,setRows]=React.useState([]), [selected,setSelected]=React.useState(''), [loading,setLoading]=React.useState(true), [errors,setErrors]=React.useState(0), [refresh,setRefresh]=React.useState(0)
      const host=window.__MLH_HOST__
      React.useEffect(()=>{let cancelled=false; async function load(){setLoading(true); if(!host){setLoading(false);return}
        const workspaces=host.sessionBrowser().items || []
        const candidates=workspaces.map(w=>({w,s:w.sessions.find(s=>!s.archived && /short.drama|短剧|故事|story|写作|小说/i.test(s.title)) || w.sessions.find(s=>!s.archived && s.origin !== 'subagent')})).filter(x=>x.s)
        const results=await Promise.all(candidates.map(async ({w,s})=>{try{const response=await fetch('/api/oh-story/workspace?sessionId='+encodeURIComponent(s.id),{credentials:'same-origin'});if(!response.ok) throw Error(String(response.status)); return {w,s,data:await response.json()}}catch{return {w,s,error:true}}}))
        if(!cancelled){const found=results.filter(x=>!x.error && ((x.data.files||[]).length || (x.data.games||[]).length || (x.data.videos||[]).length || /short.drama|短剧|故事|story|写作|小说/i.test(x.s.title)));setRows(found);setErrors(results.filter(x=>x.error).length);setLoading(false);setSelected(old=>found.some(x=>x.s.id===old)?old:(found[0]?.s.id||''))} }
        load();return ()=>{cancelled=true}
      },[refresh,host])
      const current=rows.find(row=>row.s.id===selected)
      React.useEffect(()=>{if(!current || !host) return; try{localStorage.setItem('oh-story.workbench.'+current.data.cwd,'open')}catch{};host.openSession(current.s.id)},[host,current?.s.id])
      return h('div',{style:{height:'100%',minHeight:0,display:'flex',background:'#fff',color:'#202925',fontFamily:'system-ui'}},
        h('aside',{style:{width:260,flexShrink:0,borderRight:'1px solid #e5e6e2',display:'flex',flexDirection:'column',minHeight:0,background:'#fafaf8'}},
          h('div',{style:{padding:'24px 20px 16px',display:'flex',alignItems:'center',justifyContent:'space-between'}},h('div',null,h('h1',{style:{fontSize:20,margin:0}},'写作'),h('p',{style:{fontSize:12,color:'#858d86',margin:'6px 0 0'}},'作品与创作工作台')),h('button',{onClick:()=>setRefresh(x=>x+1),title:'刷新作品列表',style:{border:'1px solid #ddd',borderRadius:6,background:'white',padding:'6px 10px',cursor:'pointer'}},'刷新')),
          h('div',{style:{padding:'4px 12px',overflowY:'auto',flex:1}},loading?h('p',{style:{padding:8,color:'#788178',fontSize:13}},'正在查找作品…'):rows.length===0?h('p',{style:{padding:8,color:'#788178',fontSize:13,lineHeight:1.6}},'暂无作品。在协作会话中使用 /short-drama 或 /story 创建作品后，点击刷新。'):rows.map(row=>h('button',{key:row.s.id,onClick:()=>setSelected(row.s.id),style:{width:'100%',textAlign:'left',border:0,borderRadius:8,background:row.s.id===selected?'#e9eee9':'transparent',padding:'12px',marginBottom:4,cursor:'pointer',color:'#29372d'}},h('strong',{style:{display:'block',fontSize:14,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}},row.s.title||row.w.title),h('span',{style:{display:'block',fontSize:12,color:'#7b847d',marginTop:5}},row.data.files.length?`${row.data.files.length} 个创作文件`:'尚无作品文件'))),errors?h('p',{style:{fontSize:12,color:'#967451'}},`${errors} 个工作区暂时无法读取`):null)),
        h('section',{style:{minWidth:0,minHeight:0,flex:1,display:'flex',flexDirection:'column',overflow:'hidden'}},current&&host?h('div',{'data-mlh-native-conversation':true,style:{height:'100%',minHeight:0,display:'flex',flexDirection:'column',overflow:'hidden'}},host.renderMain('main',{}, {entryKey:'conversation'})):h('div',{style:{margin:'auto',color:'#8a938b',fontSize:14}},loading?'正在加载工作台…':'选择左侧作品以打开创作工作台')))
    }
    return {inject:['slots'],apply(ctx){ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'story-library'},Page));ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:'story-library',order:79,label:()=> '写作'},Icon))}}
  }})
})()
