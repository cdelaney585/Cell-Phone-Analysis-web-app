import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, realpathSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

export function createBrowserScratch(nextName = () => `.mb-${randomBytes(8).toString('hex')}`) {
  const parent = realpathSync('.');
  for (let attempt = 0; attempt < 20; attempt++) {
    const name = nextName();
    if (!/^\.mb-[a-zA-Z0-9_-]+$/.test(name)) throw Error('Invalid browser scratch name.');
    const path = resolve(parent, name);
    try { mkdirSync(path, { mode: 0o700 }); }
    catch (error) {
      if (error.code === 'EEXIST') continue;
      throw error;
    }
    const created = lstatSync(path);
    const actual = realpathSync(path);
    return {
      path: actual, name,
      cleanup() {
        const current = lstatSync(actual);
        if (!current.isDirectory() || current.dev !== created.dev || current.ino !== created.ino || realpathSync(actual) !== actual)
          throw Error('Browser scratch directory changed; refusing cleanup.');
        rmSync(actual, { recursive: true });
      }
    };
  }
  throw Error('Could not create an unused browser scratch directory.');
}
