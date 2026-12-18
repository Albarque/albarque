"use strict";
const engine = require("minimatch-engine");

// Legacy ESLint/glob callers require a callable CommonJS export. Matching stays
// in the patched, nonrecursive upstream engine; no old matcher is retained.
function compatible(api) {
 const match = (path, pattern, options) => api.minimatch ? api.minimatch(path, pattern, options) : api(path, pattern, options);
 class Minimatch extends api.Minimatch {
  constructor(pattern, options) {
   super(pattern, options);
   this.set.forEach((row, r) => row.forEach((part, c) => {
    if (typeof part !== "object" || part === null) return;
    // glob 7 reads _glob for dotfile admission and calls test on each segment.
    part._glob ??= this.globParts?.[r]?.[c] ?? this.globSet?.[r]?.split("/")[c] ?? pattern;
    if (!part.test) part.test = value => part.testUnchecked(value);
    part[Symbol.match] = value => part.test(value) ? [value] : null;
   }));
  }
  // eslint-plugin-import consumes makeRe only as a test predicate. Never
  // regenerate a potentially backtracking RegExp from an untrusted glob.
  makeRe() { return { test: value => this.match(value) }; }
  static defaults(options) { return compatible(api.defaults(options)).Minimatch; }
 }
 Object.assign(match, api, {Minimatch});
 match.minimatch = match;
 match.defaults = options => compatible(api.defaults(options));
 match.makeRe = (pattern, options) => new Minimatch(pattern, options).makeRe();
 return match;
}
module.exports = compatible(engine);
