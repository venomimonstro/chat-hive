const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('browser modules never default to the visitor’s local API', () => {
  for (const dir of ['lib', 'app', 'components']) {
    const root = path.resolve(__dirname, '..', dir);
    for (const file of fs.readdirSync(root, { recursive: true })) {
      if (!/\.tsx?$/.test(file)) continue;
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      if (/^\s*['"]use client['"]/.test(source)) {
        assert.doesNotMatch(source, /https?:\/\/(localhost|127\.0\.0\.1):8080/, file);
      }
    }
  }
});
