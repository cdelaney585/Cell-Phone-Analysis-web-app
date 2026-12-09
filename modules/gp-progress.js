// One UI operation at a time, including automatic follow-on jobs and retries.
let active;
export function beginGpProgress(){
  if(active)return null;
  const badge=document.querySelector('#gp-progress');
  const text=badge.querySelector('span');
  const token={};active=token;
  return {
    update(tool,message){if(active!==token)return;badge.dataset.running='true';text.textContent=`${tool}: ${message}`;},
    finish(tool,message){if(active!==token)return;delete badge.dataset.running;text.textContent=`${tool}: ${message}`;active=null;}
  };
}
