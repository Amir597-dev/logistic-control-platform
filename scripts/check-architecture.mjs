#!/usr/bin/env node
// Architecture rules for the modular monolith (spec sections 2.4, 9.1, 9.3).
// Dependency-free so it runs before `pnpm install` and in every CI job.
//
//  1. A module may import another module only through that module's index.ts.
//  2. The audit module depends on no business module.
//  3. Route files (*.routes.ts) do not access the database directly, and only
//     src/lib/prisma.ts imports the generated Prisma client.
//  4. No circular imports inside the API (type-only imports are ignored,
//     because they are erased at compile time).
//  5. The web app never imports API code; shared packages never import apps.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const apiSrc = path.join(root, 'apps/api/src');
const modulesDir = path.join(apiSrc, 'modules');
const violations = [];

function listSources(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (['node_modules', 'dist', '.next', 'generated'].includes(entry)) continue;
    if (statSync(full).isDirectory()) out.push(...listSources(full));
    else if (/\.(ts|tsx)$/.test(entry) && !entry.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

const IMPORT_PATTERN = /^\s*(?:import|export)\s+(type\s+)?(?:[\s\S]*?\sfrom\s+)?['"]([^'"]+)['"]/gm;

function importsOf(file) {
  const source = readFileSync(file, 'utf8');
  const found = [];
  for (const match of source.matchAll(IMPORT_PATTERN)) {
    found.push({ specifier: match[2], typeOnly: Boolean(match[1]) });
  }
  return found;
}

function resolveRelative(fromFile, specifier) {
  if (!specifier.startsWith('.')) return undefined;
  const base = path.resolve(path.dirname(fromFile), specifier);
  const candidates = [
    base.replace(/\.js$/, '.ts'),
    base.replace(/\.js$/, '.tsx'),
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
  ];
  return candidates.find((candidate) => {
    try {
      return statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

const rel = (file) => path.relative(root, file).split(path.sep).join('/');
const moduleOf = (file) => {
  const relative = path.relative(modulesDir, file);
  return relative.startsWith('..') ? undefined : relative.split(path.sep)[0];
};

// Rules 1-3 and graph for rule 4.
const apiFiles = listSources(apiSrc);
const graph = new Map();
for (const file of apiFiles) {
  const edges = [];
  for (const { specifier, typeOnly } of importsOf(file)) {
    if (
      file.endsWith('.routes.ts') &&
      (/^@prisma\//.test(specifier) || /(lib|generated)\/prisma/.test(specifier))
    ) {
      if (!typeOnly)
        violations.push(`${rel(file)}: route files must not access the database (${specifier})`);
    }
    if (/generated\/prisma/.test(specifier) && rel(file) !== 'apps/api/src/lib/prisma.ts') {
      violations.push(`${rel(file)}: import Prisma from src/lib/prisma.ts, not ${specifier}`);
    }
    const target = resolveRelative(file, specifier);
    if (!target) continue;
    if (!typeOnly) edges.push(target);

    const fromModule = moduleOf(file);
    const toModule = moduleOf(target);
    if (toModule && fromModule !== toModule && path.basename(target) !== 'index.ts') {
      violations.push(
        `${rel(file)}: import module "${toModule}" through its index.ts, not ${rel(target)}`,
      );
    }
    if (fromModule === 'audit' && toModule && toModule !== 'audit') {
      violations.push(`${rel(file)}: the audit module must not depend on module "${toModule}"`);
    }
  }
  graph.set(file, edges);
}

// Rule 4: cycle detection (iterative DFS with colouring).
const state = new Map();
for (const start of graph.keys()) {
  if (state.get(start)) continue;
  const stack = [[start, 0]];
  const trail = [];
  state.set(start, 'visiting');
  trail.push(start);
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    const [node, index] = frame;
    const edges = graph.get(node) ?? [];
    if (index < edges.length) {
      frame[1] += 1;
      const next = edges[index];
      if (state.get(next) === 'visiting') {
        const cycle = trail.slice(trail.indexOf(next)).concat(next).map(rel);
        violations.push(`circular import: ${cycle.join(' -> ')}`);
      } else if (!state.get(next)) {
        state.set(next, 'visiting');
        trail.push(next);
        stack.push([next, 0]);
      }
    } else {
      state.set(node, 'done');
      trail.pop();
      stack.pop();
    }
  }
}

// Rule 5.
const forbidden = [
  {
    dir: 'apps/web/src',
    pattern: /(^|\/)apps\/api\/|^@lcs\/api$/,
    message: 'the web app must not import API code',
  },
  {
    dir: 'packages/contracts/src',
    pattern: /(^|\/)apps\/|^@lcs\/(api|web)$/,
    message: 'shared packages must not import apps',
  },
];
for (const { dir, pattern, message } of forbidden) {
  for (const file of listSources(path.join(root, dir))) {
    for (const { specifier } of importsOf(file)) {
      const target = resolveRelative(file, specifier);
      const checked = target ? rel(target) : specifier;
      if (pattern.test(checked)) violations.push(`${rel(file)}: ${message} (${specifier})`);
    }
  }
}

if (violations.length > 0) {
  console.error(`Architecture check failed with ${violations.length} violation(s):`);
  for (const violation of violations) console.error(`  - ${violation}`);
  process.exit(1);
}
console.log(
  `Architecture check passed (${apiFiles.length} API files, no boundary violations or cycles).`,
);
