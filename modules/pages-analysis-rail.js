export function install(id) {
  const module=window.__prowork.module(id);
  const workspace=document.querySelector('#workspace');
  const rail=document.querySelector('#analysis-rail');
  const review=document.querySelector('#panel-right');
  const heading=document.querySelector('#review-heading');
  const footer=document.querySelector('#panel-footer');
  const tools=Object.fromEntries([...rail.querySelectorAll('button[data-panel]')].map(button=>[button.dataset.panel,button]));
  const compact=matchMedia('(max-width: 1020px)');
  const reviewController=window.__app['cdr-workspace'];
  let selected='charts';
  function showReview(kind, reveal=false) {
    selected=kind;
    workspace.classList.toggle('review-closed',!kind);
    review.hidden=!kind;
    for(const key of ['charts','records']) tools[key].setAttribute('aria-expanded',String(kind===key));
    if(!kind){reviewController.review();return;}
    heading.textContent=kind==='records'?'Call records':'Charts';
    reviewController.setReviewMode(kind);
    review.scrollTop=0;
    if(reveal&&compact.matches)review.scrollIntoView({block:'nearest'});
  }
  function showTimeline(show, reveal=false) {
    footer.hidden=!show;
    workspace.classList.toggle('timeline-closed',!show);
    tools.timeline.setAttribute('aria-expanded',String(show));
    if(show&&reveal&&compact.matches)footer.scrollIntoView({block:'nearest'});
  }
  for(const key of ['charts','records'])tools[key].onclick=()=>showReview(selected===key?null:key,true);
  tools.timeline.onclick=()=>showTimeline(footer.hidden,true);
  const escape=event=>{
    if(event.key!=='Escape'||event.defaultPrevented)return;
    if(review.contains(event.target)&&selected){tools[selected].focus();showReview(null);}
    else if(footer.contains(event.target)&&!footer.hidden){tools.timeline.focus();showTimeline(false);}
  };
  workspace.addEventListener('keydown',escape);
  showReview(compact.matches?null:'charts');
  showTimeline(true);
  module.onTeardown(()=>{
    workspace.removeEventListener('keydown',escape);
    for(const button of Object.values(tools))button.onclick=null;
  });
  module.setController({});
}
