/**
 * Manifest integrity tests.
 *
 * These catch the class of mistake that survives unit tests and only shows up when a
 * judge installs the app: a handler name that is not exported, an action key that the
 * MCP or agent module references but nothing defines, a skill whose name does not match
 * its directory. Atlassian's own `forge lint` would catch some of this, but lint needs
 * a logged-in account, and this repo has to be verifiable offline.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const manifestText = readFileSync(join(ROOT, 'manifest.yml'), 'utf8');
const manifest = parseYaml(manifestText);
const modules = manifest.modules ?? {};

// ------------------------------------------------------------------- shape

test('manifest declares the three required top-level sections', () => {
  assert.ok(manifest.app, 'manifest.app is required');
  assert.ok(manifest.modules, 'manifest.modules is required');
  assert.ok(manifest.permissions, 'manifest.permissions is required');
});

test('app.runtime uses a currently supported Node.js runtime', () => {
  const name = manifest.app?.runtime?.name;
  assert.ok(
    ['nodejs24.x', 'nodejs26.x', 'nodejs22.x'].includes(name),
    `unexpected runtime ${name}`,
  );
});

test('app.rovo is present because rovo:skill and rovo:mcp are declared', () => {
  assert.ok(modules['rovo:skill'], 'expected a rovo:skill module');
  assert.ok(modules['rovo:mcp'], 'expected a rovo:mcp module');
  const rovo = manifest.app?.rovo;
  assert.ok(rovo, 'app.rovo is enforced from 2027-01-05 and must be present now');
  assert.ok(rovo.tag && rovo.tag.length <= 8, 'app.rovo.tag must be 1..8 characters');
  assert.ok(
    rovo.description && rovo.description.length <= 100,
    'app.rovo.description must be at most 100 characters',
  );
});

// -------------------------------------------------------- module constraints

test('every function handler is exported from src/index.js', () => {
  const source = readFileSync(join(ROOT, 'src', 'index.js'), 'utf8');
  const functions = modules.function ?? [];
  assert.ok(functions.length > 0);

  for (const fn of functions) {
    const handler = fn.handler;
    assert.ok(handler, `function ${fn.key} has no handler`);
    const [file, exportName] = handler.split('.');
    const filePath = join(ROOT, 'src', `${file}.js`);
    assert.ok(existsSync(filePath), `handler file ${filePath} does not exist`);
    const body = readFileSync(filePath, 'utf8');
    const exported =
      new RegExp(`export\\s+(?:const|function|async\\s+function)\\s+${exportName}\\b`).test(body) ||
      new RegExp(`export\\s*\\{[^}]*\\b${exportName}\\b`).test(body);
    assert.ok(exported, `handler ${exportName} is not exported from src/${file}.js`);
  }
});

test('every action references a declared function', () => {
  const functionKeys = new Set((modules.function ?? []).map((f) => f.key));
  for (const action of modules.action ?? []) {
    assert.ok(functionKeys.has(action.function), `action ${action.key} -> unknown function ${action.function}`);
  }
});

test('every action declares the fields Rovo requires', () => {
  for (const action of modules.action ?? []) {
    assert.ok(action.description?.length<=255, 'Forge action descriptions must fit 255 characters');
    for (const field of ['key', 'name', 'actionVerb', 'description']) {
      assert.ok(action[field], `action ${action.key} is missing ${field}`);
    }
    assert.ok(
      ['GET', 'CREATE', 'UPDATE', 'DELETE', 'TRIGGER'].includes(action.actionVerb),
      `action ${action.key} has invalid actionVerb ${action.actionVerb}`,
    );
    assert.ok(action.inputs, `action ${action.key} must declare inputs`);
  }
});

test('action keys are unique and within the 64-character limit', () => {
  const keys = (modules.action ?? []).map((a) => a.key);
  assert.equal(new Set(keys).size, keys.length, 'duplicate action keys');
  for (const key of keys) {
    assert.ok(/^[a-zA-Z0-9_-]+$/.test(key), `action key ${key} has invalid characters`);
    assert.ok(key.length < 64, `action key ${key} is too long`);
  }
});

test('rovo:mcp references only declared actions, at most 50, name at most 30 chars', () => {
  const actionKeys = new Set((modules.action ?? []).map((a) => a.key));
  for (const server of modules['rovo:mcp'] ?? []) {
    assert.ok(server.name.length <= 30, `rovo:mcp name "${server.name}" exceeds 30 characters`);
    const tools = server.tools ?? [];
    assert.ok(tools.length > 0, 'rovo:mcp must expose at least one tool');
    assert.ok(tools.length <= 50, 'rovo:mcp exposes at most 50 tools');
    for (const tool of tools) {
      assert.ok(actionKeys.has(tool), `rovo:mcp tool ${tool} is not a declared action`);
    }
  }
});

test('rovo:mcp declares at most one module (platform limit)', () => {
  const list = modules['rovo:mcp'] ?? [];
  assert.ok(list.length <= 1, 'an app can have at most one rovo:mcp module');
});

test('the rovo agent references declared actions and skills', () => {
  const actionKeys = new Set((modules.action ?? []).map((a) => a.key));
  const skillKeys = new Set((modules['rovo:skill'] ?? []).map((s) => s.key));

  const agents = modules['rovo:agent'] ?? [];
  assert.ok(agents.length > 0, 'expected at least one rovo:agent');

  for (const agent of agents) {
    assert.ok(agent.name.length <= 30, `agent name "${agent.name}" exceeds 30 characters`);
    assert.ok(agent.prompt, `agent ${agent.key} needs a prompt`);
    assert.ok(/^[a-zA-Z0-9_-]+$/.test(agent.key));

    for (const action of agent.actions ?? []) {
      assert.ok(actionKeys.has(action), `agent ${agent.key} references unknown action ${action}`);
    }
  }
});

test('the agent prompt resource resolves to a real file', () => {
  const agents = modules['rovo:agent'] ?? [];
  const prompt = agents[0]?.prompt ?? '';
  const match = /^resource:([^;]+);(.+)$/.exec(prompt);
  assert.ok(match, `expected prompt to be a resource reference, got "${prompt}"`);
  const [, resourceKey, relativePath] = match;

  const resource = (manifest.resources ?? []).find((r) => r.key === resourceKey);
  assert.ok(resource, `prompt references unknown resource ${resourceKey}`);
  const full = join(ROOT, resource.path, relativePath);
  assert.ok(existsSync(full), `prompt file ${full} does not exist`);
  const body = readFileSync(full, 'utf8');
  assert.ok(body.trim().length > 200, 'agent prompt is suspiciously short');
});

// ------------------------------------------------------------------- skills

test('every skill directory exists and its SKILL.md frontmatter is valid', () => {
  for (const skill of modules['rovo:skill'] ?? []) {
    const dir = skill.source?.dir;
    assert.ok(dir, `skill ${skill.key} has no source.dir`);
    const file = join(ROOT, dir, 'SKILL.md');
    assert.ok(existsSync(file), `SKILL.md missing at ${file}`);

    // LF-normalised: `/^---\n/` does not match a CRLF checkout, and this test failed on a
    // clean Windows clone because the frontmatter fence ends in `\r\n`.
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const fm = /^---\n([\s\S]*?)\n---\n/.exec(text);
    assert.ok(fm, `SKILL.md at ${dir} has no YAML frontmatter`);

    const name = /^name:\s*(.+)$/m.exec(fm[1])?.[1]?.trim();
    const description = /^description:\s*(.+)$/m.exec(fm[1])?.[1]?.trim();

    assert.equal(name, dir.split('/').pop(), 'skill name must match its directory name');
    assert.ok(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(name), `skill name ${name} has invalid characters`);
    assert.ok(name.length <= 55, 'skill name must be at most 55 characters');
    assert.ok(
      description && description.length >= 50 && description.length <= 1024,
      'skill description must be 50..1024 characters',
    );
  }
});

test("each skill's allowed-tools covers its declared action dependencies", () => {
  for (const skill of modules['rovo:skill'] ?? []) {
    const actionKeys = new Set((modules.action ?? []).map((a) => a.key));
    const declared = skill.dependencies?.tools ?? [];
    const skillDir = skill.source.dir;
    const text = readFileSync(join(ROOT, skillDir, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    const allowed = /^allowed-tools:\s*(.+)$/m.exec(text)?.[1]?.trim().split(/\s+/) ?? [];

    for (const tool of declared) {
      assert.ok(actionKeys.has(tool), `skill ${skill.key} depends on unknown action ${tool}`);
      assert.ok(allowed.includes(tool), `skill ${skill.key} omits ${tool} from allowed-tools`);
    }
  }
});

// --------------------------------------------------------------- resources

test('every UI module points at a declared resource', () => {
  const resourceKeys = new Set((manifest.resources ?? []).map((r) => r.key));
  const panels = modules['jira:issuePanel'] ?? [];
  assert.ok(panels.length > 0, 'expected a jira:issuePanel module');

  for (const panel of panels) {
    const base = String(panel.resource).split('/')[0];
    assert.ok(resourceKeys.has(base), `issue panel references unknown resource ${panel.resource}`);
    assert.equal(panel.render, 'native', 'UI Kit modules must set render: native');
    assert.ok(panel.resolver?.function, 'issue panel needs a resolver function');
    const functionKeys = new Set((modules.function ?? []).map((f) => f.key));
    assert.ok(
      functionKeys.has(panel.resolver.function),
      `panel resolver ${panel.resolver.function} is not a declared function`,
    );
  }
});

test('resource paths exist and keys obey the 23-character limit', () => {
  for (const resource of manifest.resources ?? []) {
    assert.ok(resource.key.length <= 23, `resource key ${resource.key} is too long`);
    assert.ok(/^[a-zA-Z0-9_-]+$/.test(resource.key));
    assert.ok(existsSync(join(ROOT, resource.path)), `resource path ${resource.path} does not exist`);
  }
});

// --------------------------------------------------------------- permissions

test('declared scopes are the minimum this app needs', () => {
  const scopes = manifest.permissions?.scopes ?? [];
  assert.ok(scopes.includes('read:jira-work'), 'reading issues needs read:jira-work');
  assert.ok(
    scopes.includes('write:jira-work'),
    'posting the card as a comment needs write:jira-work',
  );
  assert.ok(
    !scopes.some((s) => s.startsWith('delete:')),
    'this app never deletes anything; delete scopes should not be requested',
  );
});

test('no external egress is declared (keeps Runs on Atlassian eligibility)', () => {
  const backend = manifest.permissions?.external?.fetch?.backend;
  const list = Array.isArray(backend) ? backend : [];
  assert.equal(list.length, 0, 'the app must not call external hosts; this is a core selling point');
});

test('the app id is a real ARI or an obvious placeholder', () => {
  const id = manifest.app?.id ?? '';
  assert.match(id, /^ari:cloud:ecosystem::app\/[0-9a-f-]{36}$/, 'app.id must be an ARI');
});

test('the panel does not pin a viewport size that clipped it on the live site', () => {
  // `viewportSize: medium` pushed the heading and score under the sticky page header in a
  // 1037px issue view. It was commented out, then restored in a commit whose message was
  // about documentation and never redeployed — so the repo and the live app disagreed about
  // the panel layout. Omitting the property lets Forge size the panel to the space it gets.
  const panel = modules['jira:issuePanel']?.[0] ?? {};
  assert.equal(
    panel.viewportSize,
    undefined,
    'viewportSize must stay unset — `medium` clipped the panel on the live site',
  );
});

test('.forgeignore never excludes a file the deployed app needs', () => {
  // The ignore file drops tests and docs from the upload. Two files are load-bearing at
  // runtime and would break the deploy if they were ever caught by a broad pattern:
  // the skill's SKILL.md (rovo:skill fails without it) and the agent prompt resource.
  const ignorePath = join(ROOT, '.forgeignore');
  if (!existsSync(ignorePath)) return; // the file is optional

  const patterns = readFileSync(ignorePath, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  const required = [
    'skills/context-card-briefing/SKILL.md',
    'resources/agent/prompts/agent-prompt.md',
    'src/index.js',
    'src/frontend/index.jsx',
  ];

  for (const file of required) {
    for (const pattern of patterns) {
      // A bare `*.md` or a directory pattern that would swallow this file is the failure.
      const swallows = pattern === file
        || (pattern.endsWith('/') && file.startsWith(pattern))
        || (pattern.startsWith('*.') && file.endsWith(pattern.slice(1)));
      assert.equal(
        swallows,
        false,
        `.forgeignore pattern "${pattern}" would drop ${file}, which the deployed app needs`,
      );
    }
  }

  // And the inverse: the tests really are excluded, or the file is not earning its place.
  assert.ok(
    patterns.includes('tests/'),
    '.forgeignore should exclude tests/ — otherwise it only adds noise to the upload',
  );
});

test('.forgeignore keeps the seeder manifest out of the deployed artefact', () => {
  // manifest.yml.seeder declares a webtrigger plus read:jira-user, manage:jira-project and
  // manage:jira-configuration — none of which the app uses. Forge only reads manifest.yml,
  // so the file is inert at runtime, but a judge downloading the artefact would see an app
  // that appears to ask for project-admin rights, contradicting "the app requests only
  // three scopes". The file stays in the repo because reseeding the demo data needs it.
  const patterns = readFileSync(join(ROOT, '.forgeignore'), 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  assert.ok(
    patterns.includes('manifest.yml.seeder'),
    'manifest.yml.seeder must be excluded from the upload — it advertises scopes the app does not use',
  );

  // A broad pattern would be the other way to catch it; make sure none was introduced that
  // would also swallow the real manifest.
  assert.equal(
    patterns.some((p) => p === 'manifest.yml' || p === '*.yml'),
    false,
    'the real manifest.yml must never be excluded',
  );
});

test('Relay handoff is a read-only agent action and accepts only the Jira key',()=>{
  const action=modules.action.find(a=>a.key==='read-relay-handoff');
  assert.equal(action.actionVerb,'GET');
  assert.deepEqual(Object.keys(action.inputs),['issueKey']);
  assert.ok(modules['rovo:agent'][0].actions.includes(action.key));
  assert.equal(modules.action.some(a=>a.function==='acceptHandoff'),false);
  const prompt=readFileSync(join(ROOT,'resources/agent/prompts/agent-prompt.md'),'utf8');
  assert.match(prompt,/read-relay-handoff/);
});
