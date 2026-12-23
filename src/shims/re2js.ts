/**
 * Stands in for `re2js`, a 260 kB regex engine Firestore bundles for one
 * feature: evaluating `like`, `regexContains` and `regexMatch` against the
 * local cache in a pipeline query. This app writes no pipeline queries, so the
 * engine was a sixth of the first load and never ran. Aliased in vite.config.ts.
 *
 * Firestore only calls `compile` while evaluating such a query, and treats a
 * throw there as an invalid pattern. If this app ever needs one of the three,
 * delete the alias and this file.
 */
export const RE2JS = {
  compile(): never {
    throw new Error('Regex pipeline queries are not in this build: see src/shims/re2js.ts');
  },
};
