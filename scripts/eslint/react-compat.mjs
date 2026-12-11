const noDuplicateJsxProps = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      duplicate: 'Duplicate JSX property "{{name}}".'
    }
  },

  create(context) {
    return {
      JSXOpeningElement(node) {
        const seen = new Set();

        for (const attribute of node.attributes) {
          if (attribute.type !== 'JSXAttribute') continue;

          const name =
            attribute.name.type === 'JSXNamespacedName'
              ? attribute.name.namespace.name +
                ':' +
                attribute.name.name.name
              : attribute.name.name;

          if (seen.has(name)) {
            context.report({
              node: attribute.name,
              messageId: 'duplicate',
              data: { name }
            });
          }

          seen.add(name);
        }
      }
    };
  }
};

const noStringRefs = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      stringRef: 'Use an object or callback ref instead of a string ref.'
    }
  },

  create(context) {
    return {
      JSXAttribute(node) {
        if (
          node.name.type !== 'JSXIdentifier' ||
          node.name.name !== 'ref'
        ) {
          return;
        }

        const value = node.value;

        const expression =
          value?.type === 'JSXExpressionContainer'
            ? value.expression
            : value;

        if (
          expression?.type === 'Literal' &&
          typeof expression.value === 'string'
        ) {
          context.report({
            node,
            messageId: 'stringRef'
          });
        }

        if (expression?.type === 'TemplateLiteral') {
          context.report({
            node,
            messageId: 'stringRef'
          });
        }
      }
    };
  }
};


function importedBinding(sourceCode, node) {
  if (node?.type !== 'Identifier') return null;

  let scope = sourceCode.getScope(node);

  while (scope) {
    const variable = scope.set.get(node.name);

    if (variable) {
      const definition = variable.defs.find(
        item => item.type === 'ImportBinding'
      );

      if (!definition) return null;

      const specifier = definition.node;

      return {
        module: specifier.parent.source.value,
        imported: specifier.type === 'ImportSpecifier'
          ? specifier.imported.name ?? specifier.imported.value
          : '*'
      };
    }

    scope = scope.upper;
  }

  return null;
}

function propertyName(node) {
  if (!node.computed && node.property?.type === 'Identifier') {
    return node.property.name;
  }

  if (node.computed && node.property?.type === 'Literal') {
    return node.property.value;
  }

  return null;
}

const legacyApis = {
  react: new Set([
    'renderComponent',
    'renderComponentToString',
    'renderComponentToStaticMarkup',
    'isValidComponent',
    'isValidClass',
    'render',
    'unmountComponentAtNode',
    'findDOMNode',
    'renderToString',
    'renderToStaticMarkup',
    'createClass',
    'createFactory',
    'PropTypes',
    'DOM',
    'addons'
  ]),
  'react-dom': new Set([
    'unmountComponentAtNode'
  ]),
  'react-dom/server': new Set([
    'renderToNodeStream'
  ])
};

const noLegacyReactApis = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      legacy: 'Do not use the legacy React API "{{name}}".'
    }
  },

  create(context) {
    const sourceCode = context.sourceCode;

    function check(node, module, name) {
      if (legacyApis[module]?.has(name)) {
        context.report({
          node,
          messageId: 'legacy',
          data: { name: module + '.' + name }
        });
      }
    }

    return {
      ImportDeclaration(node) {
        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportSpecifier') {
            check(
              specifier,
              node.source.value,
              specifier.imported.name ?? specifier.imported.value
            );
          }
        }
      },

      MemberExpression(node) {
        const name = propertyName(node);

        if (
          node.object.type === 'ThisExpression' &&
          name === 'transferPropsTo'
        ) {
          context.report({
            node,
            messageId: 'legacy',
            data: { name: 'this.transferPropsTo' }
          });

          return;
        }

        const binding = importedBinding(
          sourceCode,
          node.object
        );

        if (binding?.imported === '*') {
          check(node, binding.module, name);
        }
      },

      VariableDeclarator(node) {
        if (node.id.type !== 'ObjectPattern') return;

        const binding = importedBinding(
          sourceCode,
          node.init
        );

        if (binding?.imported !== '*') return;

        for (const property of node.id.properties) {
          if (property.type !== 'Property') continue;

          const name =
            !property.computed &&
            property.key.type === 'Identifier'
              ? property.key.name
              : property.key.value;

          check(property, binding.module, name);
        }
      }
    };
  }
};

const functionTypes = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression'
]);

function isReactClass(sourceCode, node) {
  const parent = node.superClass;

  if (!parent) return false;

  if (parent.type === 'Identifier') {
    const binding = importedBinding(sourceCode, parent);

    return binding?.module === 'react' &&
      ['Component', 'PureComponent'].includes(binding.imported);
  }

  if (parent.type === 'MemberExpression') {
    const binding = importedBinding(
      sourceCode,
      parent.object
    );

    return binding?.module === 'react' &&
      binding.imported === '*' &&
      ['Component', 'PureComponent'].includes(
        propertyName(parent)
      );
  }

  return false;
}

const requireRenderReturn = {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      missing: 'React render methods must contain a return statement.'
    }
  },

  create(context) {
    const sourceCode = context.sourceCode;
    const returningFunctions = new WeakSet();

    function check(node) {
      const name =
        !node.computed && node.key.type === 'Identifier'
          ? node.key.name
          : node.key.value;

      if (name !== 'render' || node.static) return;

      const component = node.parent.parent;

      if (!isReactClass(sourceCode, component)) return;

      const fn = node.value;

      if (!fn || !functionTypes.has(fn.type)) return;

      if (
        fn.type === 'ArrowFunctionExpression' &&
        fn.expression
      ) {
        return;
      }

      if (!returningFunctions.has(fn)) {
        context.report({
          node,
          messageId: 'missing'
        });
      }
    }

    return {
      ReturnStatement(node) {
        const ancestors = sourceCode.getAncestors(node);

        const fn = ancestors.reverse().find(
          ancestor => functionTypes.has(ancestor.type)
        );

        if (fn) returningFunctions.add(fn);
      },

      'MethodDefinition:exit': check,
      'PropertyDefinition:exit': check
    };
  }
};

export default {
  meta: {
    name: 'vorratsmanager-react-compat',
    version: '1.0.0'
  },
  rules: {
    'no-duplicate-jsx-props': noDuplicateJsxProps,
    'no-string-refs': noStringRefs,
    'no-legacy-react-apis': noLegacyReactApis,
    'require-render-return': requireRenderReturn
  }
};
