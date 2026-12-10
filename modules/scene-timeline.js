import { parameterHelp } from './parameter-help.js';
import { recordSessionAction } from './session-log.js';
export function mountTimelinePlayback(parent,main,getTimes){
  const make=(tag,parent,text)=>{const el=document.createElement(tag);if(text)el.textContent=text;parent.append(el);return el;};
  const root=make('section',parent);root.className='scene-timeline';root.setAttribute('aria-label','Timeline playback');
  const controls=make('div',root);controls.className='scene-timeline-controls';
  const button=(label,action)=>{const el=make('calcite-button',controls,label);el.scale='s';el.appearance='outline';el.addEventListener('click',action);return el;};
  const previous=button('Previous',()=>{pause();step(-1);});
  const play=button('Play',()=>timer===null?start():pause());
  const next=button('Next',()=>{pause();step(1);});
  const reset=button('Full range',()=>{pause();commit(0,main.max);});
  const options=make('details',root);options.className='timeline-options';
  const summary=make('summary',options,'Options');
  summary.setAttribute('aria-label','Timeline options');
  const settings=make('div',options);settings.className='timeline-settings';
  const select=(label,choices)=>{
    const wrap=make('label',settings,label);const el=make('select',wrap);el.setAttribute('aria-label',label);
    for(const [value,text] of choices)el.add(new Option(text,value));
    return el;
  };
  const mode=select('Playback mode',[['step','Step through records'],['all','Show all records at once']]);
  const interval=select('Step interval',[[0,'Each call time'],[15000,'15 seconds'],[30000,'30 seconds'],[60000,'1 minute'],[300000,'5 minutes'],[900000,'15 minutes'],[3600000,'1 hour']]);
  const speed=select('Playback speed',[[1500,'Slow'],[800,'Normal'],[350,'Fast']]);speed.value='800';
  parameterHelp(interval,'How much call time each step covers. Each call time steps through distinct timestamps instead of fixed-duration windows.');
  parameterHelp(speed,'How quickly playback advances to the next step. It does not change the amount of call time in a step.');
  const help=make('p',settings,'2D and 3D share a time range. Playback skips intervals without call records.');
  help.className='scene-timeline-help';
  let timer=null, times=getTimes(), windowTimes=null, windowInterval=null, windows=[];
  function pause(){if(timer!==null){clearInterval(timer);recordSessionAction('Timeline','Playback stopped');}timer=null;play.textContent='Play';}
  function sync(){
    const current=getTimes();if(current!==times){times=current;pause();}
    for(const el of [previous,play,next,reset,mode,interval])el.disabled=main.disabled;
    speed.disabled=main.disabled||mode.value==='all';
  }
  function commit(lo,hi){
    main.minValue=lo;main.maxValue=hi;
    main.dispatchEvent(new CustomEvent('calciteSliderChange',{bubbles:true,detail:{playback:true}}));
    sync();
  }
  function steps(){
    const size=Number(interval.value);
    if(windowTimes===times&&windowInterval===size)return windows;
    windowTimes=times;windowInterval=size;windows=[];
    let lastBucket;
    times.forEach((ts,i)=>{
      const bucket=size?Math.floor((ts-times[0])/size):i;
      if(bucket===lastBucket)windows[windows.length-1][1]=i;
      else windows.push([i,i]);
      lastBucket=bucket;
    });
    return windows;
  }
  function step(direction){
    const list=steps(),lo=main.minValue,hi=main.maxValue;
    const all=lo===0&&hi>=times.length-1;
    const target=all?list[direction>0?0:list.length-1]:direction>0?list.find(([first])=>first>lo):list.findLast(([,last])=>last<lo);
    if(!target)return false;
    commit(...target);return true;
  }
  function start(){
    if(main.disabled||!times.length)return;
    if(mode.value==='all'){
      commit(0,main.max);
      recordSessionAction('Timeline','Play showed all records');
      return;
    }
    if(!step(1))commit(...steps()[0]);
    if(steps().length===1)return;
    play.textContent='Pause';
    timer=setInterval(()=>{if(root.closest('[hidden]')||!step(1))pause();},Number(speed.value));
  }
  main.addEventListener('calciteSliderInput',pause);
  mode.addEventListener('change',()=>{pause();sync();});
  interval.addEventListener('change',pause);
  speed.addEventListener('change',()=>{if(timer!==null){pause();play.textContent='Pause';timer=setInterval(()=>{if(root.closest('[hidden]')||!step(1))pause();},Number(speed.value));}});

  sync();
  return {sync,pause,destroy(){pause();main.removeEventListener('calciteSliderInput',pause);root.remove();}};
}