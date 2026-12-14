// Run after next build. Check the actual rendered HTML, including hydration scripts.
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');
const { setTimeout: sleep } = require('node:timers/promises');
const host = '127.0.0.1';
const port = '37641';

async function main() {
  const app = spawn(process.execPath, ['.next/standalone/server.js'], {
    env: { ...process.env, HOSTNAME: host, PORT: port, NODE_ENV: 'production' },
    stdio: 'inherit'
  });
  const seen = new Set();
  try {
    for (const path of ['/', '/', '/login', '/settings/security', '/requests']) {
      let response;
      for (let attempt = 0; attempt < 60; attempt++) {
        assert.equal(app.exitCode, null, 'web server exited');
        try {
          response = await fetch('http://' + host + ':' + port + path, {
            redirect: 'manual', signal: AbortSignal.timeout(10000)
          });
          break;
        } catch (error) {
          if (error.cause?.code !== 'ECONNREFUSED') throw error;
          await sleep(200);
        }
      }
      assert.equal(response?.status, 200, path);
      const csp = response.headers.get('content-security-policy') || '';
      const scripts = csp.split(';').find(rule => rule.trim().startsWith('script-src '));
      assert.ok(scripts);
      assert.doesNotMatch(scripts, /unsafe-inline|unsafe-eval/);
      const nonce = scripts.match(/'nonce-([^']+)'/)?.[1];
      assert.ok(nonce && !seen.has(nonce), 'expected a fresh nonce');
      seen.add(nonce);
      assert.match(response.headers.get('cache-control') || '', /no-store/);
      const tags = (await response.text()).match(/<script\b[^>]*>/gi) || [];
      assert.ok(tags.length > 0);
      for (const tag of tags) assert.ok(tag.includes('nonce="' + nonce + '"'), path);
    }
    console.log('Production CSP verified on', seen.size, 'responses');
  } finally {
    app.kill();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
