export async function install(id, config) {
const m=window.__prowork.module(id);const compact=matchMedia('(max-width: 1099px)');let initial;const fit=()=>{if(compact.matches)window.__prowork.setCollapsed('right',true)};initial=setTimeout(fit,0);compact.addEventListener('change',fit);const v=window.__esriView;const map=window.__esriMap;const tid=setTimeout(()=>{if(v.zoom<3) v.goTo({center:[-98.5,39.5],zoom:4},{animate:false}).catch(()=>{})},1200);m.onTeardown(()=>{clearTimeout(initial);clearTimeout(tid);compact.removeEventListener('change',fit)});m.setController({fit});
}
