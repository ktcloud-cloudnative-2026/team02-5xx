import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { message, receiver, sender } from './relay.mjs';

const event = {
  priority: 'Warning', time: '2026-12-14T00:40:24.744444024Z', rule: 'Synthetic',
  hostname: 'fixture-node', output: 'PRIVATE_MARKER',
  output_fields: {
    'k8s.ns.name': 'peakorder', 'k8s.pod.name': 'fixture', 'container.name': 'probe',
    'proc.cmdline': 'PRIVATE_MARKER', 'user.name': 'PRIVATE_MARKER',
  },
};

test('fixed allowlist, non-mentioning payload and Discord limits', () => {
  const body = message({ ...event, rule: '@everyone' + 'x'.repeat(5000) }, 'Local');
  assert.deepEqual(body.allowed_mentions.parse, []);
  const fields = body.embeds[0].fields;
  assert.equal(fields.length, 8);
  assert(fields.every(f => f.name.length <= 256 && f.value.length <= 1024));
  assert(JSON.stringify(body).length < 6000);
  assert(!JSON.stringify(body).includes('PRIVATE_MARKER'));
  assert.equal(message({ output_fields: { 'container.name': '<NA>' } }, 'Local').embeds[0].fields.at(-1).value, 'Unknown');
});

function fixture(responses) {
  let time = 0;
  const attempts = [], logs = [];
  const send = sender('PRIVATE_MARKER', {
    now: () => time, wait: async ms => { time += ms; }, log: x => logs.push(x),
    request: async (_, options) => {
      attempts.push(time);
      assert.equal(options.redirect, 'manual');
      const entry = responses.shift();
      if (!entry) throw new Error('PRIVATE_MARKER');
      const [status, headers, text] = entry;
      return new Response(text, { status, headers });
    },
  });
  return { send, attempts, logs };
}

test('honors fractional body/header retry_after and remaining=0 across duplicates', async () => {
  const {send, attempts} = fixture([
    [429, {'Retry-After':'2'}, '{"retry_after":2.5}'],
    [200, {'X-RateLimit-Remaining':'0','X-RateLimit-Reset-After':'3'}], [204],
  ]);
  assert.deepEqual(await Promise.all([send(event), send(event)]), [true,true]);
  assert.deepEqual(attempts, [0,2500,5500]);
});

test('repeated 5xx or transport errors stop after 3, 4xx/redirect stop immediately', async () => {
  for (const [code, expected] of [[503,3],[0,3],[400,1],[401,1],[403,1],[404,1],[302,1]]) {
    const {send, attempts, logs} = fixture(code ? Array(4).fill([code, {}, 'PRIVATE_MARKER']) : []);
    assert.equal(await send(event), false);
    assert.equal(attempts.length, expected);
    assert(!logs.join('').includes('PRIVATE_MARKER'));
  }
});

test('long cooldown refuses new deliveries explicitly without violating rate limit', async () => {
  const {send, attempts} = fixture([[429, {'Retry-After':'60'}]]);
  assert.equal(await send(event), false);
  assert.equal(await send(event), false);
  assert.deepEqual(attempts,[0]);
});

test('loopback inputs preserve duplicates, reject below Warning and propagate failures', async t => {
  const seen = [];
  const srv = receiver('Local', async body => { seen.push(body); return seen.length <= 2; });
  srv.listen(0, '127.0.0.1');
  await once(srv, 'listening');
  t.after(() => srv.close());
  const post = priority => fetch('http://127.0.0.1:' + srv.address().port + '/event', {
    method: 'POST', body: JSON.stringify({...event,priority}),
  }).then(r => r.status);
  for (const level of ['Notice','Informational','Debug']) assert.equal(await post(level),422);
  assert.deepEqual(await Promise.all([post('Warning'),post('Warning')]),[204,204]);
  assert.deepEqual(seen[0],seen[1]);
  assert.equal(await post('Emergency'),503);
  assert.equal(seen.length,3);
});

test('persistent 429 exhausts exactly three attempts', async () => {
  const {send, attempts} = fixture(Array(4).fill([429, {'Retry-After':'3'}]));
  assert.equal(await send(event), false);
  assert.deepEqual(attempts,[0,3000,6000]);
});

test('a timed out request is aborted before the bounded retry', async () => {
  let calls = 0, aborted = false;
  const send = sender('PRIVATE_MARKER', {
    log: () => {},
    request: async (_, {signal}) => {
      calls++;
      if (calls > 1) return new Response(null, { status: 204 });
      // Keep the loop alive while the real AbortSignal deadline expires.
      return new Promise((_, reject) => {
        const timer = setTimeout(() => reject(new Error('timer expired')), 6000);
        signal.addEventListener('abort', () => {
          aborted = true;
          clearTimeout(timer);
          reject(signal.reason);
        }, { once: true });
      });
    },
  });
  const start = Date.now();
  assert.equal(await send(event), true);
  assert.equal(calls, 2);
  assert.equal(aborted, true);
  assert(Date.now() - start >= 3900);
});

test('manual redirects fail once even if response cleanup fails', async () => {
  for (const status of [300, 301, 302, 303, 307, 308, 399]) {
    let calls = 0;
    const logs = [];
    const send = sender('PRIVATE_URL', {
      log: line => logs.push(line),
      request: async () => {
        calls++;
        return {
          status, headers: new Headers(),
          body: { cancel: async () => { throw new Error('PRIVATE_BODY'); } },
        };
      },
    });
    assert.equal(await send(event), false);
    assert.equal(calls, 1);
    assert.deepEqual(logs, ['discord status=' + status + ' attempt=1', 'discord delivery failed']);
  }
});

test('real fetch neither follows nor retries redirects and logs only status', async t => {
  let initial = 0, destination = 0;
  const server = createServer((req, res) => {
    req.resume();
    if (req.url === '/PRIVATE_URL?token=PRIVATE_TOKEN') {
      initial++;
      res.writeHead(302, { Location: '/PRIVATE_DESTINATION' }).end('PRIVATE_RESPONSE');
    } else {
      destination++;
      res.writeHead(204).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));

  const logs = [];
  const url = 'http://127.0.0.1:' + server.address().port + '/PRIVATE_URL?token=PRIVATE_TOKEN';
  const send = sender(url, { log: line => logs.push(line) });
  assert.equal(await send({ content: 'PRIVATE_REQUEST' }), false);
  assert.equal(initial, 1);
  assert.equal(destination, 0);
  assert.deepEqual(logs, ['discord status=302 attempt=1', 'discord delivery failed']);
});
