// trace/gateway-constant-sql (specs/m3a-session-authority.md §4.4 (a), SEC-4; AT-M3a-20).
// The candidate gateway runs constant SQL only. Inside services/api/src/modules/candidate-gateway (eslint/index.js
// scopes the rule; tests are exempt):
// - the first argument of every `query(...)`, called by name or as a member, is the plain member `SQL.<name>`;
// - `SQL` is imported as `SQL` from `./sql.js`, or is that module-level record itself:
//   `const SQL = Object.freeze({ name: 'constant text', ... })`. No specifier gives the name to anything else;
// - `query` is only ever called: aliasing it, renaming it in an import or export, or passing it on would hide the
//   statement from this rule;
// - no template literal holds an expression, and no template is tagged;
// - no name is computed, in a member or a destructuring (a literal index is fine): it could be `query`, or a binding
//   of the env that ../gateway.js refuses by name;
// - the driver's raw `unsafe(...)` is called in db.ts only, with the first parameter of the function named `query`,
//   whose callers this rule checks.
// This is the lint-time half; the module's own sql.test.ts checks the frozen record at run time.

/** @typedef {import('eslint').Rule.Node} Node */
/** @typedef {import('eslint').Scope.Variable} Variable */

const WRAPPERS = new Set([
  'TSNonNullExpression',
  'TSAsExpression',
  'TSTypeAssertion',
  'TSSatisfiesExpression',
  'ChainExpression',
]);

/**
 * Strips TS-only and optional-chain wrappers.
 * @param {Node} node
 * @returns {Node}
 */
function unwrap(node) {
  let current = node;
  while (WRAPPERS.has(current.type)) {
    current = /** @type {Node} */ (/** @type {{ expression: unknown }} */ (current).expression);
  }
  return current;
}

/**
 * The nearest ancestor that is not such a wrapper, and the child it was reached through.
 * @param {Node} node
 * @returns {{ parent: Node | null, child: Node }}
 */
function outerParent(node) {
  let child = node;
  let parent = /** @type {Node | null} */ (node.parent ?? null);
  while (parent !== null && WRAPPERS.has(parent.type)) {
    child = parent;
    parent = /** @type {Node | null} */ (parent.parent ?? null);
  }
  return { parent, child };
}

/**
 * Static name of a member's property, or null when it is computed at run time.
 * @param {Node} member a MemberExpression
 * @returns {string | null}
 */
function memberName(member) {
  if (member.type !== 'MemberExpression') return null;
  const prop = /** @type {Node} */ (member.property);
  if (!member.computed && (prop.type === 'Identifier' || prop.type === 'PrivateIdentifier')) {
    return prop.name;
  }
  if (member.computed && prop.type === 'Literal' && typeof prop.value === 'string') {
    return prop.value;
  }
  return null;
}

/**
 * True when `node` is called: `node(...)`, through wrappers.
 * @param {Node} node
 * @returns {boolean}
 */
function isCallee(node) {
  const { parent, child } = outerParent(node);
  return parent !== null && parent.type === 'CallExpression' && parent.callee === child;
}

/**
 * A string literal, or a template with no expression.
 * @param {Node} node
 * @returns {boolean}
 */
function isConstantText(node) {
  if (node.type === 'Literal') return typeof node.value === 'string';
  return node.type === 'TemplateLiteral' && node.expressions.length === 0;
}

/**
 * `Object.freeze({ name: 'constant text', ... })`.
 * @param {Node | null | undefined} init
 * @returns {boolean}
 */
function isFrozenTextRecord(init) {
  if (!init) return false;
  const call = unwrap(init);
  if (call.type !== 'CallExpression' || call.arguments.length !== 1) return false;
  const callee = /** @type {Node} */ (call.callee);
  if (callee.type !== 'MemberExpression' || memberName(callee) !== 'freeze') return false;
  const owner = /** @type {Node} */ (callee.object);
  if (owner.type !== 'Identifier' || owner.name !== 'Object') return false;
  const record = unwrap(/** @type {Node} */ (call.arguments[0]));
  return (
    record.type === 'ObjectExpression' &&
    record.properties.every(
      (p) =>
        p.type === 'Property' &&
        p.kind === 'init' &&
        !p.computed &&
        !p.method &&
        !p.shorthand &&
        isConstantText(/** @type {Node} */ (p.value)),
    )
  );
}

/**
 * The name of an import or export specifier's side: `query`, or `'query'` as a string.
 * @param {{ type: string, name?: string, value?: unknown }} node
 * @returns {string}
 */
const specifierName = (node) => String(node.type === 'Literal' ? node.value : node.name);

/**
 * @param {unknown} source
 * @returns {boolean}
 */
const isLocal = (source) => typeof source === 'string' && source.startsWith('./');

