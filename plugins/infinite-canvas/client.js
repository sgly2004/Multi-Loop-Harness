(() => { window.__ModuleLoader__.load({id:'@local/dsh-infinite-canvas',factory(require){
const React=require('react'),h=React.createElement
function Icon({size}){return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none','aria-hidden':'true'},h('path',{d:'M3 12c0-2 1.5-3.5 3.5-3.5 4 0 7 7 11 7 2 0 3.5-1.5 3.5-3.5s-1.5-3.5-3.5-3.5c-4 0-7 7-11 7C4.5 15.5 3 14 3 12z',stroke:'currentColor',strokeWidth:1.6}))}
// The workbench runs on the address this host started it on. A fixed port in
// the client would embed whichever service happens to own that port, so the
// host publishes the real address and the client waits for it.
function useCanvasUrl(){
  const [url,setUrl]=React.useState('')
  const [error,setError]=React.useState('')
  React.useEffect(()=>{
    let alive=true
    let timer=null
    const load=async()=>{
      try{
        const response=await fetch('/api/infinite-canvas/status',{credentials:'same-origin',cache:'no-store'})
        const body=await response.json()
        if(!alive)return
        if(body.state==='ready'&&body.url){setUrl(body.url+'/canvas');return}
        if(body.state==='error'){setError(body.error||'画布服务启动失败');return}
        setError('画布服务正在启动…')
        timer=setTimeout(load,2000)
      }catch(e){
        if(!alive)return
        setError('画布服务状态读取失败：'+String((e&&e.message)||e))
        timer=setTimeout(load,3000)
      }
    }
    load()
    return()=>{alive=false;if(timer)clearTimeout(timer)}
  },[])
  return {url,error}
}
function Page(){
  const {url,error}=useCanvasUrl()
  if(url)return h('div',{style:{display:'flex',height:'100%',minHeight:0,background:'#fff'}},
    h('iframe',{title:'无限画布',src:url,style:{width:'100%',flex:1,minHeight:0,border:0}}))
  return h('div',{style:{display:'flex',alignItems:'center',justifyContent:'center',height:'100%',minHeight:0,color:'#666',fontSize:13}},error||'正在启动无限画布…')
}
return {inject:['slots'],apply(ctx){ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'infinite-canvas'},Page));ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:'infinite-canvas',order:81,label:()=> '无限画布'},Icon))}}}})})()
