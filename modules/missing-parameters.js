export function markMissing(control, needed = true) {
  const missing = needed && !String(control.value ?? '').trim();
  control.toggleAttribute('data-missing-parameter', missing);
  if (missing) control.setAttribute('aria-invalid', 'true');
  else control.removeAttribute('aria-invalid');
}

export function missingParameterWarning(container, nextAction = 'validate again') {
  const count = [...container.querySelectorAll('[data-missing-parameter]')]
    .filter(control => !control.closest('[hidden]')).length;
  return count ? `Warning: ${count} required ${count === 1 ? 'field is' : 'fields are'} missing. Fill in the highlighted ${count === 1 ? 'field' : 'fields'} and ${nextAction}.` : '';
}

// Either a combined ID or a complete tower/sector pair is enough.
export function markMissingIds(id, site, sector) {
  const split = !id.value && Boolean(site.value || sector.value);
  markMissing(id, !split && !(site.value && sector.value));
  markMissing(site, split);
  markMissing(sector, split);
}
