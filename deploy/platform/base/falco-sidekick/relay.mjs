import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';

const levels = new Set(['Emergency', 'Alert', 'Critical', 'Error', 'Warning']);
const environments = new Set(['Local', 'Dev', 'Prod']);
const deadlineMs = 25000;
const maxAttempts = 3;

function field(name, value) {
  const text = typeof value === 'string' ? value.trim() : '';
  // Eight short fields stay below both per-field and combined embed limits.
  return { name, value: text && text !== '<NA>' ? [...text].slice(0, 240).join('') : 'Unknown', inline: true };
}

export function message(event, environment) {
  const f = event.output_fields ?? {};
  return {
    allowed_mentions: { parse: [] },
    embeds: [{
      title: 'Falco security event',
      fields: [
        field('Environment', environment), field('Priority', event.priority),
        field('Rule', event.rule), field('Detected (UTC)', event.time),
        field('Sensor node', event.hostname), field('Target namespace', f['k8s.ns.name']),
        field('Target pod', f['k8s.pod.name']), field('Target container', f['container.name']),
      ],
    }],
  };
}

// A single per-webhook lane. Never log request bodies, URLs, response bodies or errors.
export function sender(url, { request = fetch, now = Date.now, wait = sleep, log = console.log } = {}) {
  let next = 0;
  let tail = Promise.resolve();
  let pending = 0;

  async function deliver(body, until) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (Math.max(next, now()) >= until) break;
      if (next > now()) await wait(next - now());
      const timeout = Math.min(4000, until - now());
      if (timeout <= 0) break;
      next = now() + 1000;
      let status = 0;
      try {
        const response = await request(url, {
          method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeout),
          headers: { 'Content-Type': 'application/json' }, body,
        });
        status = response.status;
        const h = response.headers;
        const reset = Number(h.get('x-ratelimit-reset-after')) || 0;
        if (h.get('x-ratelimit-remaining') === '0') next = Math.max(next, now() + reset * 1000);
        if (status === 429) {
          const header = Number(h.get('retry-after')) || 0;
          const data = await response.json().catch(() => null);
          const seconds = Math.max(header, Number(data?.retry_after) || 0, reset);
          next = Math.max(next, now() + (seconds > 0 ? seconds : 5) * 1000);
        } else {
          // Cleanup failures must not reclassify a received status as a transport failure.
          try { await response.body?.cancel(); } catch {}
        }
      } catch {
        status = 0;
      }
      log('discord status=' + (status || 'transport-error') + ' attempt=' + attempt);
      if (status === 200 || status === 204) return true;
      if (status !== 429 && status !== 0 && status < 500) break;
      next = Math.max(next, now() + 1000 * 2 ** (attempt - 1));
    }
    log('discord delivery failed');
    return false;
  }

  return (payload) => {
    if (pending >= 32 || next >= now() + deadlineMs) {
      log('discord unavailable: backlog or rate limit');
      return Promise.resolve(false);
    }
    pending++;
    const until = now() + deadlineMs;
    const job = tail.then(() => deliver(JSON.stringify(payload), until));
    tail = job.catch(() => false).finally(() => { pending--; });
    return tail;
  };
}

export function receiver(environment, send) {
  if (!environments.has(environment)) throw new Error('Invalid alert environment');
  return createServer({ requestTimeout: 5000 }, async (req, res) => {
    function finish(status) { res.writeHead(status).end(); }
    if (req.method === 'GET' && req.url === '/ready') return finish(200);
    if (req.method !== 'POST' || req.url !== '/event') return finish(404);
    try {
      const parts = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1048576) return finish(413);
        parts.push(chunk);
      }
      const event = JSON.parse(Buffer.concat(parts).toString('utf8'));
      // Sidekick also forwards its built-in "Test rule" regardless of threshold.
      if (!levels.has(event.priority)) return finish(422);
      const ok = await send(message(event, environment));
      finish(ok ? 204 : 503);
    } catch {
      finish(400);
    }
  });
}

if (import.meta.main) {
  const url = process.env.DISCORD_WEBHOOK_URL ?? '';
  if (!/^https:\/\/discord\.com\/api\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+$/.test(url)) {
    console.error('Invalid Discord webhook configuration');
    process.exit(1);
  }
  // wait=true asks Discord to confirm message creation. Never follow redirects.
  receiver(process.env.ALERT_ENVIRONMENT, sender(url + '?wait=true')).listen(9910, '127.0.0.1');
}