/** Names that keep their name in every import and export. */
const CALLS = ['query', 'unsafe'];
/** The module's one SQL record, and its one file that calls the driver. */
const SQL_SOURCE = './sql.js';
const DB_FILE = /(?:^|\/)modules\/candidate-gateway\/db\.ts$/;

/**
 * Is this function named `query` by a declaration, a constant or a property, so that its callers are checked? Not a
 * default export nor the inner name of a function expression: a caller may give those any name.
 * @param {Node} fn
 * @returns {boolean}
 */
function isNamedQuery(fn) {
  const { parent, child } = outerParent(fn);
  if (parent === null) return false;
  if (fn.type === 'FunctionDeclaration') {
    return fn.id?.name === 'query' && parent.type !== 'ExportDefaultDeclaration';
  }
  if (parent.type === 'VariableDeclarator') {
    return parent.init === child && parent.id.type === 'Identifier' && parent.id.name === 'query';
  }
  if (
    parent.type !== 'Property' &&
    parent.type !== 'MethodDefinition' &&
    parent.type !== 'PropertyDefinition'
  ) {
    return false;
  }
  if (parent.computed || parent.value !== child) return false;
  if (parent.type !== 'PropertyDefinition' && parent.kind !== 'init' && parent.kind !== 'method') {
    return false;
  }
  return parent.key.type === 'Identifier' && parent.key.name === 'query';
}

