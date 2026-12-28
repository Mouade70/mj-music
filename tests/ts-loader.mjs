// Test-only module hook: the engine sources use bundler-style extensionless
// relative imports ('./text'), which Node's type-stripping loader cannot
// resolve on its own. Append '.ts' to extensionless relative specifiers so
// tests can import the real TS modules directly (node --test tests/).
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith('./') || specifier.startsWith('../')) &&
      !/\.[a-z]+$/i.test(specifier)
    ) {
      specifier += '.ts';
    }
    return nextResolve(specifier, context);
  },
});
