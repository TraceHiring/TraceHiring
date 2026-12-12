// Local ESLint plugin `trace` with Trace's custom rules (spec specs/m0-foundations.md §10.1). The names that map
// to ESLint's own rules are configured in ../gateway.js: under a `trace/` name no other config block can overwrite
// them and no eslint-disable comment may switch them off (scripts/check-boundaries.mjs rule 6).
import { builtinRules } from 'eslint/use-at-your-own-risk';
import gatewayConstantSql from './gateway-constant-sql.js';
import logEventLiteral from './log-event-literal.js';
import staticModulePaths from './static-module-paths.js';
import viteConfigEnv from './vite-config-env.js';

/**
 * @param {string} name
 * @returns {import('eslint').Rule.RuleModule}
 */
function builtin(name) {
  const rule = builtinRules.get(name);
  if (!rule) throw new Error(`eslint has no rule ${name}`);
  return rule;
}

/** @type {import('eslint').ESLint.Plugin} */
const plugin = {
  meta: { name: 'trace' },
  rules: {
    'gateway-constant-sql': gatewayConstantSql,
    'gateway-imports': builtin('no-restricted-imports'),
    'gateway-names': builtin('no-restricted-syntax'),
    'postgres-import': builtin('no-restricted-imports'),
    'postgres-dynamic-import': builtin('no-restricted-syntax'),
    'log-event-literal': logEventLiteral,
    'static-module-paths': staticModulePaths,
    'vite-config-env': viteConfigEnv,
  },
};

export default plugin;
