(() => {
const FONT = 'Inter, "Helvetica Neue", "Segoe UI", -apple-system, system-ui, sans-serif'
const css = `
:root,.cws-sidebar,.cws-page{--cws-page-bg:oklab(0.985959 -0.000125938 0.00155848);--cws-ink:oklch(0.205 0.004 95);--cws-muted:oklch(0.515 0.004 92);--cws-card:rgb(248,244,238);--cws-card-border:rgba(214,209,202,0.82);--cws-card-shadow:rgba(82,69,54,0.18) 0 18px 36px -30px,rgba(82,69,54,0.08) 0 8px 16px -14px;--cws-lane:oklab(0.947 -0.000348624 0.00398478 / 0.88);--cws-lane-border:oklab(0.9 -0.000261468 0.00298858 / 0.88);--cws-kcard:oklch(0.996 0.001 95);--cws-kborder:oklch(0.9 0.003 95);--cws-rail-ink:oklab(0.406031 -0.000154081 0.00383137);--cws-rail-active:rgba(67,88,79,0.88);--cws-rail-active-shadow:rgba(222,244,235,0.1) 0 0 0 1px inset,rgba(15,23,42,0.76) 0 10px 24px -20px;--cws-primary:rgb(4,120,87);--cws-primary-fg:rgb(236,253,245)}
.cws-page{min-height:100%;box-sizing:border-box;background:var(--cws-page-bg);color:var(--cws-ink);font:16px/24px ${FONT}}
.cws-sidebar{display:flex;height:100%;min-height:0;width:100%;box-sizing:border-box;background:var(--cws-page-bg);color:var(--cws-ink);font:16px/24px ${FONT};padding:6px 4px 10px 2px;gap:2px;align-items:stretch}
.cws-rail{position:relative;width:70px;flex-shrink:0;box-sizing:border-box;color:oklab(0.379899 -0.000261901 0.00311255)}
.cws-rail-org{position:absolute;left:15px;top:8px;width:44px;height:44px;padding:0;border:1px solid oklab(0.9 -0.000261468 0.00298858 / 0.65);border-radius:999px;background:transparent;cursor:pointer;display:flex;align-items:center;justify-content:center}
.cws-rail-org-inner{width:40px;height:40px;border-radius:999px;display:flex;align-items:center;justify-content:center;background:oklab(0.97 -0.0002 0.002 / 0.9);font:600 15px/1 ${FONT};color:var(--cws-rail-ink)}
.cws-rail-nav{position:relative;width:70px;height:calc(100% - 8px);min-height:780px}
.cws-rail-indicator{position:absolute;left:2px;width:66px;height:56px;border-radius:15.2px;background:rgba(67,88,79,0.88);box-shadow:var(--cws-rail-active-shadow);pointer-events:none;transition:top .22s cubic-bezier(.16,1,.3,1),opacity .15s cubic-bezier(.2,0,0,1)}
.cws-rail-item{position:absolute;left:2px;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;width:66px;height:56px;padding:8px 4px;border:0;border-radius:15.2px;background:transparent;color:var(--cws-rail-ink);font:500 9px/9.45px ${FONT};cursor:pointer;transition:color .15s cubic-bezier(.4,0,.2,1),background-color .15s cubic-bezier(.4,0,.2,1)}
.cws-rail-item svg{width:18px;height:18px}
.cws-rail-item.on{color:#fff}
.cws-rail-sep{position:absolute;left:15px;top:344px;width:40px;height:1px;margin:0;border:0;background:oklab(0.9 -0.000261468 0.00298858 / 0.55)}
.cws-rail-foot{position:absolute;left:2px;bottom:12px;width:66px}
.cws-rail-foot .cws-rail-item{position:static;left:auto;top:auto;width:66px;height:56px}
.cws-list-card{width:268px;flex-shrink:0;min-height:0;height:884px;max-height:884px;display:flex;flex-direction:column;box-sizing:border-box;background:rgb(248,244,238);color:var(--cws-ink);border:1px solid rgba(214,209,202,0.82);border-radius:18px;box-shadow:rgba(82,69,54,0.18) 0 18px 36px -30px,rgba(82,69,54,0.08) 0 8px 16px -14px;overflow:hidden}
.cws-list-head{padding:8px 17px 0}
.cws-list-title{margin:0;font:600 14px/21px ${FONT};letter-spacing:-.14px;color:var(--cws-ink)}
.cws-list-desc{margin:3px 0 0;font:400 12px/16px ${FONT};color:var(--cws-muted)}
.cws-list-tabs{display:flex;gap:10px;padding:32.5px 14px 0;font:500 11px/16.5px ${FONT};color:oklab(0.515 -0.000139598 0.00399756 / 0.76)}
.cws-list-tabs>span{display:inline-block;font-size:11px;line-height:16.5px;height:16.5px}
.cws-list-body{flex:1;min-height:0;overflow:auto;padding:10px 0 10px}
.cws-list-row{position:relative;z-index:1;display:flex;align-items:center;gap:12px;width:calc(100% - 12px);margin:28px 6px 0;padding:7px 12px;min-height:32px;box-sizing:border-box;border:1px solid transparent;border-radius:14.2px;background:transparent;color:var(--cws-ink);font:500 14px/20px ${FONT};text-align:left;cursor:pointer;transition:background-color .15s cubic-bezier(.4,0,.2,1),border-color .15s cubic-bezier(.4,0,.2,1),color .15s cubic-bezier(.4,0,.2,1)}
.cws-list-body>.cws-list-row:first-child{margin-top:0.5px}
.cws-list-row-all{align-items:flex-start;padding:7px 12px 7px 40px}
.cws-list-row-label{flex:0 0 auto;font:500 14px/20px ${FONT};line-height:20px}
.cws-list-row.on .cws-list-row-label{color:oklch(0.205 0.004 95)}
.cws-list-row-count{flex:0 0 auto;margin-left:auto;font:500 14px/20px ${FONT};color:var(--cws-muted)}
.cws-list-row:hover{background:oklab(0.96 -0.0002 0.002 / 0.6)}
.cws-list-row.on{background:oklab(0.96 -0.0003 0.003 / 0.85);border-color:oklab(0.9 -0.000261468 0.00298858 / 0.45)}
.cws-center{height:100%;min-height:0;display:flex;flex-direction:column;box-sizing:border-box;background:var(--cws-page-bg);padding:6px 11px 10px 9px}
.cws-main-card{flex:0 0 auto;width:1079px;max-width:1079px;height:884px;max-height:884px;min-height:0;display:flex;flex-direction:column;box-sizing:border-box;background:rgb(248,244,238);border:1px solid rgba(214,209,202,0.82);border-radius:18px;box-shadow:rgba(82,69,54,0.18) 0 18px 36px -30px,rgba(82,69,54,0.08) 0 8px 16px -14px}
.cws-toolbar{display:flex;align-items:center;gap:10px;flex-shrink:0;height:48px;padding:0 20px 0 17px;overflow:visible}
.cws-toolbar-search{box-sizing:border-box;width:320px;height:36px;margin-left:auto;flex-shrink:0;padding:0 14px;border:1px solid transparent;border-radius:999px;background:oklch(0.947 0.004 95);color:var(--cws-ink);font:400 14px/36px ${FONT};outline:none}
.cws-toolbar-search::placeholder{color:oklab(0.515 -0.000139598 0.00399756 / 0.72)}
.cws-toolbar-actions{flex-shrink:0;display:flex;align-items:center}
.cws-btn-create{flex-shrink:0;min-width:114px;max-width:none;white-space:nowrap}
.cws-btn-create-plus{display:inline-flex;width:18px;height:18px;align-items:center;justify-content:center;font:500 16px/1 ${FONT}}
.cws-toolbar h1{margin:0;font:600 15px/22.5px ${FONT};letter-spacing:-.375px;color:var(--cws-ink)}
.cws-toolbar-meta{font:500 13px/20px ${FONT};color:var(--cws-muted)}
.cws-btn-primary{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 13.2px;border:1px solid transparent;border-radius:999px;background:var(--cws-primary);color:var(--cws-primary-fg);font:500 14px/21px ${FONT};cursor:pointer;box-shadow:rgba(20,20,20,0.18) 0 16px 34px -24px;transition:color .15s cubic-bezier(.16,1,.3,1),background-color .15s cubic-bezier(.16,1,.3,1),border-color .15s cubic-bezier(.16,1,.3,1),box-shadow .15s cubic-bezier(.16,1,.3,1),transform .15s cubic-bezier(.16,1,.3,1)}
.cws-btn-ghost{display:inline-flex;align-items:center;justify-content:center;gap:8px;height:40px;padding:0 13.2px;border:1px solid transparent;border-radius:999px;background:transparent;color:oklch(0.515 0.004 92);font:500 12px/16px ${FONT};cursor:pointer;transition:color .15s cubic-bezier(.16,1,.3,1),background-color .15s cubic-bezier(.16,1,.3,1)}
.cws-btn-subtool{width:80.4px;min-width:80.4px;max-width:80.4px;padding:0 8px;box-sizing:border-box}
.cws-subbar{position:relative;display:flex;align-items:flex-start;flex-shrink:0;min-height:73px;padding:25px 20px 8px 17px;box-sizing:border-box}
.cws-subbar-actions{position:absolute;top:25px;left:794.9px;display:flex;gap:4px}
.cws-subbar .cws-toolbar-meta{line-height:40px;margin:0}
.cws-main-scroll{flex:1;min-height:0;overflow:auto;padding:0 16px 16px 17px}
.cws-board-pane{flex:1 1 0;min-height:0;display:flex;flex-direction:column;overflow:hidden;padding:21px 14px 12px 20px}
.cws-board-scroll{width:1058px;max-width:1058px;overflow-x:auto;overflow-y:hidden;flex:0 0 auto;-webkit-overflow-scrolling:touch}
.cws-board-row{display:flex;flex-wrap:nowrap;width:max-content;align-items:flex-start}
.cws-board-core{display:flex;flex:0 0 1058px;width:1058px;gap:6px}
.cws-board-more{display:flex;flex:0 0 auto;gap:6px;margin-left:6px}
.cws-col{display:flex;width:260px;min-width:260px;max-width:260px;height:716px;max-height:716px;flex:0 0 auto;flex-direction:column;overflow:hidden}
.cws-col-head{display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;height:44px;flex:0 0 44px;padding:0 7px 0}
.cws-col-head-left{display:flex;align-items:center;gap:8px;min-width:0;font:600 12px/16px ${FONT};letter-spacing:.12px;color:var(--cws-muted)}
.cws-col-dot{width:8px;height:8px;border-radius:999px;flex-shrink:0;box-shadow:0 0 0 1px oklab(0.9 -0.000261468 0.00298858 / 0.45)}
.cws-col-name{color:var(--cws-muted)}
.cws-col-count{color:oklab(0.515 -0.000139598 0.00399756 / 0.85);font-weight:600}
.cws-col-add{width:28px;height:28px;padding:0;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--cws-muted);font:500 18px/1 ${FONT};cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
.cws-col-add:hover{background:oklab(0.96 -0.0002 0.002 / 0.55)}
.cws-lane{flex:0 0 672px;height:672px;max-height:672px;display:flex;flex-direction:column;gap:10px;padding:7px;box-sizing:border-box;background:oklab(0.947 -0.000348624 0.00398478 / 0.88);border:1px solid oklab(0.9 -0.000261468 0.00298858 / 0.88);border-radius:14.2px;overflow-x:hidden;overflow-y:auto}
.cws-kcard{display:flex;flex-direction:column;align-items:flex-start;width:246px;max-width:246px;min-height:160px;box-sizing:border-box;padding:9px 10px 10px 10px;border:1px solid oklch(0.9 0.003 95);border-radius:14.2px;background:oklch(0.996 0.001 95);color:var(--cws-ink);text-align:left;cursor:pointer;font:inherit;flex-shrink:0;transition:border-color .15s cubic-bezier(.4,0,.2,1),box-shadow .15s cubic-bezier(.4,0,.2,1)}
.cws-kcard:hover{border-color:oklch(0.84 0.004 95)}
.cws-kcard-id{font:400 12px/16px ${FONT};color:oklch(0.515 0.004 92)}
.cws-kcard-title{margin-top:16px;font:400 14px/19px ${FONT};color:oklch(0.205 0.004 95)}
.cws-kcard-meta{margin-top:6px;font:400 12px/16px ${FONT};color:oklch(0.515 0.004 92)}
.cws-muted{color:var(--cws-muted);font-size:13px;line-height:20px}
.cws-detail{padding:4px 0}
.cws-detail h2{margin:0 0 12px;font:600 18px/26px ${FONT}}
.cws-props{display:grid;gap:10px;margin:16px 0}
.cws-prop{display:grid;grid-template-columns:108px 1fr;gap:8px;font:400 14px/20px ${FONT}}
.cws-prop dt{color:var(--cws-muted);margin:0}
.cws-prop dd{margin:0;color:var(--cws-ink)}
.cws-section{margin-top:20px}
.cws-section h3{margin:0 0 8px;font:600 13px/20px ${FONT};color:var(--cws-muted);text-transform:uppercase;letter-spacing:.08em}
.cws-modal-backdrop{position:absolute;inset:0;display:flex;align-items:flex-start;justify-content:center;padding:48px 16px 16px;background:rgba(20,20,20,0.24)}
.cws-modal{width:min(420px,100%);max-height:calc(100% - 64px);overflow:auto;padding:18px;border-radius:16px;background:var(--cws-card);border:1px solid var(--cws-card-border);box-shadow:var(--cws-card-shadow)}
.cws-field{display:flex;flex-direction:column;gap:6px;margin-bottom:10px}
.cws-field label{font:500 12px/16px ${FONT};color:var(--cws-muted)}
.cws-field input,.cws-field textarea{padding:8px 10px;border:1px solid var(--cws-card-border);border-radius:10px;background:#fff;color:var(--cws-ink);font:400 14px/20px ${FONT}}
.cws-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.cws-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:10px}
.cws-card-block{padding:12px;border:1px solid var(--cws-kborder);border-radius:14.2px;background:var(--cws-kcard)}
.cws-capture-btn{pointer-events:auto;display:flex;align-items:center;justify-content:center;width:36px;height:36px;margin:8px;border:0;border-radius:12px;background:#1b1c19;color:#f6f4ef;cursor:pointer;box-shadow:var(--cws-card-shadow)}
.cws-capture-layer{pointer-events:none;position:absolute;top:0;right:0;z-index:1}
.cws-capture-panel{pointer-events:auto;margin:52px 16px 0;width:320px;padding:14px;border-radius:18px;background:#1b1c19;color:#f6f4ef}
.cws-capture-panel textarea{width:100%;min-height:80px;border-radius:10px;border:1px solid #67655b85;padding:8px;background:#151613;color:#ddd8cc;font:inherit}
.cws-list-search{box-sizing:border-box;width:100%;height:32px;margin-top:8px;padding:0 12px;border:1px solid transparent;border-radius:999px;background:oklch(0.947 0.004 95);color:var(--cws-ink);font:400 13px/32px ${FONT};outline:none}
.cws-list-search::placeholder{color:oklab(0.515 -0.000139598 0.00399756 / 0.72)}
.cws-list-tools{padding:8px 17px 4px}
.cws-lt-row-body{display:flex;flex-direction:column;gap:2px;min-width:0}
.cws-lt-row-body strong{font:500 14px/20px ${FONT};color:var(--cws-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cws-lt-row-meta{font:400 11px/16px ${FONT};color:var(--cws-muted)}
.cws-page-crumb{display:flex;align-items:center;gap:8px;flex-shrink:0;padding:0 20px;height:40px;border-bottom:1px solid oklab(0.9 -0.000261468 0.00298858 / 0.45);font:500 12px/16px ${FONT};color:var(--cws-muted)}
.cws-page-crumb strong{color:var(--cws-ink);font-weight:600}
.cws-page-tabs{display:flex;gap:4px;align-items:flex-end;padding:0 20px;height:44px;border-bottom:1px solid oklab(0.9 -0.000261468 0.00298858 / 0.45);flex-shrink:0}
.cws-page-tab{height:36px;padding:0 12px;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--cws-muted);font:500 13px/36px ${FONT};cursor:pointer}
.cws-page-tab.on{color:var(--cws-ink);border-bottom-color:var(--cws-primary)}
.cws-page-subbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex-shrink:0;min-height:48px;padding:8px 20px;border-bottom:1px solid oklab(0.9 -0.000261468 0.00298858 / 0.4)}
.cws-lt-scroll{padding:16px 20px 24px}
.cws-lt-overview{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(260px,0.85fr);gap:14px;align-items:start}
.cws-panel{padding:14px 16px;border:1px solid oklch(0.9 0.003 95);border-radius:14.2px;background:oklch(0.996 0.001 95)}
.cws-panel h3{margin:0 0 10px;font:600 12px/16px ${FONT};letter-spacing:.02em;color:var(--cws-muted)}
.cws-panel h3:not(:first-child){margin-top:18px}
.cws-panel p{margin:0 0 8px;font:400 14px/20px ${FONT};color:var(--cws-ink)}
.cws-panel ul{margin:0;padding-left:18px;font:400 13px/20px ${FONT};color:var(--cws-ink)}
.cws-panel li{margin-bottom:6px}
.cws-panel .cws-muted{margin:0}
.cws-roadmap{display:grid;grid-template-columns:260px minmax(0,1fr);gap:14px;align-items:start}
.cws-roadmap-rail{display:flex;flex-direction:column;gap:10px}
.cws-roadmap-node{position:relative;padding:12px 12px 12px 28px;border:1px solid oklch(0.9 0.003 95);border-radius:14.2px;background:oklch(0.996 0.001 95)}
.cws-roadmap-node::before{content:'';position:absolute;left:12px;top:16px;width:8px;height:8px;border-radius:999px;background:var(--cws-primary);box-shadow:0 0 0 1px oklab(0.9 -0.000261468 0.00298858 / 0.45)}
.cws-roadmap-node strong{display:block;font:600 13px/18px ${FONT};color:var(--cws-ink)}
.cws-roadmap-node span{font:400 12px/16px ${FONT};color:var(--cws-muted)}
.cws-roadmap-board{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.cws-roadmap-col{display:flex;flex-direction:column;gap:8px;min-height:120px;padding:8px;border-radius:14.2px;background:oklab(0.947 -0.000348624 0.00398478 / 0.55);border:1px solid oklab(0.9 -0.000261468 0.00298858 / 0.55)}
.cws-roadmap-col-head{font:600 11px/16px ${FONT};letter-spacing:.08em;text-transform:uppercase;color:var(--cws-muted)}
.cws-roadmap-task{padding:10px;border-radius:12px;border:1px solid oklch(0.9 0.003 95);background:oklch(0.996 0.001 95);text-align:left;cursor:default}
.cws-roadmap-task strong{display:block;font:500 13px/18px ${FONT};color:var(--cws-ink)}
.cws-roadmap-task span{font:400 11px/16px ${FONT};color:var(--cws-muted)}
.cws-cal-layout{display:flex;gap:14px;align-items:flex-start;min-height:0}
.cws-cal-layers{flex:0 0 220px;display:flex;flex-direction:column;gap:8px}
.cws-cal-layer{padding:10px 12px;border-radius:12px;border:1px solid oklch(0.9 0.003 95);background:oklch(0.996 0.001 95);text-align:left;font:500 13px/18px ${FONT};color:var(--cws-ink);cursor:pointer}
.cws-cal-layer.on{border-color:oklab(0.72 -0.02 0.01 / 0.45);background:oklab(0.96 -0.0003 0.003 / 0.85)}
.cws-cal-main{flex:1;min-width:0}
.cws-cal-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px;font:600 14px/20px ${FONT}}
.cws-cal-weekdays{display:grid;grid-template-columns:repeat(7,1fr);gap:4px;margin-bottom:4px;font:500 11px/16px ${FONT};color:var(--cws-muted);text-align:center}
.cws-cal-grid{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}
.cws-cal-cell{min-height:92px;padding:6px;border-radius:10px;border:1px solid oklab(0.9 -0.000261468 0.00298858 / 0.35);background:oklch(0.996 0.001 95);box-sizing:border-box}
.cws-cal-cell.off{opacity:.45;background:oklab(0.96 -0.0002 0.002 / 0.35)}
.cws-cal-cell.today{box-shadow:inset 0 0 0 1px var(--cws-primary)}
.cws-cal-daynum{font:600 11px/16px ${FONT};color:var(--cws-muted)}
.cws-cal-events{display:flex;flex-direction:column;gap:3px;margin-top:4px}
.cws-cal-event{padding:2px 5px;border-radius:6px;background:oklab(0.92 -0.01 0.01 / 0.55);font:400 10px/14px ${FONT};color:var(--cws-ink);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.cws-cal-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:8px}
.cws-cal-week-col{padding:8px;border-radius:12px;border:1px solid oklab(0.9 -0.000261468 0.00298858 / 0.45);background:oklch(0.996 0.001 95);min-height:200px}
.cws-ctx-headrow{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:12px}
.cws-ctx-headrow h2{margin:0;font:600 15px/22px ${FONT}}
.cws-info-feed{display:flex;flex-direction:column;gap:10px}
.cws-info-card{display:block;width:100%;padding:14px 16px;border:1px solid oklch(0.9 0.003 95);border-radius:14.2px;background:oklch(0.996 0.001 95);text-align:left;cursor:pointer;transition:border-color .15s,background-color .15s}
.cws-info-card:hover{border-color:oklch(0.84 0.004 95)}
.cws-info-card.on{border-color:oklab(0.72 -0.02 0.01 / 0.45);background:oklab(0.96 -0.0003 0.003 / 0.85)}
.cws-info-card p{margin:0 0 8px;font:400 14px/21px ${FONT};color:var(--cws-ink)}
.cws-info-card-meta{font:400 12px/16px ${FONT};color:var(--cws-muted)}
.cws-info-card-tags{margin-top:8px;font:500 11px/16px ${FONT};color:oklab(0.515 -0.000139598 0.00399756 / 0.85)}
.cws-list-tabs-ctx button{border:0;background:transparent;padding:0;font:500 11px/16.5px ${FONT};color:oklab(0.515 -0.000139598 0.00399756 / 0.76);cursor:pointer}
.cws-list-tabs-ctx button.on{color:var(--cws-ink);font-weight:600}
.cws-side-note{padding:10px 17px;font:400 12px/18px ${FONT};color:var(--cws-muted)}
@media (max-width:900px){.cws-list-card{width:240px}.cws-col{width:240px;min-width:240px}.cws-lt-overview,.cws-roadmap{grid-template-columns:1fr}.cws-roadmap-board{grid-template-columns:repeat(2,1fr)}}
`

window.__ModuleLoader__.load({
  id: '@local/dsh-shell',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const PRIMARY_TABS = [
      ['cowork', '协作'],
      ['tasks', '任务'],
      ['longterm', '长期'],
    ]
    const SECONDARY_TABS = [
      ['context', '上下文'],
      ['plugins', '插件'],
    ]
    const RAIL_Y = {
      cowork: 166,
      tasks: 224,
      longterm: 282,
      context: 353,
      plugins: 411,
    }
    const COL_DOT = {
      backlog: 'oklch(0.72 0.02 95)',
      ready: 'oklch(0.62 0.12 250)',
      doing: 'oklch(0.74 0.14 85)',
      review: 'oklch(0.68 0.1 305)',
      done: 'oklch(0.62 0.11 162)',
      blocked: 'oklch(0.62 0.14 28)',
      cancelled: 'oklch(0.62 0.02 95)',
    }

    function ensureShellStyles() {
      let el = document.getElementById('cws-shell-css')
      if (!el) {
        el = document.createElement('style')
        el.id = 'cws-shell-css'
        document.head.appendChild(el)
      }
      el.textContent = css
    }

    const shell = {
      listeners: new Set(),
      task: { selected: '', creating: false, listMode: 'board' },
      longterm: { selected: '' },
      context: { selected: '', group: 'raw', source: '', layout: 'cards', sideTab: 'collect', day: '' },
      captureOpen: false,
      bump() { shell.listeners.forEach(fn => fn()) },
    }

    function useShell() {
      const [, tick] = React.useState(0)
      React.useEffect(() => {
        const fn = () => tick(n => n + 1)
        shell.listeners.add(fn)
        return () => shell.listeners.delete(fn)
      }, [])
      return shell
    }

    function useRoute() {
      const [route, setRoute] = React.useState(() => localStorage.getItem('mlh-route') || 'tasks')
      React.useEffect(() => {
        const sync = () => setRoute(localStorage.getItem('mlh-route') || 'tasks')
        window.addEventListener('mlh-route', sync)
        return () => window.removeEventListener('mlh-route', sync)
      }, [])
      return route
    }

    function useJson(url, deps) {
      const [state, setState] = React.useState({ data: null, error: '', loading: true })
      const reload = React.useCallback(() => {
        fetch(url, { credentials: 'same-origin' }).then(response => {
          if (!response.ok) throw new Error(url + ' ' + response.status)
          return response.json()
        }).then(data => setState({ data, error: '', loading: false }))
          .catch(error => setState({ data: null, error: String(error.message || error), loading: false }))
      }, deps || [url])
      React.useEffect(() => {
        reload()
        const onFocus = () => reload()
        window.addEventListener('focus', onFocus)
        return () => window.removeEventListener('focus', onFocus)
      }, [reload])
      return { ...state, reload }
    }

    function post(url, body) {
      return fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(async response => {
        const data = await response.json()
        if (!response.ok || data.error) throw new Error(data.error || response.status)
        return data
      })
    }

    const icons = {
      cowork: h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true }, [
        h('path', { key: 'a', d: 'M8 10a3 3 0 1 0-3-3 3 3 0 0 0 3 3Zm8 1a2.5 2.5 0 1 0-2.5-2.5A2.5 2.5 0 0 0 16 11ZM4 19v-1a4 4 0 0 1 4-4h1a4 4 0 0 1 4 4v1' }),
        h('path', { key: 'b', d: 'M16 14a3.5 3.5 0 0 1 3.5 3.5V19' }),
      ]),
      tasks: h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true }, [
        h('path', { key: 'a', d: 'M9 7h10M9 12h10M9 17h10' }),
        h('path', { key: 'b', d: 'M5 7h.01M5 12h.01M5 17h.01' }),
      ]),
      longterm: h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true }, [
        h('circle', { key: 'a', cx: 12, cy: 12, r: 8 }),
        h('path', { key: 'b', d: 'M12 8v4l3 2' }),
      ]),
      context: h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true }, [
        h('path', { key: 'a', d: 'M6 4h9l3 3v13H6z' }),
        h('path', { key: 'b', d: 'M15 4v3h3M8 12h8M8 16h6' }),
      ]),
      plugins: h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true }, [
        h('path', { key: 'a', d: 'M9 8V4h6v4M8 8h8v4a4 4 0 0 1-8 0zM12 16v4' }),
      ]),
      settings: h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, 'aria-hidden': true }, [
        h('circle', { key: 'a', cx: 12, cy: 12, r: 3 }),
        h('path', { key: 'b', d: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4' }),
      ]),
    }

    function railTop(route) {
      return RAIL_Y[route] ?? RAIL_Y.tasks
    }

    function railButton(id, label, route, navigate) {
      return h('button', {
        key: id,
        type: 'button',
        className: 'cws-rail-item' + (route === id ? ' on' : ''),
        style: { top: RAIL_Y[id] + 'px' },
        'aria-current': route === id ? 'page' : undefined,
        onClick: () => navigate(id),
      }, [icons[id], h('span', { key: 't' }, label)])
    }

    function ShellSidebar({ navigate }) {
      const route = useRoute()
      const s = useShell()
      const board = useJson(route === 'tasks' ? '/api/longterm/tasks' : '/api/longterm/board', [route, s.task.listMode])
      const tasks = route === 'tasks' && Array.isArray(board.data) ? board.data : []
      const goals = route === 'longterm' && board.data && board.data.goals ? board.data.goals : []
      const showIndicator = route !== 'settings' && RAIL_Y[route] !== undefined
      const indicatorTop = railTop(route)

      return h('div', { className: 'cws-sidebar' }, [
        h('div', { key: 'rail', className: 'cws-rail' }, [
          h('button', { key: 'org', type: 'button', className: 'cws-rail-org', 'aria-label': '组织' }, h('span', { className: 'cws-rail-org-inner' }, '演')),
          h('nav', { key: 'nav', className: 'cws-rail-nav', 'aria-label': '主导航' }, [
            showIndicator ? h('span', { key: 'ind', className: 'cws-rail-indicator', style: { top: indicatorTop + 'px' } }) : null,
            ...PRIMARY_TABS.map(([id, label]) => railButton(id, label, route, navigate)),
            h('hr', { key: 'sep', className: 'cws-rail-sep' }),
            ...SECONDARY_TABS.map(([id, label]) => railButton(id, label, route, navigate)),
          ]),
          h('div', { key: 'foot', className: 'cws-rail-foot' }, h('button', {
            type: 'button',
            className: 'cws-rail-item' + (route === 'settings' ? ' on' : ''),
            style: { position: 'static' },
            'aria-label': '设置',
            title: '设置',
            onClick: () => navigate('settings'),
          }, icons.settings)),
        ]),
        h('div', { key: 'list', className: 'cws-list-card' }, listPanel(route, { tasks, goals, board, s, navigate })),
      ])
    }

    function listPanel(route, ctx) {
      if (route === 'tasks') return taskListPanel(ctx)
      if (route === 'longterm') return longtermListPanel(ctx)
      if (route === 'context') return contextListPanel(ctx)
      if (route === 'plugins') return h('div', { className: 'cws-list-head' }, [h('h2', { className: 'cws-list-title' }, '插件'), h('p', { className: 'cws-list-desc' }, '当前 profile 中的 bundle 列表')])
      if (route === 'settings') return h('div', { className: 'cws-list-head' }, [h('h2', { className: 'cws-list-title' }, '设置'), h('p', { className: 'cws-list-desc' }, '账号、采集、记忆与秘书')])
      return h('div', { className: 'cws-list-head' }, [h('h2', { className: 'cws-list-title' }, '协作'), h('p', { className: 'cws-list-desc' }, '会话在右侧主区域；左侧仅保留导航与上下文列表位。')])
    }

    function taskListPanel({ tasks, board, s }) {
      return [
        h('div', { key: 'h', className: 'cws-list-head' }, [
          h('h2', { className: 'cws-list-title' }, '任务'),
          h('p', { className: 'cws-list-desc' }, '切换任务视图与筛选。'),
        ]),
        h('div', { key: 'tabs', className: 'cws-list-tabs' }, ['Issues', '全部任务', 'Projects'].map(text => h('span', { key: text }, text))),
        h('div', { key: 'body', className: 'cws-list-body' }, [
          board.error ? h('p', { key: 'e', className: 'cws-muted', style: { padding: '0 17px' } }, board.error) : null,
          h('button', {
            key: 'all',
            type: 'button',
            className: 'cws-list-row cws-list-row-all' + (s.task.listMode === 'board' ? ' on' : ''),
            onClick: () => { s.task.listMode = 'board'; shell.bump() },
          }, [
            h('span', { key: 'l', className: 'cws-list-row-label' }, '全部任务'),
            h('span', { key: 'c', className: 'cws-list-row-count' }, String(tasks.length)),
          ]),
          h('button', {
            key: 'sched',
            type: 'button',
            className: 'cws-list-row' + (s.task.listMode === 'schedule' ? ' on' : ''),
            onClick: () => { s.task.listMode = 'schedule'; shell.bump() },
          }, '定时任务'),
        ]),
      ]
    }

    function longtermListPanel({ goals, board, s }) {
      const [query, setQuery] = React.useState('')
      const filtered = goals.filter(item => {
        const q = query.trim().toLowerCase()
        if (!q) return true
        return String(item.id || '').toLowerCase().includes(q) || String(item.title || '').toLowerCase().includes(q)
      })
      React.useEffect(() => {
        if (goals.length && !s.longterm.selected) {
          s.longterm.selected = goals[0].id
          shell.bump()
        }
      }, [goals.length, s.longterm.selected])
      return [
        h('div', { key: 'h', className: 'cws-list-head' }, [
          h('h2', { className: 'cws-list-title' }, '长期'),
          h('p', { className: 'cws-list-desc' }, '进行中的规划与路线图'),
        ]),
        h('div', { key: 'tools', className: 'cws-list-tools' }, h('input', {
          type: 'search',
          className: 'cws-list-search',
          placeholder: '搜索长期目标…',
          value: query,
          'aria-label': '搜索长期目标',
          onChange: event => setQuery(event.target.value),
        })),
        h('div', { key: 'body', className: 'cws-list-body' }, [
          board.error ? h('p', { key: 'e', className: 'cws-muted', style: { padding: '0 17px' } }, board.error) : null,
          ...filtered.map(item => h('button', {
            key: item.id,
            type: 'button',
            className: 'cws-list-row' + (s.longterm.selected === item.id ? ' on' : ''),
            onClick: () => { s.longterm.selected = item.id; shell.bump() },
          }, [
            h('div', { key: 'b', className: 'cws-lt-row-body' }, [
              h('strong', { key: 't' }, item.title || item.id),
              h('span', { key: 'm', className: 'cws-lt-row-meta' }, [shortGoalId(item.id), item.status || '未知'].filter(Boolean).join(' · ')),
            ]),
          ])),
          filtered.length ? null : h('p', { key: 'empty', className: 'cws-muted', style: { padding: '0 17px' } }, goals.length ? '没有匹配的目标' : '还没有长期目标'),
        ]),
      ]
    }

    function contextListPanel({ s }) {
      const kinds = ['capture', 'machine', 'subscription', 'feedback']
      const sideTab = s.context.sideTab || 'collect'
      return [
        h('div', { key: 'h', className: 'cws-list-head' }, [
          h('h2', { className: 'cws-list-title' }, '上下文'),
          h('p', { className: 'cws-list-desc' }, '收集器与范围'),
        ]),
        h('div', { key: 'tabs', className: 'cws-list-tabs cws-list-tabs-ctx', style: { gap: 14 } }, [
          h('button', {
            key: 'collect', type: 'button', className: sideTab === 'collect' ? 'on' : '',
            onClick: () => { s.context.sideTab = 'collect'; shell.bump() },
          }, '规则'),
          h('button', {
            key: 'settings', type: 'button', className: sideTab === 'settings' ? 'on' : '',
            onClick: () => { s.context.sideTab = 'settings'; shell.bump() },
          }, '设置'),
        ]),
        sideTab === 'settings' ? h('div', { key: 'side', className: 'cws-side-note' }, [
          h('p', { key: 't' }, '采集开关与秘书配置在「设置」主区；这里只保留范围入口。'),
          h('button', {
            key: 'open', type: 'button', className: 'cws-list-row', style: { marginTop: 10 },
            onClick: () => { localStorage.setItem('mlh-route', 'settings'); shell.bump(); window.dispatchEvent(new Event('mlh-route')) },
          }, '打开设置'),
        ]) : h('div', { key: 'body', className: 'cws-list-body' }, [
          h('p', { key: 'lbl', className: 'cws-muted', style: { padding: '4px 17px 0', fontSize: 11 } }, '来源筛选'),
          h('button', {
            key: 'raw', type: 'button',
            className: 'cws-list-row' + (s.context.group === 'raw' && !s.context.source ? ' on' : ''),
            onClick: () => { s.context.group = 'raw'; s.context.source = ''; shell.bump() },
          }, '全部原始记录'),
          ...kinds.map(kind => h('button', {
            key: kind,
            type: 'button',
            className: 'cws-list-row' + (s.context.group === 'raw' && s.context.source === kind ? ' on' : ''),
            onClick: () => { s.context.group = 'raw'; s.context.source = kind; shell.bump() },
          }, sourceKindLabel(kind))),
          h('p', { key: 'mem', className: 'cws-muted', style: { padding: '8px 17px 0', fontSize: 11 } }, '记忆'),
          h('button', { key: 'notes', type: 'button', className: 'cws-list-row' + (s.context.group === 'notes' ? ' on' : ''), onClick: () => { s.context.group = 'notes'; shell.bump() } }, '记忆笔记'),
          h('button', { key: 'wiki', type: 'button', className: 'cws-list-row' + (s.context.group === 'wiki' ? ' on' : ''), onClick: () => { s.context.group = 'wiki'; shell.bump() } }, '知识库'),
          h('button', { key: 'core', type: 'button', className: 'cws-list-row' + (s.context.group === 'core' ? ' on' : ''), onClick: () => { s.context.group = 'core'; shell.bump() } }, '核心记忆'),
          h('button', { key: 'dream', type: 'button', className: 'cws-list-row' + (s.context.group === 'dreams' ? ' on' : ''), onClick: () => { s.context.group = 'dreams'; shell.bump() } }, '整理记录'),
        ]),
      ]
    }

    function ShellMain({ navigate, openSession }) {
      const route = useRoute()
      const s = useShell()
      React.useEffect(() => {
        const onKey = event => { if (event.key === 'Escape') { s.task.creating = false; s.captureOpen = false; shell.bump() } }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [s])

      let body = null
      if (route === 'tasks') body = h(TasksMain, { openSession, s })
      else if (route === 'longterm') body = h(LongtermMain, { openSession, s })
      else if (route === 'context') body = h(ContextMain, { s })
      else if (route === 'plugins') body = h(PluginsMain, null)
      else if (route === 'settings') body = h(SettingsMain, null)
      else body = h('div', { className: 'cws-main-scroll' }, h('p', { className: 'cws-muted' }, '协作会话由宿主原生面板承载。'))

      return h('div', { className: 'cws-page' }, [
        h('div', { className: 'cws-center' }, h('div', { className: 'cws-main-card', style: { position: 'relative' } }, body)),
      ])
    }

    function ScheduleMain({ schedules, s }) {
      const rows = Array.isArray(schedules.data) ? schedules.data.filter(item => !item.error) : []
      const [cursor, setCursor] = React.useState(() => startOfMonth(new Date()))
      const [mode, setMode] = React.useState('month')
      const [layer, setLayer] = React.useState('all')
      const layers = [{ id: 'all', label: '全部日程' }].concat(
        [...new Set(rows.map(item => item.kind).filter(Boolean))].map(kind => ({ id: kind, label: sourceKindLabel(kind) || kind })),
      )
      const filtered = layer === 'all' ? rows : rows.filter(item => item.kind === layer)
      return [
        h('header', { key: 'bar', className: 'cws-toolbar' }, h('h1', null, '日历')),
        h('div', { key: 'sub', className: 'cws-page-subbar' }, [
          h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => setCursor(startOfMonth(new Date())) }, '今天'),
          h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => setCursor(addMonths(cursor, -1)) }, '上一月'),
          h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => setCursor(addMonths(cursor, 1)) }, '下一月'),
          h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => { s.task.listMode = 'board'; shell.bump() } }, '返回看板'),
          h('div', { key: 'm', className: 'cws-row', style: { marginLeft: 'auto' } }, [
            ['month', '月'], ['week', '周'],
          ].map(([id, label]) => h('button', {
            key: id, type: 'button', className: 'cws-btn-ghost', style: { fontWeight: mode === id ? 600 : 500 },
            onClick: () => setMode(id),
          }, label))),
        ]),
        h('div', { key: 'body', className: 'cws-main-scroll cws-lt-scroll' }, scheduleView(h, { data: filtered, error: schedules.error }, cursor, mode, layers, layer, setLayer)),
      ]
    }

    function TasksMain({ openSession, s }) {
      const board = useJson('/api/longterm/tasks', [])
      const schedules = useJson('/api/schedules', [])
      const tasks = Array.isArray(board.data) ? board.data : []
      const [search, setSearch] = React.useState('')
      const filteredTasks = React.useMemo(() => {
        const q = search.trim().toLowerCase()
        if (!q) return tasks
        return tasks.filter(task => (
          (task.title || '').toLowerCase().includes(q)
          || String(task.identifier || task.id || '').toLowerCase().includes(q)
        ))
      }, [tasks, search])
      const current = tasks.find(task => task.id === s.task.selected) || null
      const doingCount = tasks.filter(t => t.phase === 'executing' || t.phase === 'revising').length

      if (s.task.listMode === 'schedule') {
        return h(ScheduleMain, { schedules, s })
      }

      return [
        h('header', { key: 'top', className: 'cws-toolbar' }, [
          h('h1', { key: 't' }, '任务跟踪'),
          h('input', {
            key: 'q',
            type: 'search',
            className: 'cws-toolbar-search',
            placeholder: '搜索任务...',
            value: search,
            'aria-label': '搜索任务',
            onChange: event => setSearch(event.target.value),
          }),
          h('div', { key: 'a', className: 'cws-toolbar-actions' }, h('button', {
            key: 'n',
            type: 'button',
            className: 'cws-btn-primary cws-btn-create',
            onClick: () => { s.task.creating = true; shell.bump() },
          }, [
            h('span', { key: 't' }, '创建任务'),
            h('span', { key: 'p', className: 'cws-btn-create-plus', 'aria-hidden': true }, '+'),
          ])),
        ]),
        current
          ? h('div', { key: 'detail', className: 'cws-main-scroll' }, taskDetail(h, current, () => { s.task.selected = ''; shell.bump() }, openSession))
          : [
            h('div', { key: 'sub', className: 'cws-subbar' }, [
              h('div', { className: 'cws-toolbar-meta' }, '任务 · ' + doingCount + ' 进行中'),
              h('div', { className: 'cws-subbar-actions' }, [
                h('button', { type: 'button', className: 'cws-btn-ghost cws-btn-subtool' }, '筛选'),
                h('button', { type: 'button', className: 'cws-btn-ghost cws-btn-subtool' }, '排序'),
                h('button', { type: 'button', className: 'cws-btn-ghost cws-btn-subtool' }, '显示'),
              ]),
            ]),
            h('div', { key: 'board', className: 'cws-board-pane' }, [
              board.error ? h('p', { className: 'cws-muted' }, board.error) : null,
              board.loading ? h('p', { className: 'cws-muted' }, '正在读取任务') : h(TaskBoard, { tasks: filteredTasks, onSelect: id => { s.task.selected = id; shell.bump() } }),
            ]),
          ],
        s.task.creating ? h('div', { key: 'modal', className: 'cws-modal-backdrop', onClick: () => { s.task.creating = false; shell.bump() } },
          h('div', { onClick: e => e.stopPropagation() }, h(CreateTaskForm, {
            onClose: () => { s.task.creating = false; shell.bump() },
            onCreated: () => board.reload(),
          })),
        ) : null,
      ]
    }

    function columnHead(id, label, count) {
      return h('div', { className: 'cws-col-head' }, [
        h('div', { className: 'cws-col-head-left' }, [
          h('span', { className: 'cws-col-dot', style: { background: COL_DOT[id] || COL_DOT.backlog } }),
          h('span', { className: 'cws-col-name' }, label),
          h('span', { className: 'cws-col-count' }, count),
        ]),
        h('button', { type: 'button', className: 'cws-col-add', 'aria-label': '添加' }, '+'),
      ])
    }

    function taskPhaseLabel(phase) {
      const labels = {
        backlog: '积压', ready: '待办', executing: '进行中', revising: '修订中', reviewing: '评审中',
        accepted: '已验收', blocked: '阻塞', cancelled: '已取消',
      }
      return labels[phase] || phase || '未知'
    }

    function taskCard(task, onSelect) {
      return h('button', {
        key: task.id,
        type: 'button',
        className: 'cws-kcard',
        onClick: () => onSelect(task.id),
      }, [
        h('div', { className: 'cws-kcard-id' }, task.identifier || task.id),
        h('div', { className: 'cws-kcard-title' }, task.title || '未命名'),
        h('div', { className: 'cws-kcard-meta' }, taskPhaseLabel(task.phase)),
      ])
    }

    function TaskBoard({ tasks, onSelect }) {
      function renderColumn(id, label, pred) {
        const rows = tasks.filter(pred)
        return h('div', { key: id, className: 'cws-col' }, [
          columnHead(id, label, rows.length),
          h('div', { className: 'cws-lane' }, rows.map(task => taskCard(task, onSelect))),
        ])
      }

      const core4 = [
        ['backlog', '积压', task => task.phase === 'backlog'],
        ['ready', '待办', task => task.phase === 'ready'],
        ['doing', '进行中', task => task.phase === 'executing' || task.phase === 'revising'],
        ['review', '评审中', task => task.phase === 'reviewing'],
      ]
      const tailCols = [['done', '完成', task => task.phase === 'accepted']]
      if (tasks.some(task => task.phase === 'blocked')) tailCols.push(['blocked', '阻塞', task => task.phase === 'blocked'])
      if (tasks.some(task => task.phase === 'cancelled')) tailCols.push(['cancelled', '已取消', task => task.phase === 'cancelled'])

      return h('div', { className: 'cws-board-scroll' }, h('div', { className: 'cws-board-row' }, [
        h('div', { key: 'core', className: 'cws-board-core' }, core4.map(([id, label, pred]) => renderColumn(id, label, pred))),
        h('div', { key: 'more', className: 'cws-board-more' }, tailCols.map(([id, label, pred]) => renderColumn(id, label, pred))),
      ]))
    }

    function CreateTaskForm({ onClose, onCreated }) {
      // 宿主未暴露可用模型列表 API；暂以文本字段提交 modelRoute，待 ctx.models 或等价接口接入后改为选择器。
      const [form, setForm] = React.useState({
        title: '', objective: '', workspace: '',
        executorModel: '', reviewerModel: '',
        executorInstruction: '', reviewerInstruction: '',
      })
      const [error, setError] = React.useState('')
      function set(key, value) { setForm(current => ({ ...current, [key]: value })) }
      return h('form', {
        className: 'cws-modal',
        onSubmit: event => {
          event.preventDefault()
          post('/api/longterm/tasks', form).then(() => { onCreated(); onClose() }).catch(reason => setError(String(reason.message || reason)))
        },
      }, [
        h('h2', { key: 'h', style: { margin: '0 0 12px', fontSize: '16px' } }, '创建任务'),
        field(h, '标题', form.title, value => set('title', value)),
        field(h, '目标', form.objective, value => set('objective', value), true),
        field(h, '工作区', form.workspace, value => set('workspace', value)),
        field(h, '执行模型（留空用宿主默认）', form.executorModel, value => set('executorModel', value)),
        field(h, '验收模型（留空用宿主默认）', form.reviewerModel, value => set('reviewerModel', value)),
        field(h, '执行说明', form.executorInstruction, value => set('executorInstruction', value), true),
        field(h, '验收说明', form.reviewerInstruction, value => set('reviewerInstruction', value), true),
        error ? h('p', { key: 'e', className: 'cws-muted' }, error) : null,
        h('div', { key: 'a', className: 'cws-row' }, [
          h('button', { key: 'c', type: 'button', className: 'cws-btn-ghost', onClick: onClose }, '取消'),
          h('button', { key: 's', type: 'submit', className: 'cws-btn-primary' }, '创建'),
        ]),
      ])
    }

    function LongtermMain({ openSession, s }) {
      const selected = s.longterm.selected
      const board = useJson('/api/longterm/board' + (selected ? '?id=' + encodeURIComponent(selected) : ''), [selected])
      const goal = board.data && board.data.goal
      const [tab, setTab] = React.useState('overview')
      const headTitle = goal ? (shortGoalId(goal.id) + ' · ' + (goal.title || '未命名')) : '长期'
      return [
        h('header', { key: 'bar', className: 'cws-toolbar' }, h('h1', null, headTitle)),
        goal ? h('nav', { key: 'crumb', className: 'cws-page-crumb', 'aria-label': '面包屑' }, [
          h('span', { key: 'r' }, '长期'),
          h('span', { key: 's', 'aria-hidden': true }, '/'),
          h('strong', { key: 'c' }, headTitle),
        ]) : null,
        goal ? h('div', { key: 'tabs', className: 'cws-page-tabs', role: 'tablist' }, [
          ['overview', 'Overview'], ['roadmap', 'Roadmap'],
        ].map(([name, label]) => h('button', {
          key: name, type: 'button', role: 'tab', className: 'cws-page-tab' + (tab === name ? ' on' : ''),
          'aria-selected': tab === name,
          onClick: () => setTab(name),
        }, label))) : null,
        h('div', { key: 'body', className: 'cws-main-scroll cws-lt-scroll' }, [
          board.error ? h('p', { className: 'cws-muted' }, board.error) : null,
          goal
            ? (tab === 'overview' ? overview(h, goal, openSession) : roadmap(h, goal))
            : h('p', { className: 'cws-muted' }, board.loading ? '正在读取' : '在左侧选择一个长期目标'),
        ]),
      ]
    }

    function ContextMain({ s }) {
      const source = s.context.source
      const records = useJson('/api/context/records' + (source ? '?sourceKind=' + source : ''), [source, s.context.group])
      const notes = useJson('/api/memory/notes?scope=global', [s.context.group])
      const wiki = useJson('/api/memory/wiki?scope=global', [s.context.group])
      const core = useJson('/api/memory/core?scope=global', [s.context.group])
      const dreams = useJson('/api/memory/dreams', [s.context.group])
      const rows = Array.isArray(records.data) ? records.data : []
      const dayKey = s.context.day || formatDayKey(new Date())
      const filteredRows = s.context.group === 'raw'
        ? rows.filter(row => !s.context.day || formatDayKey(new Date(row.occurredAt)) === dayKey)
        : rows
      function shiftDay(delta) {
        const base = s.context.day ? new Date(s.context.day + 'T12:00:00') : new Date()
        base.setDate(base.getDate() + delta)
        s.context.day = formatDayKey(base)
        shell.bump()
      }
      function toggleContext(id) {
        s.context.selected = s.context.selected === id ? '' : id
        shell.bump()
      }
      const feedItems = s.context.group === 'raw'
        ? filteredRows.map(row => contextInfoCard(h, row, s.context.selected === row.id, () => toggleContext(row.id)))
        : memoryInfoCards(h, s.context.group, { notes, wiki, core, dreams }, s.context.selected, toggleContext)
      return [
        h('header', { key: 'bar', className: 'cws-toolbar' }, h('h1', null, '上下文')),
        h('div', { key: 'sub', className: 'cws-page-subbar' }, [
          h('span', { className: 'cws-toolbar-meta' }, '信息卡片'),
          s.context.group === 'raw' ? h('div', { className: 'cws-row' }, [
            h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => shiftDay(-1) }, '更早'),
            h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => { s.context.day = formatDayKey(new Date()); shell.bump() } }, formatDayLabel(dayKey)),
            h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => shiftDay(1) }, '下一天'),
          ]) : null,
        ]),
        h('div', { key: 'body', className: 'cws-main-scroll cws-lt-scroll' }, [
          records.error && s.context.group === 'raw' ? h('p', { className: 'cws-muted' }, records.error) : null,
          h('div', { className: 'cws-ctx-headrow' }, h('h2', null, '信息卡片')),
          h('div', { className: 'cws-info-feed' }, feedItems.length ? feedItems : h('p', { className: 'cws-muted' }, '暂无记录')),
        ]),
      ]
    }

    function PluginsMain() {
      const data = useJson('/api/shell/plugins', [])
      const bundles = data.data && data.data.bundles || []
      return [
        h('header', { key: 'bar', className: 'cws-toolbar' }, h('h1', null, '插件')),
        h('div', { key: 'body', className: 'cws-main-scroll' }, [
          h('p', { className: 'cws-muted' }, (data.data && data.data.note) || data.error || '正在读取 profile'),
          ...bundles.map(name => h('div', { key: name, className: 'cws-card-block', style: { marginBottom: 10 } }, name)),
        ]),
      ]
    }

    function SettingsMain() {
      const timeline = useJson('/api/context/timeline', [])
      const secretary = useJson('/api/secretary', [])
      const [error, setError] = React.useState('')
      const config = timeline.data && timeline.data.config
      return [
        h('header', { key: 'bar', className: 'cws-toolbar' }, h('h1', null, '设置')),
        h('div', { key: 'body', className: 'cws-main-scroll' }, [
          h('section', { className: 'cws-section' }, [
            h('h3', null, '账号与余额'),
            h('p', { className: 'cws-muted' }, '余额和登录状态在宿主账号里。'),
          ]),
          h('section', { className: 'cws-section' }, [
            h('h3', null, '本机时间线'),
            h('p', null, config ? ('采集 ' + (config.enabled ? '开' : '关') + ' · 暂停 ' + (config.paused ? '是' : '否')) : (timeline.error || '正在读取')),
            h('div', { className: 'cws-row' }, [
              h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => post('/api/context/timeline', { enabled: true }).catch(r => setError(String(r.message || r))) }, '同意采集前台应用'),
              h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => post('/api/context/timeline', { enabled: false, paused: true }).catch(r => setError(String(r.message || r))) }, '关闭'),
            ]),
          ]),
          h('section', { className: 'cws-section' }, [
            h('h3', null, '秘书'),
            h('p', null, secretary.data && secretary.data.config ? (secretary.data.config.enabled ? '启用 · ' + secretary.data.config.model : '已停用') : (secretary.error || '')),
            h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => post('/api/secretary', { enabled: false }).catch(r => setError(String(r.message || r))) }, '停用秘书'),
          ]),
          error ? h('p', null, error) : null,
        ]),
      ]
    }

    function CaptureOverlay() {
      const s = useShell()
      const [text, setText] = React.useState('')
      const [error, setError] = React.useState('')
      const schedules = useJson('/api/schedules', [])
      const secretary = useJson('/api/secretary', [])
      const [tab, setTab] = React.useState('overview')
      if (!s.captureOpen) {
        return h('div', { className: 'cws-capture-layer' }, h('button', {
          type: 'button',
          className: 'cws-capture-btn',
          'aria-label': '随手记',
          title: '随手记',
          onClick: () => { s.captureOpen = true; shell.bump() },
        }, h('svg', { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8 }, h('path', { d: 'M12 5v14M5 12h14' }))))
      }
      return h('div', { className: 'cws-capture-layer' }, h('div', {
        className: 'cws-capture-panel',
        onClick: e => e.stopPropagation(),
      }, [
        h('div', { className: 'cws-row', style: { marginBottom: 8 } }, [
          h('button', { type: 'button', className: 'cws-btn-ghost', style: { color: '#ddd8cc' }, onClick: () => setTab('overview') }, '总览'),
          h('button', { type: 'button', className: 'cws-btn-ghost', style: { color: '#ddd8cc' }, onClick: () => setTab('capture') }, '捕捉'),
          h('button', { type: 'button', className: 'cws-btn-ghost', style: { color: '#ddd8cc', marginLeft: 'auto' }, onClick: () => { s.captureOpen = false; shell.bump() } }, '关闭'),
        ]),
        tab === 'overview' ? h('div', null, [
          h('div', { className: 'cws-muted', style: { color: '#8a8478' } }, '今日日程'),
          ...(Array.isArray(schedules.data) ? schedules.data.slice(0, 4).map(item => h('div', { key: item.id }, (item.title || item.id) + ' · ' + (item.status || ''))) : [h('p', { key: 'se' }, schedules.error || '没有日程')]),
        ]) : h('form', {
          onSubmit: event => {
            event.preventDefault()
            post('/api/context/records', { sourceKind: 'capture', text, idempotencyKey: 'ui-' + Date.now(), sourceRef: 'quick-capture' })
              .then(() => { s.captureOpen = false; shell.bump() })
              .catch(reason => setError(String(reason.message || reason)))
          },
        }, [
          h('textarea', { value: text, onChange: event => setText(event.target.value), placeholder: '记下来' }),
          error ? h('p', null, error) : null,
          h('button', { type: 'submit', className: 'cws-btn-primary', style: { marginTop: 8 } }, '保存'),
        ]),
      ]))
    }

    return {
      inject: ['slots', 'layout', 'uiWorkspace'],
      apply(ctx) {
        const openSession = id => ctx.uiWorkspace.openSession(id)
        const navigate = route => {
          localStorage.setItem('mlh-route', route)
          window.dispatchEvent(new Event('mlh-route'))
          if (route === 'cowork') ctx.layout.selectPanel(null)
          else ctx.layout.selectPanel('dsh-shell')
        }

        function registerSlot(label, fn) {
          try {
            return fn()
          } catch (error) {
            console.error('[dsh-shell] slot registration failed:', label, error)
            throw error
          }
        }

        ensureShellStyles()

        try { ctx.layout.setSidebarWidth(342) } catch (error) { console.error('[dsh-shell] setSidebarWidth(342) failed', error) }

        ctx.slots.inject('sidebar', () => registerSlot('sidebar', () => ctx.slots.register(
          { name: 'sidebar', priority: -1 },
          props => h(ShellSidebar, { ...props, navigate }),
        )))
        ctx.slots.inject('main', () => registerSlot('main/dsh-shell', () => ctx.slots.register(
          { name: 'main', key: 'dsh-shell' },
          () => h(ShellMain, { navigate, openSession }),
        )))
        ctx.slots.inject('shell.overlay', () => registerSlot('shell.overlay/cws-capture', () => ctx.slots.register(
          { name: 'shell.overlay', id: 'cws-capture' },
          CaptureOverlay,
        )))

        const initial = localStorage.getItem('mlh-route') || 'tasks'
        navigate(initial)
        window.addEventListener('mlh-route', () => {
          const route = localStorage.getItem('mlh-route') || 'tasks'
          try {
            if (route === 'cowork') ctx.layout.selectPanel(null)
            else ctx.layout.selectPanel('dsh-shell')
          } catch (error) { console.error(error) }
        })
      },
    }
  },
})

