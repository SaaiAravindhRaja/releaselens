import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { PNG } from 'pngjs';
import { stylesFor } from '../src/styles.js';
import { capturePage } from '../src/visual.js';

const execute = promisify(execFile);
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const example = fileURLToPath(new URL('../examples/local-project/', import.meta.url));

test('local example checks, applies and verifies the real stylesheet', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-example-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const project = join(directory, 'project');
  await cp(example, project, { recursive: true });
  await writeFile(join(project, 'package.json'), '{"type":"module"}\n');
  const { startServer } = await import(pathToFileURL(join(project, 'server.js')).href);
  const server = await startServer();
  t.after(() => server.close());

  const configPath = join(project, 'config.json');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const design = JSON.parse(await readFile(join(project, 'design.json'), 'utf8'));
  for (const screen of config.screens) {
    // Check the shipped images independently of local font rasterization.
    const referencePath = join(project, screen.reference.file);
    const checkedIn = PNG.sync.read(await readFile(referencePath));
    assert.equal(checkedIn.width, screen.width);
    assert.equal(checkedIn.height, screen.height);

    screen.url = server.baseUrl;
    // The comparison uses references rendered by the browser under test.
    const image = await capturePage({
      url: screen.url, width: screen.width, height: screen.height,
      readySelector: screen.readySelector, css: stylesFor(design, screen.mappings),
    });
    await writeFile(referencePath, image);
  }
  await writeFile(configPath, JSON.stringify(config));
  const stylesheet = join(project, 'app.css');
  const original = await readFile(stylesheet, 'utf8');

  async function run(command, output, extra = []) {
    return execute(process.execPath, [cli, command, configPath, '--out', join(directory, output), ...extra]);
  }

  await assert.rejects(run('check', 'before'), error => error.code === 1);
  const before = JSON.parse(await readFile(join(directory, 'before', 'report.json'), 'utf8'));
  assert.equal(before.baseline.length, 2);
  assert.ok(before.baseline.every(screen => screen.ratio > 0));
  assert.equal(await readFile(stylesheet, 'utf8'), original);

  await run('repair', 'repair', ['--apply']);
  const application = JSON.parse(await readFile(join(directory, 'repair', 'application.json'), 'utf8'));
  assert.equal(application.status, 'applied');
  assert.ok(application.screens.every(screen => screen.ratio === 0));
  assert.match(await readFile(stylesheet, 'utf8'), /ReleaseLens verified patch/);

  await run('check', 'after');
  const after = JSON.parse(await readFile(join(directory, 'after', 'report.json'), 'utf8'));
  assert.ok(after.baseline.every(screen => screen.ratio === 0));
});
