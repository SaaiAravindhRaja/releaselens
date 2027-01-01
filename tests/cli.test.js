import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));

test('help describes commands and opt-in watch controls without opening a browser', async () => {
  const { stdout } = await run(process.execPath, [cli, '--help']);
  assert.match(stdout, /watch config\.json/);
  assert.match(stdout, /--retry-failed/);
  assert.match(stdout, /--keep-awake/);
});

test('watch rejects invalid apply configuration before starting', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'config.json');
  await writeFile(file, JSON.stringify({ stylesheet: 'missing.css', screens: [{ name: 'screen',
    url: 'http://127.0.0.1:1/', width: 10, height: 10, reference: { file: 'missing.png' } }] }));
  await assert.rejects(run(process.execPath, [cli, 'watch', file, '--retry-failed']), /requires --apply/);
  await assert.rejects(run(process.execPath, [cli, 'watch', file, '--apply', '--keep-awake']), /ENOENT/);
});

test('validates configuration without starting a browser or reading references', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-validate-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'config.json');
  const config = { screens: [{
    name: 'screen', url: 'http://127.0.0.1:1/', width: 10, height: 10,
    reference: { file: 'not-present.png' },
  }] };
  await writeFile(file, JSON.stringify(config));
  assert.match((await run(process.execPath, [cli, 'validate', file])).stdout, /Configuration is valid/);
  config.screens[0].width = 0;
  await writeFile(file, JSON.stringify(config));
  await assert.rejects(run(process.execPath, [cli, 'validate', file]), error =>
    error.code === 1 && error.stderr.includes('config.screens[0].width'));
});

test('applies a mapped patch to a real stylesheet and verifies the served page', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const stylesheet = join(directory, 'app.css');
  await writeFile(stylesheet, 'body{margin:0}.button{display:inline-block;background:#123;color:white;padding:4px}');
  await writeFile(join(directory, 'design.json'), JSON.stringify({
    id: '1:2', paddingLeft: 12, paddingRight: 12, paddingTop: 12, paddingBottom: 12,
  }));
  const server = createServer(async (request, response) => {
    if (request.url === '/app.css') {
      response.writeHead(200, { 'content-type': 'text/css' });
      response.end(await readFile(stylesheet));
    } else {
      response.writeHead(200, { 'content-type': 'text/html' });
      const style = request.url === '/reference'
        ? '<style>body{margin:0}.button{display:inline-block;background:#123;color:white;padding:12px}</style>'
        : '<link rel="stylesheet" href="/app.css">';
      response.end(`<!doctype html>${style}<span class="button">Continue</span>`);
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  await writeFile(join(directory, 'config.json'), JSON.stringify({
    stylesheet: 'app.css',
    screens: [{
      name: 'button', url: `${base}/app`, width: 160, height: 100,
      reference: { url: `${base}/reference` }, designFile: 'design.json',
      mappings: [{ selector: '.button', nodeId: '1:2',
        properties: ['paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom'] }],
    }],
  }));
  const output = join(directory, 'report');
  await run(process.execPath, [cli, 'repair', join(directory, 'config.json'), '--apply', '--out', output]);
  assert.match(await readFile(stylesheet, 'utf8'), /padding-left: 12px/);
  const application = JSON.parse(await readFile(join(output, 'application.json'), 'utf8'));
  assert.equal(application.status, 'applied');
  assert.equal(application.screens[0].ratio, 0);
  assert.equal(application.verificationReport, 'verification/report.html');
  const verified = JSON.parse(await readFile(join(output, 'verification', 'report.json'), 'utf8'));
  assert.equal(verified.baseline[0].ratio, 0);
  assert.match(await readFile(join(output, application.verificationReport), 'utf8'), /ReleaseLens rehearsal report/);
});

test('rolls back when a stylesheet is not loaded even with a nonzero tolerance', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'releaselens-cli-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const stylesheet = join(directory, 'unused.css');
  const original = 'body { margin: 0; }\n';
  await writeFile(stylesheet, original);
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    const color = request.url === '/reference' ? 'white' : 'black';
    response.end(`<!doctype html><style>html,body{margin:0;background:white}.box{width:2px;height:2px;background:${color}}</style><div class="box"></div>`);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  await writeFile(join(directory, 'config.json'), JSON.stringify({
    stylesheet: 'unused.css', maxIncrease: 0.001,
    screens: [{ name: 'box', url: `${base}/app`, width: 100, height: 100,
      reference: { url: `${base}/reference` } }],
    candidates: [{ name: 'white', css: '.box { background: white; }' }],
  }));
  const output = join(directory, 'report');
  await assert.rejects(
    run(process.execPath, [cli, 'repair', join(directory, 'config.json'), '--apply', '--out', output]),
    error => {
      assert.match(error.stdout, /white: accepted/);
      assert.match(error.stderr, /Stylesheet verification failed/);
      return true;
    },
  );
  assert.equal(await readFile(stylesheet, 'utf8'), original);
  const application = JSON.parse(await readFile(join(output, 'application.json'), 'utf8'));
  assert.equal(application.status, 'failed');
});