function field(h, label, value, onChange, area) {
  return h('label', { key: label, className: 'cws-field' }, [
    h('span', { key: 'l' }, label),
    area ? h('textarea', { key: 'i', value, onChange: event => onChange(event.target.value) }) : h('input', { key: 'i', value, onChange: event => onChange(event.target.value) }),
  ])
}

function shortGoalId(id) {
  const text = String(id || '')
  if (text.length <= 10) return text
  return text.slice(0, 8)
}

function sourceKindLabel(kind) {
  const labels = { capture: '采集', machine: '本机', subscription: '订阅', feedback: '反馈' }
  return labels[kind] || kind || '来源'
}

function formatDayKey(date) {
  const d = date instanceof Date ? date : new Date(date)
  if (Number.isNaN(d.getTime())) return ''
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
}

function formatDayLabel(key) {
  if (!key) return '今天'
  const parts = key.split('-').map(Number)
  if (parts.length < 3) return key
  return parts[1] + '/' + parts[2]
}

function startOfMonth(date) {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

function addMonths(date, months) {
  return new Date(date.getFullYear(), date.getMonth() + months, 1)
}

function scheduleView(h, schedules, cursor, mode, layers, layer, setLayer) {
  const rows = Array.isArray(schedules.data) ? schedules.data : []
  const layerButtons = (layers || [{ id: 'all', label: '全部日程' }]).map(item => h('button', {
    key: item.id,
    type: 'button',
    className: 'cws-cal-layer' + (layer === item.id ? ' on' : ''),
    onClick: () => setLayer && setLayer(item.id),
  }, item.label))
  const body = mode === 'week'
    ? weekCalendar(h, rows, cursor || startOfMonth(new Date()))
    : monthCalendar(h, rows, cursor || startOfMonth(new Date()))
  return h('div', { className: 'cws-cal-layout' }, [
    h('aside', { key: 'layers', className: 'cws-cal-layers' }, [
      h('h3', { style: { margin: '0 0 4px', fontSize: 12, color: 'var(--cws-muted)' } }, '图层'),
      ...layerButtons,
    ]),
    h('div', { key: 'main', className: 'cws-cal-main' }, [
      schedules.error ? h('p', { className: 'cws-muted' }, schedules.error) : null,
      body,
      rows.length ? null : h('p', { className: 'cws-muted', style: { marginTop: 12 } }, '没有读到原生日程'),
    ]),
  ])
}

function monthCalendar(h, rows, monthDate) {
  const year = monthDate.getFullYear()
  const month = monthDate.getMonth()
  const first = new Date(year, month, 1)
  const start = new Date(first)
  start.setDate(1 - ((first.getDay() + 6) % 7))
  const todayKey = formatDayKey(new Date())
  const cells = []
  for (let i = 0; i < 42; i += 1) {
    const day = new Date(start)
    day.setDate(start.getDate() + i)
    const key = formatDayKey(day)
    const inMonth = day.getMonth() === month
    const dayEvents = rows.filter(item => item.scheduledAt && formatDayKey(new Date(item.scheduledAt)) === key)
    cells.push(h('div', {
      key,
      className: 'cws-cal-cell' + (inMonth ? '' : ' off') + (key === todayKey ? ' today' : ''),
    }, [
      h('div', { className: 'cws-cal-daynum' }, String(day.getDate())),
      h('div', { className: 'cws-cal-events' }, dayEvents.slice(0, 3).map(item => h('div', { key: item.id || item.title, className: 'cws-cal-event', title: item.title || '' }, item.title || item.kind || '日程'))),
    ]))
  }
  return h('div', null, [
    h('div', { className: 'cws-cal-head' }, year + ' 年 ' + (month + 1) + ' 月'),
    h('div', { className: 'cws-cal-weekdays' }, ['一', '二', '三', '四', '五', '六', '日'].map(label => h('div', { key: label }, label))),
    h('div', { className: 'cws-cal-grid' }, cells),
  ])
}

function weekCalendar(h, rows, monthDate) {
  const anchor = new Date(monthDate.getFullYear(), monthDate.getMonth(), monthDate.getDate() || 1)
  const start = new Date(anchor)
  start.setDate(anchor.getDate() - ((anchor.getDay() + 6) % 7))
  const cols = []
  for (let i = 0; i < 7; i += 1) {
    const day = new Date(start)
    day.setDate(start.getDate() + i)
    const key = formatDayKey(day)
    const dayEvents = rows.filter(item => item.scheduledAt && formatDayKey(new Date(item.scheduledAt)) === key)
    cols.push(h('div', { key, className: 'cws-cal-week-col' }, [
      h('div', { className: 'cws-cal-daynum' }, (day.getMonth() + 1) + '/' + day.getDate()),
      ...dayEvents.map(item => h('div', { key: item.id || item.title, className: 'cws-cal-event', style: { marginTop: 6, whiteSpace: 'normal' } }, [
        h('strong', { style: { display: 'block', fontSize: 12 } }, item.title || '日程'),
        h('span', { className: 'cws-muted' }, [item.kind, item.status].filter(Boolean).join(' · ')),
      ])),
    ]))
  }
  return h('div', { className: 'cws-cal-week' }, cols)
}

function contextInfoCard(h, row, selected, onToggle) {
  const text = (row.originalText || row.derivedText || row.sourceRef || '没有正文').trim()
  const tags = [row.sourceKind, row.derivedStatus].filter(Boolean).map(t => '#' + t).join(' ')
  return h('button', {
    key: row.id,
    type: 'button',
    className: 'cws-info-card' + (selected ? ' on' : ''),
    onClick: onToggle,
  }, [
    h('p', { key: 't' }, text.length > 420 ? text.slice(0, 420) + '…' : text),
    h('div', { key: 'm', className: 'cws-info-card-meta' }, [
      '类型：' + (row.sourceKind || 'unknown'),
      '状态：' + (row.derivedStatus || row.status || 'active'),
      row.occurredAt ? ('发生：' + new Date(row.occurredAt).toLocaleString()) : '',
    ].filter(Boolean).join(' · ')),
    tags ? h('div', { key: 'g', className: 'cws-info-card-tags' }, tags) : null,
    selected && row.derivedText ? h('p', { key: 'd', className: 'cws-muted', style: { marginTop: 10 } }, '派生：' + row.derivedText) : null,
  ])
}

function memoryInfoCards(h, group, data, selectedId, toggleContext) {
  if (group === 'notes') {
    const notes = Array.isArray(data.notes.data) ? data.notes.data : []
    return notes.map(note => infoCardFromText(h, note.id, note.title || '笔记', note.content || '', '记忆笔记', selectedId === note.id, () => toggleContext(note.id)))
  }
  if (group === 'wiki') {
    const pages = Array.isArray(data.wiki.data) ? data.wiki.data : []
    return pages.map(page => infoCardFromText(h, page.slug, page.slug, page.content || '', '知识库', selectedId === page.slug, () => toggleContext(page.slug)))
  }
  if (group === 'core') {
    const payload = data.core.data
    if (!payload) return [h('p', { key: 'e', className: 'cws-muted' }, data.core.error || '暂无核心记忆')]
    if (typeof payload === 'object') {
      return Object.entries(payload).map(([key, value]) => infoCardFromText(h, key, key, typeof value === 'string' ? value : String(value), '核心记忆', selectedId === key, () => toggleContext(key)))
    }
    return [infoCardFromText(h, 'core', '核心记忆', String(payload), '核心记忆', selectedId === 'core', () => toggleContext('core'))]
  }
  const dreams = Array.isArray(data.dreams.data) ? data.dreams.data : []
  return dreams.map(item => infoCardFromText(h, item.id, item.id, item.summary || item.title || '整理记录', '整理记录', selectedId === item.id, () => toggleContext(item.id)))
}

function infoCardFromText(h, id, title, body, groupLabel, selected, onToggle) {
  const text = String(body || title || '').trim()
  return h('button', {
    key: id,
    type: 'button',
    className: 'cws-info-card' + (selected ? ' on' : ''),
    onClick: onToggle,
  }, [
    h('p', { key: 't' }, text.length > 420 ? text.slice(0, 420) + '…' : text),
    h('div', { key: 'm', className: 'cws-info-card-meta' }, groupLabel + (title && title !== text ? (' · ' + title) : '')),
  ])
}

function taskDetail(h, task, close, openSession) {
  const attempt = (task.attempts || []).find(item => item.sessionId)
  const review = (task.reviews || [])[0]
  const submission = (task.submissions || [])[0]
  return h('article', { className: 'cws-detail' }, [
    h('button', { key: 'c', type: 'button', className: 'cws-btn-ghost', onClick: close }, '返回看板'),
    h('h2', { key: 't' }, task.title || '未命名'),
    h('dl', { className: 'cws-props' }, [
      row(h, '编号', task.identifier || task.id || '未知'),
      row(h, '阶段', task.phase || '未知'),
      row(h, '长期', task.longTermTitle || task.longTermId || '未知'),
      row(h, '目标', task.objective || task.description || '未知'),
    ]),
    h('div', { className: 'cws-section' }, [
      h('h3', null, '执行'),
      row(h, '会话', attempt && attempt.sessionId ? attempt.sessionId : '还没有'),
      attempt && attempt.sessionId ? h('button', { type: 'button', className: 'cws-btn-primary', style: { marginTop: 8 }, onClick: () => openSession(attempt.sessionId) }, '打开执行会话') : null,
    ]),
    h('div', { className: 'cws-section' }, [
      h('h3', null, '验收'),
      row(h, '结论', review && (review.verdict || review.outcome) ? (review.verdict || review.outcome) : (task.evaluation && task.evaluation.verdict) || '未知'),
      row(h, '说明', review && review.summary ? review.summary : (task.evaluation && task.evaluation.summary) || '未知'),
    ]),
    h('div', { className: 'cws-section' }, [
      h('h3', null, '产物'),
      row(h, '提交', submission && submission.summary ? submission.summary : (submission ? '已提交' : '未知')),
      Array.isArray(task.artifacts) && task.artifacts.length
        ? h('ul', null, task.artifacts.map(item => h('li', { key: item.path || item.id || item }, item.path || item.title || String(item))))
        : h('p', { className: 'cws-muted' }, '未知'),
    ]),
  ])
}

function row(h, label, value) {
  return [h('dt', { key: label + '-l' }, label), h('dd', { key: label + '-v' }, String(value))]
}

function overview(h, goal, openSession) {
  const map = goal.map || {}
  const constraints = Array.isArray(map.constraints) ? map.constraints : []
  const fog = Array.isArray(map.fog) ? map.fog : []
  const decisions = Array.isArray(map.decisions) ? map.decisions : (goal.decisionHistory || [])
  const milestones = Array.isArray(goal.milestones) ? goal.milestones : []
  const outOfScope = Array.isArray(map.outOfScope) ? map.outOfScope : []
  return h('div', { className: 'cws-lt-overview' }, [
    h('article', { key: 'brief', className: 'cws-panel' }, [
      h('h3', null, 'Brief'),
      h('p', null, h('strong', null, 'Goal '), map.destination || goal.goal || '尚未填写目标'),
      map.notes ? h('p', null, h('strong', null, 'Background '), map.notes) : null,
      constraints.length ? h('p', null, h('strong', null, 'Constraints '), constraints.join('；')) : null,
      outOfScope.length ? [
        h('h3', null, 'Resources'),
        h('ul', null, outOfScope.map((item, index) => h('li', { key: index }, item))),
      ] : null,
      goal.finalReport ? [h('h3', null, 'Output'), h('p', { className: 'cws-muted' }, String(goal.finalReport).slice(0, 280))] : null,
    ]),
    h('aside', { key: 'side', className: 'cws-panel' }, [
      h('h3', null, '当前认知'),
      fog.length ? h('ul', null, fog.map((item, index) => h('li', { key: index }, item))) : h('p', { className: 'cws-muted' }, '记录已知事实、待解答问题与决策。'),
      decisions.length ? h('ul', null, decisions.slice(0, 6).map((item, index) => h('li', { key: item.taskId || index }, (item.title || item.answer || '决策') + (item.answer ? ('：' + item.answer) : '')))) : null,
      h('h3', null, '验收清单'),
      milestones.length ? h('ul', null, milestones.map(item => h('li', { key: item.id }, (item.title || item.id) + (item.criteria ? (' — ' + item.criteria) : '')))) : h('p', { className: 'cws-muted' }, '暂无清单项。'),
      h('h3', null, 'Owner 会话'),
      goal.dshSessionId
        ? h('button', { type: 'button', className: 'cws-btn-ghost', onClick: () => openSession(goal.dshSessionId) }, '打开长期会话')
        : h('p', { className: 'cws-muted' }, '会话未建立'),
      h('h3', null, '状态'),
      h('p', { className: 'cws-muted' }, [goal.status, goal.counts ? ('进行中 ' + goal.counts.running + ' · 评审 ' + goal.counts.reviewing) : ''].filter(Boolean).join(' · ')),
    ]),
  ])
}

function roadmap(h, goal) {
  const tasks = Array.isArray(goal.tasks) ? goal.tasks : []
  const milestones = Array.isArray(goal.milestones) ? goal.milestones : []
  const phases = [
    ['ready', '待办', task => task.phase === 'ready'],
    ['doing', '进行中', task => task.phase === 'executing' || task.phase === 'revising'],
    ['review', '评审中', task => task.phase === 'reviewing'],
    ['done', '完成', task => task.phase === 'accepted'],
  ]
  function phaseLabel(phase) {
    const labels = { backlog: '积压', ready: '待办', executing: '进行中', revising: '修订中', reviewing: '评审中', accepted: '已验收', blocked: '阻塞', cancelled: '已取消' }
    return labels[phase] || phase || ''
  }
  const other = tasks.filter(task => !phases.some(([, , pred]) => pred(task)))
  return h('div', { className: 'cws-roadmap' }, [
    h('div', { key: 'rail', className: 'cws-roadmap-rail' }, milestones.length
      ? milestones.map(item => h('section', { key: item.id, className: 'cws-roadmap-node' }, [
        h('strong', null, item.title || item.id),
        h('span', null, [item.status, item.criteria].filter(Boolean).join(' · ') || '里程碑'),
      ]))
      : h('p', { className: 'cws-muted' }, '暂无里程碑节点')),
    h('div', { key: 'board', className: 'cws-roadmap-board' }, phases.map(([id, label, pred]) => h('section', { key: id, className: 'cws-roadmap-col' }, [
      h('div', { className: 'cws-roadmap-col-head' }, label),
      ...tasks.filter(pred).map(task => h('div', { key: task.id, className: 'cws-roadmap-task' }, [
        h('strong', null, task.title || task.identifier || task.id),
        h('span', null, phaseLabel(task.phase)),
      ])),
    ])).concat(other.length ? [h('section', { key: 'other', className: 'cws-roadmap-col' }, [
      h('div', { className: 'cws-roadmap-col-head' }, '其它'),
      ...other.map(task => h('div', { key: task.id, className: 'cws-roadmap-task' }, [
        h('strong', null, task.title || task.identifier || task.id),
        h('span', null, phaseLabel(task.phase)),
      ])),
    ])] : [])),
  ])
}
})()