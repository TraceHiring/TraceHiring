// trace/gateway-constant-sql (specs/m3a-session-authority.md §4.4 (a), SEC-4; AT-M3a-20).
// The candidate gateway runs constant SQL only. Inside services/api/src/modules/candidate-gateway (eslint/index.js
// scopes the rule; tests are exempt):
// - the first argument of every `query(...)`, called by name or as a member, is the plain member `SQL.<name>`;
// - `SQL` is imported from a file of the module, or is that module-level record itself:
//   `const SQL = Object.freeze({ name: 'constant text', ... })`;
// - `query` is only ever called: aliasing it or passing it on would hide the statement from this rule;
// - no template literal holds an expression, and no template is tagged;
// - the driver's raw `unsafe(...)`, which db.ts wraps as `query`, takes a plain identifier (the wrapper's own text
//   parameter) or `SQL.<name>`.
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
        '`SQL` must be `const SQL = Object.freeze({ name: "constant text", ... })` at module level, or its named import from a file of this module.',
      indirect:
        'Call `{{name}}` directly with `SQL.<name>`: aliasing it, passing it on or computing its name hides the statement.',
      template: 'No template literal with an expression, and no tagged template, in the gateway.',
    },
  },
  create(context) {
    const { sourceCode } = context;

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
     * True when this `SQL` identifier is the record (its own declaration is checked where it stands).
     * @param {Node} node
     * @returns {boolean}
     */
    function isSqlRecord(node) {
      const def = variableOf(node)?.defs[0];
      if (!def) return false;
      if (def.type === 'ImportBinding') {
        const source = /** @type {{ source: { value: unknown } }} */ (
          /** @type {unknown} */ (def.parent)
        ).source.value;
        return (
          def.node.type === 'ImportSpecifier' &&
          typeof source === 'string' &&
          source.startsWith('./')
        );
      }
      return def.type === 'Variable' && isRecordDeclaration(/** @type {Node} */ (def.node));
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
      return owner.type === 'Identifier' && owner.name === 'SQL' && isSqlRecord(owner);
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
        if (name === null) {
          context.report({ node: callee, messageId: 'indirect', data: { name: 'query' } });
        } else if (name === 'query' && !isSqlMember(first)) {
          context.report({ node: first ?? node, messageId: 'notConstant' });
        } else if (name === 'unsafe' && first?.type !== 'Identifier' && !isSqlMember(first)) {
          context.report({ node: first ?? node, messageId: 'notConstant' });
        }
      },
      MemberExpression(node) {
        const name = memberName(/** @type {Node} */ (node));
        if (name !== 'query' && name !== 'unsafe') return;
        if (isCallee(/** @type {Node} */ (node))) return;
        context.report({ node, messageId: 'indirect', data: { name } });
      },
      // `const { query: q } = tx`: renamed, so the calls of `q` would go unchecked.
      ObjectPattern(node) {
        for (const p of node.properties) {
          if (p.type !== 'Property' || p.computed) continue;
          const key =
            p.key.type === 'Identifier' ? p.key.name : p.key.type === 'Literal' ? p.key.value : '';
          if (key !== 'query' && key !== 'unsafe') continue;
          if (p.value.type === 'Identifier' && p.value.name === key) continue;
          context.report({ node: p, messageId: 'indirect', data: { name: key } });
        }
      },
      'Program:exit'() {
        for (const scope of sourceCode.scopeManager.scopes) {
          for (const ref of scope.references) {
            const id = /** @type {Node} */ (/** @type {unknown} */ (ref.identifier));
            const { name } = ref.identifier;
            if ((name !== 'query' && name !== 'unsafe') || !ref.isRead() || isCallee(id)) continue;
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
