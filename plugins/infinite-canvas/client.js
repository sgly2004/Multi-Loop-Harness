(() => { window.__ModuleLoader__.load({id:'@local/dsh-infinite-canvas',factory(require){
const React=require('react'),h=React.createElement
function Icon({size}){return h('svg',{width:size,height:size,viewBox:'0 0 24 24',fill:'none','aria-hidden':'true'},h('path',{d:'M3 12c0-2 1.5-3.5 3.5-3.5 4 0 7 7 11 7 2 0 3.5-1.5 3.5-3.5s-1.5-3.5-3.5-3.5c-4 0-7 7-11 7C4.5 15.5 3 14 3 12z',stroke:'currentColor',strokeWidth:1.6}))}
function Page(){
 return h('div',{style:{display:'flex',height:'100%',minHeight:0,background:'#fff'}},
  h('iframe',{title:'无限画布',src:'http://127.0.0.1:17371/canvas',style:{width:'100%',flex:1,minHeight:0,border:0}}))
}
return {inject:['slots'],apply(ctx){ctx.slots.inject('main',()=>ctx.slots.register({name:'main',key:'infinite-canvas'},Page));ctx.slots.inject('sidebar.panellist',()=>ctx.slots.register({name:'sidebar.panellist',id:'infinite-canvas',order:81,label:()=> '无限画布'},Icon))}}}})})()