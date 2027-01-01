import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLeaseError, withSpriteLease } from '../src/sprite-lease.js';

function untilAbort(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason);
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

test('acquires, renews and releases around work', async () => {
  const commands = [];
  let waits = 0;
  let secondWait;
  const waiting = new Promise(resolve => { secondWait = resolve; });
  const value = await withSpriteLease({
    intervalMs: 10,
    execute: async (command, args) => { commands.push([command, ...args]); },
    wait: async (_ms, signal) => {
      if (++waits === 1) return;
      secondWait();
      await untilAbort(signal);
    },
  }, async signal => {
    await waiting;
    assert.equal(signal.aborted, false);
    return 42;
  });
  assert.equal(value, 42);
  assert.deepEqual(commands, [
    ['sprite-env', 'keep-awake', '--for', '10m'],
    ['sprite-env', 'keep-awake', '--for', '10m'],
    ['sprite-env', 'keep-awake', '--release'],
  ]);
});

test('renewal failure aborts work, reports the error, and releases', async () => {
  const commands = [];
  const errors = [];
  const failure = new Error('renew failed');
  await assert.rejects(withSpriteLease({
    intervalMs: 10,
    wait: async () => {},
    execute: async (_command, args) => {
      commands.push(args);
      if (commands.length === 2) throw failure;
    },
    onError: error => errors.push(error),
  }, untilAbort), error => {
    assert.match(error.message, /renewal failed/);
    assert.equal(error.cause, failure);
    return true;
  });
  assert.equal(errors.length, 1);
  assert.deepEqual(commands.at(-1), ['keep-awake', '--release']);
});

test('reports an in-flight renewal failure even if work has already finished', async () => {
  let startRenewal;
  let failRenewal;
  const started = new Promise(resolve => { startRenewal = resolve; });
  const pending = new Promise((_, reject) => { failRenewal = reject; });
  const commands = [];
  const errors = [];
  const operation = withSpriteLease({
    wait: async () => {},
    execute: async (_command, args) => {
      commands.push(args);
      if (commands.length === 2) {
        startRenewal();
        await pending;
      }
    },
    onError: error => errors.push(error),
  }, async () => { await started; return 'finished'; });
  await started;
  // Let work finish and cleanup cancel the renewal timer first.
  await new Promise(resolve => setImmediate(resolve));
  const failure = new Error('renewal command failed');
  failRenewal(failure);
  await assert.rejects(operation, error => {
    assert.match(error.message, /renewal failed/);
    assert.equal(error.cause, failure);
    return true;
  });
  assert.equal(errors.length, 1);
  assert.deepEqual(commands.at(-1), ['keep-awake', '--release']);
});

test('formats nested work and cleanup failures for the CLI', () => {
  const error = new AggregateError([
    new Error('work failed'),
    new Error('release failed', { cause: new Error('command failed') }),
  ], 'work and cleanup failed');
  const message = formatLeaseError(error);
  for (const part of ['work and cleanup failed', 'work failed', 'release failed', 'command failed']) {
    assert.ok(message.includes(part));
  }
});

test('caller abort stops work and releases the lease', async () => {
  const controller = new AbortController();
  const commands = [];
  const reason = new Error('stop');
  await assert.rejects(withSpriteLease({
    signal: controller.signal,
    execute: async (_command, args) => { commands.push(args); },
  }, signal => {
    controller.abort(reason);
    return untilAbort(signal);
  }), error => error === reason);
  assert.deepEqual(commands, [['keep-awake', '--for', '10m'], ['keep-awake', '--release']]);
});

test('acquisition failure does not run work or release; cleanup errors propagate', async () => {
  const failure = new Error('acquire failed');
  let calls = 0;
  await assert.rejects(withSpriteLease({
    execute: async () => { calls++; throw failure; },
  }, () => assert.fail('work must not run')), error => error === failure);
  assert.equal(calls, 1);

  await assert.rejects(withSpriteLease({
    execute: async (_command, args) => {
      if (args.includes('--release')) throw new Error('release failed');
    },
  }, async () => { throw new Error('work failed'); }), error => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors[0].message, 'work failed');
    assert.match(error.errors[1].message, /release failed/);
    return true;
  });
});

test('rejects invalid intervals and an already aborted signal before acquisition', async () => {
  const execute = () => assert.fail('must not acquire');
  for (const intervalMs of [0, -1, 0.5, 600_000, Infinity]) {
    await assert.rejects(withSpriteLease({ intervalMs, execute }, async () => {}), /intervalMs/);
  }
  const controller = new AbortController();
  controller.abort(new Error('already stopped'));
  await assert.rejects(withSpriteLease({ signal: controller.signal, execute }, async () => {}), /already stopped/);
});
