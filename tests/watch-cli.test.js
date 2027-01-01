import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('watch CLI saves a report, stops cleanly, and deduplicates after restart', { timeout: 20_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-watch-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><style>body{margin:0;background:#123}</style><p>Stable page</p>');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const configPath = join(directory, 'config.json');
  const output = join(directory, 'watch');
  await writeFile(configPath, JSON.stringify({ screens: [{
    name: 'home', url, width: 120, height: 80, reference: { url },
  }] }));

  async function firstEvent() {
    const child = spawn(process.execPath, [cli, 'watch', configPath, '--out', output, '--interval', '60']);
    const exited = once(child, 'exit');
    const lines = createInterface({ input: child.stdout });
    let errors = '';
    child.stderr.setEncoding('utf8').on('data', chunk => { errors += chunk; });
    try {
      const line = await Promise.race([
        once(lines, 'line').then(([value]) => value),
        exited.then(([code]) => { throw new Error(`Watcher exited ${code}: ${errors}`); }),
      ]);
      const event = JSON.parse(line);
      child.kill('SIGTERM');
      const [code, signal] = await exited;
      assert.equal(signal, null);
      assert.equal(code, 0, errors);
      return event;
    } finally {
      lines.close();
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    }
  }

  const first = await firstEvent();
  assert.equal(first.type, 'cycle');
  assert.equal(first.status, 'changed');
  assert.match(await readFile(join(first.reportDir, 'report.html'), 'utf8'), /Comparison only/);
  const second = await firstEvent();
  assert.equal(second.status, 'unchanged');
  assert.equal(second.reportDir, first.reportDir);
});
