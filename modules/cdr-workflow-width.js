export async function install(id, config) {
const m=window.__prowork.module(id);const panel=document.querySelector('#panel-left');const updates={'--calcite-shell-panel-width':'clamp(300px, 39vw, 344px)','--calcite-shell-panel-max-width':'344px'};const restore=[];for(const [k,val] of Object.entries(updates)){const old=panel.style.getPropertyValue(k),p=panel.style.getPropertyPriority(k);panel.style.setProperty(k,val);restore.push(()=>old?panel.style.setProperty(k,old,p):panel.style.removeProperty(k))}m.onTeardown(()=>restore.forEach(fn=>fn()));m.setController(panel);
}
