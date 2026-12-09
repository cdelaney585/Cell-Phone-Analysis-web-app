export function markMissing(control, needed = true) {
  const missing = needed && !String(control.value ?? '').trim();
  control.toggleAttribute('data-missing-parameter', missing);
  if (missing) control.setAttribute('aria-invalid', 'true');
  else control.removeAttribute('aria-invalid');
}

// Either a combined ID or a complete tower/sector pair is enough.
export function markMissingIds(id, site, sector) {
  const split = !id.value && Boolean(site.value || sector.value);
  markMissing(id, !split && !(site.value && sector.value));
  markMissing(site, split);
  markMissing(sector, split);
}
