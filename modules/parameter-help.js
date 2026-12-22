// Keep help on the actual field without changing its label, layout, or value.
let active;
export function parameterHelp(field, description) {
  field.setAttribute('aria-description', description);
  let timer;
  const close = () => { clearTimeout(timer); if (active?.field === field) active.hide(); };
  const show = () => {
    clearTimeout(timer);
    if (!field.isConnected || !field.getClientRects().length || active?.field === field) return;
    active?.hide();
    const tip = document.createElement('div');
    tip.className = 'parameter-tooltip';
    tip.setAttribute('popover', 'manual');
    tip.setAttribute('aria-hidden', 'true'); // The control already exposes this text as its description.
    tip.textContent = description;
    (field.closest('dialog, calcite-dialog') || document.body).append(tip);
    const listeners = new AbortController();
    const options = {signal:listeners.signal};
    const hide = () => { listeners.abort(); tip.remove(); active = undefined; };
    active = {field, hide};
    tip.showPopover();
    const box = field.getBoundingClientRect(), bounds = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(box.left, innerWidth - bounds.width - 8))}px`;
    const below = box.bottom + 4;
    tip.style.top = `${below + bounds.height + 8 <= innerHeight ? below : Math.max(8, box.top - bounds.height - 4)}px`;
    tip.addEventListener('pointerenter', () => clearTimeout(timer), options);
    tip.addEventListener('pointerleave', close, options);
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
      } else if (event.key !== 'Tab' && event.key !== 'Shift') close();
    }, {...options, capture:true});
    document.addEventListener('pointerdown', close, {...options, capture:true});
    window.addEventListener('scroll', close, {...options, capture:true, passive:true});
    window.addEventListener('resize', close, options);
    // Dynamic forms may replace a focused field without firing focusout.
    const observer = new ResizeObserver(() => { if (!field.getClientRects().length) close(); });
    observer.observe(field);
    options.signal.addEventListener('abort', () => observer.disconnect(), {once:true});
  };
  field.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') timer = setTimeout(show, 350); });
  field.addEventListener('pointerleave', () => { clearTimeout(timer); timer = setTimeout(close, 180); });
  field.addEventListener('focusin', show);
  field.addEventListener('focusout', close);
  return field;
}

export const fieldMeaning = {
  id:'The shared cell-sector key used to match a call record to a tower sector.',
  site:'The identifier for the physical tower site. Paired with the sector ID when no combined cell ID is supplied.',
  sector:'The identifier for an antenna sector at a tower. Paired with the tower ID when no combined cell ID is supplied.',
  network:'The switch or network identifier. When provided, it is included in the key built from tower and sector IDs.',
  x:'The tower’s east–west position in decimal degrees of longitude (−180 to 180).',
  y:'The tower’s north–south position in decimal degrees of latitude (−90 to 90).',
  az:'The center direction of the sector, in degrees clockwise from north.',
  bw:'The angular spread of the modeled sector. Beamwidth format determines whether the value is the full angle or the angle from center to one edge.',
  rad:'The modeled distance from the tower to the outer edge of the sector, in the selected radius unit.',
  time:'The timestamp when the call or event started. Timestamps without an offset use the selected time zone.',
  sub:'The phone number or other identifier of the subscriber associated with the record.',
  dest:'The destination number or identifier recorded for the call. For inbound Links, select a documented other-party column named Other Endpoint. A called number cannot identify the inbound caller.',
  direction:'Incoming or outgoing relative to the mapped subscriber phone, as documented by the provider. Optional: leave unmapped if unknown. Values are displayed as recorded and are not sent to the matching service. Links draws arrows only for explicit Incoming and Outgoing values (any letter case).',
  duration_field:'The elapsed length of the call in seconds.',
  end_time_field:'The timestamp when the call ended. Timestamps without an offset use the selected time zone.',
  location_x_field:'The provider’s estimated horizontal X coordinate (longitude or easting). Map both X and Y.',
  location_y_field:'The provider’s estimated horizontal Y coordinate (latitude or northing). Map both X and Y.',
  start_timing_distance_field:'The provider’s timing advance value at call start, used to model a distance band around the tower.',
  end_timing_distance_field:'The provider’s timing advance value at call end, used to model a distance band around the tower.'
};

const extraMeaning = {
  UNIQUE_ID:'a combined identifier for the cell sector', SITE_ID:'the tower site identifier',
  SECTOR_ID:'the antenna sector identifier', SWITCH_ID:'the network switch identifier',
  LAC_ID:'the location area code (LAC)', CASCADE_ID:'the provider’s cascade identifier',
  CELL_ID:'the provider’s cell identifier'
};
export const mappingMeaning = key => fieldMeaning[key] ?? `An additional CSV column containing ${extraMeaning[key.slice(6)]}. It does not replace the primary match key.`;