/** @type {import('eslint').Rule.RuleModule} */
const rule = {
  meta: {
    type: 'problem',
    docs: { description: 'The candidate gateway runs constant SQL only (m3a spec §4.4 (a)).' },
    schema: [],
    messages: {
      notConstant:
        'The first argument must be `SQL.<name>`, a member of the module’s frozen SQL record.',
      notRecord:
        '`SQL` must be `const SQL = Object.freeze({ name: "constant text", ... })` at module level, or `import { SQL } from "./sql.js"`.',
      raw: 'The driver’s raw call is made in db.ts only, with the first parameter of the function named `query`.',
      computed:
        'No computed name in the gateway: it could be `query`, or a binding of another module.',
      indirect:
        'Call `{{name}}` directly with `SQL.<name>`: aliasing it, passing it on or computing its name hides the statement.',
      template: 'No template literal with an expression, and no tagged template, in the gateway.',
    },
  },
  create(context) {
    const { sourceCode } = context;
    const isDbFile = DB_FILE.test(context.filename.replaceAll('\\', '/'));

    /**
     * @param {Node} node an Identifier
     * @returns {Variable | null}
     */
    function variableOf(node) {
      /** @type {import('eslint').Scope.Scope | null} */
      let scope = sourceCode.getScope(node);
      const name = /** @type {{ name: string }} */ (/** @type {unknown} */ (node)).name;
      while (scope !== null) {
        const found = scope.set.get(name);
        if (found) return found;
        scope = scope.upper;
      }
      return null;
    }

    /**
     * Does this definition bind `SQL` to the record (its own declaration is checked where it stands)?
     * @param {import('eslint').Scope.Definition | undefined} def
     * @returns {boolean}
     */
    function isRecordDefinition(def) {
      if (!def) return false;
      if (def.type === 'ImportBinding') {
        const source = /** @type {{ source: { value: unknown } }} */ (
          /** @type {unknown} */ (def.parent)
        ).source.value;
        return (
          def.node.type === 'ImportSpecifier' &&
          specifierName(def.node.imported) === 'SQL' &&
          source === SQL_SOURCE
        );
      }
      return def.type === 'Variable' && isRecordDeclaration(/** @type {Node} */ (def.node));
    }

    /**
     * The first parameter, never written to, of the function named `query`.
     * @param {Node | undefined} arg
     * @returns {boolean}
     */
    function isQueryText(arg) {
      if (arg?.type !== 'Identifier') return false;
      const variable = variableOf(arg);
      const def = variable?.defs[0];
      if (!variable || variable.defs.length !== 1 || def?.type !== 'Parameter') return false;
      const fn = /** @type {import('estree').Function} */ (/** @type {unknown} */ (def.node));
      return (
        /** @type {unknown} */ (fn.params[0]) === /** @type {unknown} */ (def.name) &&
        isNamedQuery(/** @type {Node} */ (fn)) &&
        variable.references.every((ref) => !ref.isWrite())
      );
    }

    /**
     * Reports a specifier whose two names differ when one of them is `query` or `unsafe`.
     * @param {Node} node
     * @param {string} from
     * @param {string} to
     */
    function checkRename(node, from, to) {
      const name = CALLS.find((c) => c === from || c === to);
      if (name === undefined || from === to) return;
      context.report({ node, messageId: 'indirect', data: { name } });
    }

    /**
     * @param {Node} declarator a VariableDeclarator
     * @returns {boolean}
     */
    function isRecordDeclaration(declarator) {
      if (declarator.type !== 'VariableDeclarator') return false;
      const list = /** @type {Node} */ (declarator.parent);
      const outer = /** @type {Node} */ (list.parent);
      return (
        declarator.id.type === 'Identifier' &&
        list.type === 'VariableDeclaration' &&
        list.kind === 'const' &&
        (outer.type === 'Program' || outer.type === 'ExportNamedDeclaration') &&
        isFrozenTextRecord(/** @type {Node | null} */ (declarator.init ?? null))
      );
    }

    /**
     * @param {Node | undefined} arg
     * @returns {boolean}
     */
    function isSqlMember(arg) {
      if (arg === undefined || arg.type !== 'MemberExpression' || arg.computed) return false;
      const owner = /** @type {Node} */ (arg.object);
      return (
        owner.type === 'Identifier' &&
        owner.name === 'SQL' &&
        isRecordDefinition(variableOf(owner)?.defs[0])
      );
    }

    return {
      CallExpression(node) {
        const callee = unwrap(/** @type {Node} */ (node.callee));
        const first = /** @type {Node | undefined} */ (node.arguments[0]);
        const name =
          callee.type === 'Identifier'
            ? callee.name
            : callee.type === 'MemberExpression'
              ? memberName(callee)
              : undefined;
        if (name === 'query' && !isSqlMember(first)) {
          context.report({ node: first ?? node, messageId: 'notConstant' });
        } else if (name === 'unsafe' && !(isDbFile && isQueryText(first))) {
          context.report({ node: first ?? node, messageId: 'raw' });
        }
      },
      MemberExpression(node) {
        const name = memberName(/** @type {Node} */ (node));
        const key = /** @type {Node} */ (node.property);
        if (node.computed && key.type !== 'Literal' && !isConstantText(key)) {
          context.report({ node: key, messageId: 'computed' });
        }
        if (name === null || !CALLS.includes(name)) return;
        if (isCallee(/** @type {Node} */ (node))) return;
        context.report({ node, messageId: 'indirect', data: { name } });
      },
      // `const { query: q } = tx`: renamed, so the calls of `q` would go unchecked.
      ObjectPattern(node) {
        for (const p of node.properties) {
          if (p.type !== 'Property') continue;
          if (p.computed) {
            context.report({ node: p.key, messageId: 'computed' });
            continue;
          }
          const key =
            p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? p.key.value : '';
          if (key !== 'query' && key !== 'unsafe') continue;
          if (p.value.type === 'Identifier' && p.value.name === key) continue;
          context.report({ node: p, messageId: 'indirect', data: { name: key } });
        }
      },
      ImportSpecifier(node) {
        checkRename(
          /** @type {Node} */ (node),
          specifierName(node.imported),
          specifierName(node.local),
        );
      },
      ExportSpecifier(node) {
        const local = specifierName(node.local);
        const exported = specifierName(node.exported);
        checkRename(/** @type {Node} */ (node), local, exported);
        const { source } = /** @type {import('estree').ExportNamedDeclaration} */ (node.parent);
        if (local !== 'SQL' && exported !== 'SQL') return;
        if (local === exported && (!source || source.value === SQL_SOURCE)) return;
        context.report({ node, messageId: 'notRecord' });
      },
      // `export * from` another module could bring its own `SQL`; `export * as` names one thing.
      ExportAllDeclaration(node) {
        const exported = node.exported ? specifierName(node.exported) : null;
        if (exported !== null && CALLS.includes(exported)) {
          context.report({ node, messageId: 'indirect', data: { name: exported } });
        } else if (exported === 'SQL' || (exported === null && !isLocal(node.source.value))) {
          context.report({ node, messageId: 'notRecord' });
        }
      },
      'Program:exit'() {
        for (const scope of sourceCode.scopeManager.scopes) {
          if (scope.type === 'module') {
            for (const def of scope.set.get('SQL')?.defs ?? []) {
              if (isRecordDefinition(def)) continue;
              context.report({ node: def.name, messageId: 'notRecord' });
            }
          }
          for (const ref of scope.references) {
            const id = /** @type {Node} */ (/** @type {unknown} */ (ref.identifier));
            const { name } = ref.identifier;
            if (!CALLS.includes(name) || !ref.isRead() || isCallee(id)) continue;
            context.report({ node: id, messageId: 'indirect', data: { name } });
          }
        }
      },
      VariableDeclarator(node) {
        if (node.id.type !== 'Identifier' || node.id.name !== 'SQL') return;
        if (isRecordDeclaration(/** @type {Node} */ (node))) return;
        context.report({ node, messageId: 'notRecord' });
      },
      TemplateLiteral(node) {
        if (node.expressions.length === 0) return;
        context.report({ node, messageId: 'template' });
      },
      TaggedTemplateExpression(node) {
        context.report({ node, messageId: 'template' });
      },
    };
  },
};

export default rule;
