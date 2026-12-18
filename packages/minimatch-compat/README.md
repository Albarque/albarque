# Patched matcher compatibility

All matching uses upstream minimatch 11.0.3 through the npm alias `minimatch-engine`. This package supplies the callable CommonJS export consumed by legacy ESLint plugins and glob 7. Modern TypeScript-ESLint and readdir-glob consumers use 11.0.3 directly through scoped overrides. No old matching engine or audit exception is retained.

Glob 7 expects parsed segments to expose `_glob` and support `String.match`; the adapter forwards those predicates to upstream nonrecursive matchers. The legacy `makeRe` consumer in eslint-plugin-import needs only `.test`; this adapter intentionally returns a predicate, not a generated RegExp or a general RegExp API. Defaults and the Minimatch constructor remain available.

Integration coverage exercises actual directory globbing/dotfiles, the ESLint import restriction rule, Next directory discovery, and ExcelJS attachments. Do not remove this adapter until the pinned legacy consumers support the upstream namespace API and segment matcher interface. `npm audit --audit-level=low` remains mandatory.
