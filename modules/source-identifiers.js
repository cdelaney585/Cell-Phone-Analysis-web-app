export function sourceSectorId(combined, network, site, sector) {
  if (combined) return combined;
  const parts = [network, site, sector].map(value => value || '');
  if (parts.some(value => value.includes('|')))
    throw Error('Site, sector and network components must not contain the | delimiter.');
  return site && sector ? parts.filter(Boolean).join('|') : '';
}
