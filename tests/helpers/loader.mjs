import { registerHooks } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const mockUrl = pathToFileURL(path.join(root, 'tests/helpers/sdk-mock.mjs')).href;
const schemaUrl = pathToFileURL(path.join(root, 'schema.js')).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'sdk' || specifier === 'sdk/db') {
      return { url: mockUrl, shortCircuit: true };
    }
    if (specifier === 'schema') {
      return { url: schemaUrl, shortCircuit: true };
    }
    if (specifier.startsWith('lib/')) {
      const target = path.join(root, `${specifier}.js`);
      return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    if (specifier.startsWith('handlers/')) {
      const target = path.join(root, `${specifier}.js`);
      return { url: pathToFileURL(target).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
