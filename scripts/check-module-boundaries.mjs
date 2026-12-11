import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

// Reuse the parser already installed by ESLint.
const require = createRequire(import.meta.url);

const eslintRequire = createRequire(
  require.resolve('eslint')
);

const { parse } = eslintRequire('espree');

const root = path.resolve('src');

function walk(directory) {
  return fs.readdirSync(directory, {
    withFileTypes: true
  }).flatMap(entry => {
    const file = path.join(directory, entry.name);

    if (entry.isDirectory()) return walk(file);

    return /\.(js|jsx|mjs|cjs)$/.test(file)
      ? [file]
      : [];
  });
}

function visit(node, callback) {
  if (!node || typeof node !== 'object') return;

  if (Array.isArray(node)) {
    node.forEach(child => visit(child, callback));
    return;
  }

  if (typeof node.type === 'string') {
    callback(node);
  }

  for (const child of Object.values(node)) {
    if (child && typeof child === 'object') {
      visit(child, callback);
    }
  }
}

const relative = file =>
  path.relative(process.cwd(), file)
    .split(path.sep)
    .join('/');

function resolveImport(from, specifier) {
  const target = path.resolve(
    path.dirname(from),
    specifier
  );

  const candidates = [
    target,
    ...['.js', '.jsx', '.mjs', '.json', '.css']
      .map(extension => target + extension),
    path.join(target, 'index.js'),
    path.join(target, 'index.jsx')
  ];

  return candidates.find(candidate =>
    fs.existsSync(candidate) &&
    fs.statSync(candidate).isFile()
  );
}

const files = walk(root);

const graph = new Map(
  files.map(file => [file, new Set()])
);

const errors = [];
const nonStaticImports = [];
const appConsumers = [];

for (const file of files) {
  const source = fs.readFileSync(file, 'utf8');

  const ast = parse(source, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    ecmaFeatures: { jsx: true }
  });

  visit(ast, node => {
    let specifier;

    if (
      node.type === 'ImportDeclaration' ||
      node.type === 'ExportNamedDeclaration' ||
      node.type === 'ExportAllDeclaration'
    ) {
      specifier = node.source?.value;
    }

    if (node.type === 'ImportExpression') {
      specifier = node.source?.value;

      if (typeof specifier !== 'string') {
        nonStaticImports.push(relative(file));
      }
    }

    if (
      typeof specifier !== 'string' ||
      !specifier.startsWith('.')
    ) {
      return;
    }

    const target = resolveImport(file, specifier);

    if (!target) {
      errors.push(
        relative(file) + ': unresolved import ' + specifier
      );
      return;
    }

    if (
      target === path.join(root, 'App.jsx') &&
      relative(file) !== 'src/main.jsx'
    ) {
      appConsumers.push(relative(file));
    }

    if (graph.has(target)) {
      graph.get(file).add(target);
    }
  });
}

// Detect dependency cycles with depth-first traversal.

const visited = new Set();
const visiting = new Set();
const stack = [];
const cycles = new Set();

function check(file) {
  if (visiting.has(file)) {
    const cycle = [
      ...stack.slice(stack.indexOf(file)),
      file
    ].map(relative).join(' -> ');

    cycles.add(cycle);
    return;
  }

  if (visited.has(file)) return;

  visiting.add(file);
  stack.push(file);

  for (const dependency of graph.get(file)) {
    check(dependency);
  }

  stack.pop();
  visiting.delete(file);
  visited.add(file);
}

for (const file of graph.keys()) {
  check(file);
}

const edges = [...graph.values()].reduce(
  (total, dependencies) => total + dependencies.size,
  0
);

console.log('Production JS/JSX modules: ' + files.length);
console.log('Internal module dependencies: ' + edges);
console.log('Unresolved relative imports: ' + errors.length);
console.log('Circular dependencies: ' + cycles.size);
console.log('Unexpected App consumers: ' + appConsumers.length);
console.log('Non-static dynamic imports: ' + nonStaticImports.length);

console.log('\nLargest production modules:');

const sizes = files.map(file => ({
  file: relative(file),
  lines: fs.readFileSync(file, 'utf8')
    .trimEnd()
    .split(/\r?\n/).length
}));

sizes.sort((a, b) => b.lines - a.lines);

for (const entry of sizes.slice(0, 15)) {
  console.log(
    String(entry.lines).padStart(5) + '  ' + entry.file
  );
}

for (const error of errors) {
  console.error(error);
}

for (const cycle of cycles) {
  console.error('Cycle: ' + cycle);
}

for (const consumer of appConsumers) {
  console.error('Unexpected App dependency: ' + consumer);
}

for (const file of nonStaticImports) {
  console.warn('Manual dynamic import review: ' + file);
}

if (
  errors.length ||
  cycles.size ||
  appConsumers.length ||
  nonStaticImports.length
) {
  process.exitCode = 1;
} else {
  console.log('\nModule boundary audit passed.');
}
