// Keep completed steps mounted and independently reviewable. Only a change in
// prerequisites promotes a step; ordinary edits never reopen a user-closed step.
export function createCaseSetupStep(id, title, prerequisite = '') {
  const element = document.createElement('section');
  element.className = 'tower-step';
  const heading = document.createElement('h3');
  heading.className = 'tower-step-title';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'case-step-toggle';
  toggle.id = `${id}-toggle`;
  toggle.textContent = title;
  toggle.setAttribute('aria-controls', id);
  heading.append(toggle);
  const hint = document.createElement('p');
  hint.id = `${id}-prerequisite`;
  hint.className = 'case-step-prerequisite';
  hint.textContent = prerequisite;
  const body = document.createElement('div');
  body.id = id;
  body.className = 'case-step-body';
  element.append(heading, hint, body);
  let available;

  function protectFocus(container) {
    // A focused Calcite shadow control is reported as its host here.
    if (container.contains(document.activeElement)) toggle.focus({preventScroll:true});
  }
  function setExpanded(expanded) {
    if (!expanded) protectFocus(body);
    toggle.setAttribute('aria-expanded', String(expanded));
    body.hidden = !expanded;
  }
  function setAvailable(next) {
    if (available === next) return;
    available = next;
    if (next) {
      toggle.removeAttribute('aria-disabled');
      toggle.removeAttribute('aria-describedby');
    } else {
      toggle.setAttribute('aria-disabled', 'true');
      toggle.setAttribute('aria-describedby', hint.id);
    }
    hint.hidden = next;
    setExpanded(next);
  }
  toggle.onclick = () => { if (available) setExpanded(body.hidden); };
  setAvailable(!prerequisite);
  return {element, body, toggle, setAvailable};
}
