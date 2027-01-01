import test from 'node:test';
import assert from 'node:assert/strict';
import { getFigmaReference } from '../src/figma.js';

test('reads a node and exports its matching version through the connector', async () => {
  const document = { id: '12:34', type: 'FRAME', name: 'Checkout' };
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: new URL(url), options });
    if (calls.length === 1) {
      return Response.json({ version: 'v42', nodes: { '12:34': { document } } });
    }
    if (calls.length === 2) {
      return Response.json({ err: null, images: { '12:34': 'https://images.example/frame.png' } });
    }
    return new Response(new Uint8Array([137, 80, 78, 71]));
  };
  const result = await getFigmaReference({
    fileKey: 'abc123', nodeId: '12-34', gatewayUrl: 'http://sprite.internal/v1/gateway/figma/', fetchImpl,
  });
  assert.deepEqual(result.document, document);
  assert.equal(result.version, 'v42');
  assert.deepEqual(result.image, Buffer.from([137, 80, 78, 71]));
  assert.equal(calls[0].url.pathname, '/v1/gateway/figma/v1/files/abc123/nodes');
  assert.equal(calls[0].url.searchParams.get('ids'), '12:34');
  assert.equal(calls[1].url.pathname, '/v1/gateway/figma/v1/images/abc123');
  assert.equal(calls[1].url.searchParams.get('version'), 'v42');
  assert.equal(calls[1].url.searchParams.get('format'), 'png');
  assert.equal(calls[2].url.href, 'https://images.example/frame.png');
  assert.ok(calls.every(call => call.options.signal instanceof AbortSignal));
  assert.equal(calls[0].options.signal, calls[2].options.signal);
});

test('reports missing nodes and unavailable renders', async () => {
  const options = { fileKey: 'abc123', nodeId: '12:34', gatewayUrl: 'http://sprite.internal/gateway' };
  await assert.rejects(
    getFigmaReference({ ...options, fetchImpl: async () => Response.json({ nodes: {} }) }),
    /requested node/,
  );
  let count = 0;
  await assert.rejects(
    getFigmaReference({ ...options, fetchImpl: async () => Response.json(++count === 1
      ? { nodes: { '12:34': { document: { id: '12:34' } } } }
      : { images: { '12:34': null } }) }),
    /could not render/,
  );
});

test('reports connector and download errors', async () => {
  const options = { fileKey: 'abc123', nodeId: '12:34', gatewayUrl: 'http://sprite.internal/gateway' };
  await assert.rejects(
    getFigmaReference({ ...options, fetchImpl: async () => new Response('', { status: 429 }) }),
    /HTTP 429/,
  );
  let count = 0;
  await assert.rejects(getFigmaReference({ ...options, fetchImpl: async () => {
    count++;
    if (count === 1) return Response.json({ nodes: { '12:34': { document: { id: '12:34' } } } });
    if (count === 2) return Response.json({ images: { '12:34': 'https://images.example/frame.png' } });
    return new Response('', { status: 404 });
  } }), /download failed \(HTTP 404\)/);
});
