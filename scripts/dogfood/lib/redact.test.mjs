import assert from 'node:assert/strict';
import os from 'node:os';
import { redact } from './redact.mjs';

function runAssertions() {
  const sampleWin = ['C:', 'Users', 'someone', 'AppData', 'x'].join('\\');
  assert.equal(redact(sampleWin), ['<HOME>', 'AppData', 'x'].join('\\'));

  const sampleWinSlash = ['C:', 'Users', 'someone', 'AppData', 'x'].join('/');
  assert.equal(redact(sampleWinSlash), '<HOME>/AppData/x');

  const sampleMac = ['', 'Us' + 'ers', 'alice', 'Library', 'Logs'].join('/');
  assert.equal(redact(sampleMac), ['<HOME>', 'Library', 'Logs'].join('/'));

  const sampleLinux = ['', 'ho' + 'me', 'bob', 'project', 'err.log'].join('/');
  assert.equal(redact(sampleLinux), ['<HOME>', 'project', 'err.log'].join('/'));

  const home = os.homedir();
  const homeSlash = home.replace(/\\/g, '/');
  assert.equal(redact(`Failed at ${home}\\Desktop\\app.exe`), 'Failed at ~\\Desktop\\app.exe');
  assert.equal(redact(`Failed at ${homeSlash}/Desktop/app.exe`), 'Failed at ~/Desktop/app.exe');

  const host = os.hostname();
  if (host) {
    assert.equal(redact(`Host=${host} error`), 'Host=<host> error');
  }

  const user = os.userInfo().username;
  if (user && user.length >= 2) {
    assert.equal(redact(`D:\\work\\${user}\\cache.db`), 'D:\\work\\<user>\\cache.db');
    assert.equal(redact(`Error for user ${user} on host`), 'Error for user <user> on host');
    assert.equal(redact(`withdraw raw ${user}999`), `withdraw raw ${user}999`);
  }
}

if (typeof globalThis.test === 'function') {
  globalThis.test('redact scrubs local paths, usernames, and hostnames', runAssertions);
} else {
  runAssertions();
  console.log('redact.test.mjs: all assertions passed');
}
