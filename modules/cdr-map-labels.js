export async function install(id) {
  const module = window.__prowork.module(id);
  const tip = document.createElement('div');
  tip.style.cssText = 'font-size:12px;line-height:1.4';
  tip.textContent = 'Teal: towers and sectors. Amber: matched calls and call order. Calls at the same map position can share a label.';
  document.querySelector('#panel-footer .panel-body')?.append(tip);
  module.onTeardown(() => tip.remove());
  module.setController({});
}
