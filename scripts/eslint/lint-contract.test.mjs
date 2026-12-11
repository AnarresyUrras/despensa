import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ESLint } from 'eslint';

const eslint = new ESLint();

async function lint(source) {
  const [result] = await eslint.lintText(source, {
    filePath: 'src/__lint_contract__.jsx'
  });

  assert.equal(result.fatalErrorCount, 0);
  assert.ok(result.messages.every(message => !message.fatal));

  return result.messages;
}

const validCases = [
  {
    name: 'JSX without a default React import',
    source: 'export function Card() { return <div />; }'
  },
  {
    name: 'component import used only through JSX',
    source: `
      import Card from './Card.jsx';
      export function App() {
        return <Card />;
      }
    `
  },
  {
    name: 'distinct JSX properties and spread attributes',
    source: `
      export function Card({ props }) {
        return <div {...props} id="card" title="Card" />;
      }
    `
  },
  {
    name: 'object ref',
    source: `
      import { useRef } from 'react';
      export function Card() {
        const ref = useRef(null);
        return <div ref={ref} />;
      }
    `
  },
  {
    name: 'safe external link',
    source: `
      export function Link() {
        return <a href="https://example.com"
          target="_blank"
          rel="noopener noreferrer">Example</a>;
      }
    `
  },
  {
    name: 'unconditional hook',
    source: `
      import { useState } from 'react';
      export function Card() {
        const [value] = useState(0);
        return <div>{value}</div>;
      }
    `
  }
];

const invalidCases = [
  {
    name: 'undefined JSX component',
    rule: 'no-undef',
    severity: 2,
    source: `
      export function App() {
        return <MissingCard />;
      }
    `
  },
  {
    name: 'unused default React import',
    rule: 'no-unused-vars',
    severity: 1,
    source: `
      import React from 'react';
      export function Card() {
        return <div />;
      }
    `
  },
  {
    name: 'duplicate JSX properties',
    rule: 'react-compat/no-duplicate-jsx-props',
    severity: 2,
    source: `
      export function Card() {
        return <div id="first" id="second" />;
      }
    `
  },
  {
    name: 'duplicate properties separated by a spread',
    rule: 'react-compat/no-duplicate-jsx-props',
    severity: 2,
    source: `
      export function Card({ props }) {
        return <div id="first" {...props} id="second" />;
      }
    `
  },
  {
    name: 'legacy string ref',
    rule: 'react-compat/no-string-refs',
    severity: 2,
    source: `
      export function Card() {
        return <div ref="legacy" />;
      }
    `
  },
  {
    name: 'string ref inside a JSX expression',
    rule: 'react-compat/no-string-refs',
    severity: 2,
    source: `
      export function Card() {
        return <div ref={'legacy'} />;
      }
    `
  },
  {
    name: 'template literal ref',
    rule: 'react-compat/no-string-refs',
    severity: 2,
    source:
      'export function Card() { return <div ref={`legacy`} />; }'
  },
  {
    name: 'missing key in a rendered list',
    rule: '@eslint-react/no-missing-key',
    severity: 2,
    source: `
      export function List({ items }) {
        return <ul>{items.map(item => <li>{item}</li>)}</ul>;
      }
    `
  },
  {
    name: 'unknown DOM property',
    rule: '@eslint-react/dom-no-unknown-property',
    severity: 2,
    source: `
      export function Card() {
        return <div clasName="card" />;
      }
    `
  },
  {
    name: 'HTML injection combined with children',
    rule: '@eslint-react/dom-no-dangerously-set-innerhtml-with-children',
    severity: 2,
    source: `
      export function Card() {
        return <div dangerouslySetInnerHTML={{ __html: 'text' }}>
          Child
        </div>;
      }
    `
  },
  {
    name: 'unsafe external target blank link',
    rule: '@eslint-react/dom-no-unsafe-target-blank',
    severity: 2,
    source: `
      export function Link() {
        return <a href="https://example.com"
          target="_blank">Example</a>;
      }
    `
  },
  {
    name: 'conditional hook invocation',
    rule: 'react-hooks/rules-of-hooks',
    severity: 2,
    source: `
      import { useState } from 'react';
      export function Card({ enabled }) {
        if (enabled) {
          useState(0);
        }
        return <div />;
      }
    `
  },
  {
    name: 'missing effect dependency',
    rule: 'react-hooks/exhaustive-deps',
    severity: 1,
    source: `
      import { useEffect } from 'react';
      export function Card({ value, callback }) {
        useEffect(() => {
          callback(value);
        }, []);
        return <div />;
      }
    `
  },
  {
    name: 'children passed as an explicit property',
    rule: '@eslint-react/jsx-no-children-prop',
    severity: 2,
    source: `
      export function Card() {
        return <div children="text" />;
      }
    `
  },
  {
    name: 'accidental comment inside JSX text',
    rule: '@eslint-react/jsx-no-comment-textnodes',
    severity: 2,
    source: `
      export function Card() {
        return <div>
          // accidental comment
        </div>;
      }
    `
  },
  {
    name: 'removed isMounted API',
    rule: 'no-restricted-syntax',
    severity: 2,
    source: `
      export function legacy() {
        return this.isMounted();
      }
    `
  }
];


validCases.push(
  {
    name: 'named memo component',
    source: `
      import { memo } from 'react';

      export const Card = memo(function Card() {
        return <div />;
      });
    `
  },
  {
    name: 'valid error boundary',
    source: `
      import { Component } from 'react';

      export class ErrorBoundary extends Component {
        state = { failed: false };

        static getDerivedStateFromError() {
          return { failed: true };
        }

        render() {
          if (this.state.failed) return <div>Error</div>;
          return this.props.children;
        }
      }
    `
  }
);

