import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { randomUUID } from 'node:crypto';

const run = promisify(execFile);
const script = fileURLToPath(new URL('../scripts/demo-apply.js', import.meta.url));
const original = new URL('../examples/local-project/app.css', import.meta.url);

test('one-command demo applies only to its isolated copy', { timeout: 20000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-demo-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, 'demo');
  const before = await readFile(original, 'utf8');
  const { stdout } = await run(process.execPath, [script, '--out', output]);
  assert.match(stdout, /Applied and verified/);
  assert.equal(await readFile(original, 'utf8'), before);
  assert.match(await readFile(join(output, 'project', 'app.css'), 'utf8'), /ReleaseLens verified patch/);
  const config = JSON.parse(await readFile(join(output, 'project', 'config.json'), 'utf8'));
  assert.ok(config.screens.every(screen => screen.url === 'http://127.0.0.1:4173/'));
  const application = JSON.parse(await readFile(join(output, 'before', 'application.json'), 'utf8'));
  assert.equal(application.status, 'applied');
  const after = JSON.parse(await readFile(join(output, 'after', 'report.json'), 'utf8'));
  assert.ok(after.baseline.every(screen => screen.differentPixels === 0));
  await assert.rejects(run(process.execPath, [script, '--out', output]), /EEXIST/);
});

test('rejects output inside the example before creating it', async t => {
  const output = fileURLToPath(new URL(`../examples/local-project/demo-${randomUUID()}`, import.meta.url));
  t.after(() => rm(output, { recursive: true, force: true }));
  await assert.rejects(run(process.execPath, [script, '--out', output]), /outside the example directory/);
  await assert.rejects(readFile(join(output, 'project', 'app.css')), { code: 'ENOENT' });
});

test('the demo still works after the source example has been repaired', { timeout: 20000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'releaselens-demo-repaired-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'examples'));
  for (const name of ['src', 'scripts', 'examples/local-project']) {
    await cp(new URL(`../${name}/`, import.meta.url), join(root, name), { recursive: true });
  }
  await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), join(root, 'node_modules'), 'dir');
  const css = join(root, 'examples/local-project/app.css');
  await writeFile(css, (await readFile(css, 'utf8')) + '\n/* ReleaseLens verified patch */\n.release-button { padding: 12px 20px; }\n');
  const output = join(root, 'demo');
  await run(process.execPath, [join(root, 'scripts/demo-apply.js'), '--out', output]);
  assert.equal(JSON.parse(await readFile(join(output, 'before', 'application.json'), 'utf8')).status, 'applied');
});
