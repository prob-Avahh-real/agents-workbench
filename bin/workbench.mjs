#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EXIT, main } from '../src/cli.mjs';

function isEntryPoint() {
  if (!process.argv[1]) return false;
  const candidates = [pathToFileURL(resolve(process.argv[1])).href];
  try {
    candidates.push(pathToFileURL(realpathSync(process.argv[1])).href);
  } catch {
    /* ignore missing argv path */
  }
  return candidates.includes(import.meta.url);
}

if (isEntryPoint()) {
  main(process.argv.slice(2))
    .then((code) => {
      process.exitCode = Number.isInteger(code) ? code : EXIT.OK;
    })
    .catch((error) => {
      process.stderr.write(`${error && error.stack ? error.stack : String(error)}\n`);
      process.exitCode = EXIT.FAIL;
    });
}
