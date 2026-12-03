import { test } from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';

test('widget simulator builds correctly with TelegramWidget.request support', () => {
  const simPath = '/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/1db1cf5b-96ef-484e-bbb7-dfdc97eb4c18/nocasino_widget_simulator.html';
  assert.ok(fs.existsSync(simPath), 'Simulator HTML artifact should exist');
  const html = fs.readFileSync(simPath, 'utf8');
  assert.match(html, /request\s*:\s*function\s*\(\s*data\s*\)/, 'Simulator iframe shim should implement request(data)');
  assert.match(html, /tg_widget_request/, 'Simulator parent should listen for tg_widget_request messages');
});