invalidCases.push(
  {
    name: 'anonymous memo component',
    rule: '@eslint-react/no-missing-component-display-name',
    severity: 2,
    source: `
      import React from 'react';
      export const Card = React.memo(() => <div />);
    `
  },
  {
    name: 'ordinary class component',
    rule: '@eslint-react/no-class-component',
    severity: 2,
    source: `
      import { Component } from 'react';
      export class Card extends Component {
        render() {
          return <div />;
        }
      }
    `
  },
  {
    name: 'direct React state mutation',
    rule: '@eslint-react/no-direct-mutation-state',
    severity: 2,
    source: `
      import { Component } from 'react';
      export class Card extends Component {
        state = { count: 0 };
        increment() {
          this.state.count = 1;
        }
        render() {
          return <div>{this.state.count}</div>;
        }
      }
    `
  },
  ...[
    ['componentWillMount', 'no-component-will-mount'],
    ['componentWillReceiveProps', 'no-component-will-receive-props'],
    ['componentWillUpdate', 'no-component-will-update']
  ].map(([method, rule]) => ({
    name: 'deprecated lifecycle ' + method,
    rule: '@eslint-react/' + rule,
    severity: 2,
    source: `
      import { Component } from 'react';
      export class Card extends Component {
        ${method}() {}
        render() {
          return <div />;
        }
      }
    `
  })),
  {
    name: 'deprecated findDOMNode API',
    rule: '@eslint-react/dom-no-find-dom-node',
    severity: 2,
    source: `
      import ReactDOM from 'react-dom';
      export function find(component) {
        return ReactDOM.findDOMNode(component);
      }
    `
  },
  {
    name: 'deprecated ReactDOM.render API',
    rule: '@eslint-react/dom-no-render',
    severity: 2,
    source: `
      import ReactDOM from 'react-dom';
      export function mount(container) {
        ReactDOM.render(<div />, container);
      }
    `
  },
  {
    name: 'deprecated ReactDOM.hydrate API',
    rule: '@eslint-react/dom-no-hydrate',
    severity: 2,
    source: `
      import ReactDOM from 'react-dom';
      export function mount(container) {
        ReactDOM.hydrate(<div />, container);
      }
    `
  },
  {
    name: 'legacy render return value',
    rule: '@eslint-react/dom-no-render-return-value',
    severity: 2,
    source: `
      import ReactDOM from 'react-dom';
      export function mount(container) {
        const instance = ReactDOM.render(<div />, container);
        return instance;
      }
    `
  },
  {
    name: 'computed legacy isMounted access',
    rule: 'no-restricted-syntax',
    severity: 2,
    source: `
      export function legacy() {
        return this['isMounted']();
      }
    `
  }
);


validCases.push(
  {
    name: 'modern React root API',
    source: `
      import { createRoot } from 'react-dom/client';

      export function mount(container) {
        createRoot(container).render(<div />);
      }
    `
  },
  {
    name: 'non-React render method',
    source: `
      export class Renderer {
        render() {}
      }
    `
  },
  {
    name: 'unrelated createClass method',
    source: `
      export function create(factory) {
        return factory.createClass();
      }
    `
  }
);

invalidCases.push(
  {
    name: 'legacy React PropTypes access',
    rule: 'react-compat/no-legacy-react-apis',
    severity: 2,
    source: `
      import React from 'react';
      export const legacy = React.PropTypes;
    `
  },
  {
    name: 'legacy named import with alias',
    rule: 'react-compat/no-legacy-react-apis',
    severity: 2,
    source: `
      import { createClass as create } from 'react';
      export { create };
    `
  },
  {
    name: 'legacy computed namespace access',
    rule: 'react-compat/no-legacy-react-apis',
    severity: 2,
    source: `
      import * as R from 'react';
      export const legacy = R['createFactory'];
    `
  },
  {
    name: 'legacy destructured React API',
    rule: 'react-compat/no-legacy-react-apis',
    severity: 2,
    source: `
      import R from 'react';
      export const { createClass } = R;
    `
  },
  {
    name: 'legacy ReactDOM unmount API',
    rule: 'react-compat/no-legacy-react-apis',
    severity: 2,
    source: `
      import DOM from 'react-dom';
      export function remove(container) {
        DOM.unmountComponentAtNode(container);
      }
    `
  },
  {
    name: 'error boundary without render return',
    rule: 'react-compat/require-render-return',
    severity: 2,
    source: `
      import { Component as Base } from 'react';

      export class ErrorBoundary extends Base {
        static getDerivedStateFromError() {
          return { failed: true };
        }

        render() {}
      }
    `
  },
  {
    name: 'nested return does not satisfy render',
    rule: 'react-compat/require-render-return',
    severity: 2,
    source: `
      import React from 'react';

      export class ErrorBoundary extends React.Component {
        static getDerivedStateFromError() {
          return { failed: true };
        }

        render() {
          const renderChild = () => {
            return <div />;
          };

          renderChild();
        }
      }
    `
  }
);

for (const fixture of validCases) {
  test('accepts: ' + fixture.name, async () => {
    const messages = await lint(fixture.source);
    assert.deepEqual(messages, []);
  });
}

for (const fixture of invalidCases) {
  test('rejects: ' + fixture.name, async () => {
    const messages = await lint(fixture.source);

    const detected = messages.some(message =>
      message.ruleId === fixture.rule &&
      message.severity === fixture.severity
    );

    assert.ok(
      detected,
      'Expected ' + fixture.rule +
      ', received: ' + JSON.stringify(messages)
    );
  });
}
