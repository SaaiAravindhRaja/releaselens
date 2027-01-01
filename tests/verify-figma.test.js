import assert from 'node:assert/strict';
import test from 'node:test';
import { PNG } from 'pngjs';
import { verifyFigma } from '../scripts/verify-figma.js';

test('reports node and PNG metadata from the reference', async () => {
  const image = PNG.sync.write(new PNG({ width: 4, height: 3 }));
  const result = await verifyFigma({ fileKey: 'abc123', nodeId: '12-34' }, async (input) => {
    assert.deepEqual(input, { fileKey: 'abc123', nodeId: '12-34' });
    return { image, version: 'v42' };
  });
  assert.deepEqual(result, { nodeId: '12:34', version: 'v42', width: 4, height: 3 });
});

test('handles an absent version and rejects invalid PNGs', async () => {
  const input = { fileKey: 'abc123', nodeId: '12:34' };
  const image = PNG.sync.write(new PNG({ width: 1, height: 1 }));
  assert.equal((await verifyFigma(input, async () => ({ image }))).version, null);
  await assert.rejects(verifyFigma(input, async () => ({ image: Buffer.from('invalid') })));
});
