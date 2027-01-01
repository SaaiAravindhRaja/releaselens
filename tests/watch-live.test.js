import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { capturePage } from '../src/visual.js';
import { stylesFor } from '../src/styles.js';
import { createReleaseLensServer } from '../src/server.js';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
const example = fileURLToPath(new URL('../examples/local-project/', import.meta.url));

test('a running watcher reports a real stylesheet change', { timeout: 25_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-watch-live-'));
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
    screen.url = server.baseUrl;
    const reference = await capturePage({ url: screen.url, width: screen.width, height: screen.height,
      readySelector: screen.readySelector, css: stylesFor(design, screen.mappings) });
    await writeFile(join(project, screen.reference.file), reference);
  }
  await writeFile(configPath, JSON.stringify(config));
  const child = spawn(process.execPath, [cli, 'watch', configPath, '--out', join(directory, 'watch'), '--interval', '1']);
  const exited = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  const events = lines[Symbol.asyncIterator]();
  let errors = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
  async function nextEvent() {
    const next = await events.next();
    if (next.done) throw new Error(`Watcher stopped: ${errors}`);
    return JSON.parse(next.value);
  }
  try {
    const first = await nextEvent();
    assert.equal(first.status, 'changed', errors);
    const stylesheet = join(project, 'app.css');
    await writeFile(stylesheet, (await readFile(stylesheet, 'utf8')) + '\n.release-button{padding:7px 13px}\n');
    const second = await nextEvent();
    assert.equal(second.status, 'changed', errors);
    assert.notEqual(second.fingerprint, first.fingerprint);
    const report = JSON.parse(await readFile(join(second.reportDir, 'report.json'), 'utf8'));
    assert.ok(report.baseline.every(screen => screen.differentPixels > 0));
    child.kill('SIGTERM');
    assert.deepEqual(await exited, [0, null]);

    const applying = spawn(process.execPath, [cli, 'watch', configPath,
      '--out', join(directory, 'apply-watch'), '--interval', '1', '--apply']);
    const applyExit = once(applying, 'exit');
    const applyLines = createInterface({ input: applying.stdout });
    let applyErrors = '';
    applying.stderr.setEncoding('utf8').on('data', chunk => { applyErrors += chunk; });
    try {
      const line = await Promise.race([
        once(applyLines, 'line').then(([value]) => value),
        applyExit.then(([code]) => { throw new Error(`Apply watcher exited ${code}: ${applyErrors}`); }),
      ]);
      const event = JSON.parse(line);
      assert.deepEqual(event.application, { status: 'applied' }, applyErrors);
      assert.match(await readFile(stylesheet, 'utf8'), /ReleaseLens verified patch/);
      const application = JSON.parse(await readFile(join(event.reportDir, 'application.json'), 'utf8'));
      assert.equal(application.status, 'applied');
      assert.ok(application.screens.every(screen => screen.ratio === 0));
      const [cleanLine] = await Promise.race([
        once(applyLines, 'line'),
        applyExit.then(([code]) => { throw new Error(`Apply watcher exited ${code}: ${applyErrors}`); }),
      ]);
      assert.equal(JSON.parse(cleanLine).application.status, 'no-accepted-patch');
      const http = createReleaseLensServer({ configPath: '', watchDir: join(directory, 'apply-watch') });
      await new Promise(resolve => http.listen(0, '127.0.0.1', resolve));
      try {
        const base = `http://127.0.0.1:${http.address().port}`;
        const agent = await (await fetch(`${base}/agent`)).json();
        assert.equal(agent.lastApplied.application.status, 'applied');
        const verification = await fetch(`${base}${agent.lastApplied.reportUrl}`);
        assert.equal(verification.status, 200);
        assert.match(await verification.text(), /ReleaseLens rehearsal report/);
      } finally {
        await new Promise(resolve => http.close(resolve));
      }
      applying.kill('SIGTERM');
      assert.deepEqual(await applyExit, [0, null]);
    } finally {
      applyLines.close();
      if (applying.exitCode === null && applying.signalCode === null) applying.kill('SIGTERM');
    }
  } finally {
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
  }
});
