import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { runRehearsal } from '../src/rehearsal.js';

test('compares interactive states and restores scoped preview CSS after navigation', async t => {
  const server = createServer((request, response) => {
    const route = new URL(request.url, 'http://localhost').pathname;
    const reference = route.startsWith('/reference');
    response.writeHead(200, { 'content-type': 'text/html' });
    if (route === '/reference' || route === '/app') {
      const side = reference ? 'reference' : 'app';
      response.end(`<!doctype html><a id="${side}-start" href="/${side}/checkout">Open checkout</a>`);
      return;
    }
    if (route === '/reference/checkout' || route === '/app/checkout') {
      response.end(`<!doctype html><style>
        html,body { margin: 0; background: white; }
        .confirm { display: inline-block; background: #123; color: white; padding: 4px; }
        .checkout .confirm { padding: ${reference ? 12 : 4}px; }
      </style><main class="checkout"><span class="confirm">Confirm</span></main>
      <aside><span class="confirm">Unchanged</span></aside><div id="ready" hidden>Ready</div>
      <script>setTimeout(() => { document.querySelector('#ready').hidden = false; }, 30);</script>`);
      return;
    }
    response.end('Unknown route');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  const result = await runRehearsal({ screens: [{
    name: 'checkout', url: `${base}/app`, width: 200, height: 120,
    startSelector: '#app-start', readySelector: '#ready',
    actions: [{ type: 'click', selector: '#app-start' }],
    reference: { url: `${base}/reference`, startSelector: '#reference-start', readySelector: '#ready',
      actions: [{ type: 'click', selector: '#reference-start' }] },
  }], candidates: [{ name: 'checkout padding', css: '.checkout .confirm { padding: 12px; }' }] });
  assert.ok(result.baseline[0].differentPixels > 0);
  assert.equal(result.accepted.name, 'checkout padding');
  assert.equal(result.accepted.decision.reason, 'improved');
  assert.equal(result.accepted.screens[0].differentPixels, 0);
});
