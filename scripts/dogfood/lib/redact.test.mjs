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
    assert.equal(redact(`D:\\work\\${user}\\cache.db`), '<LOCAL_PATH>');
    assert.equal(redact(`logs/${user}/cache.db`), 'logs/<user>/cache.db');
    assert.equal(redact(`Error for user ${user} on host`), 'Error for user <user> on host');
    assert.equal(redact(`withdraw raw ${user}999`), `withdraw raw ${user}999`);
  }

  // Non-home Windows drive paths (e.g. ProgramData, D:\...)
  assert.equal(redact('Failed loading C:\\ProgramData\\Binance\\config.json'), 'Failed loading <LOCAL_PATH>');
  assert.equal(redact('Saved crash dump at D:/builds/bcm/dump.dmp'), 'Saved crash dump at <LOCAL_PATH>');

  // Single-character username redaction inside path segments (without mangling normal prose)
  assert.equal(
    redact('a path logs/a/err.log failed for a', { username: 'a', hostname: 'box1', homedir: '' }),
    'a path logs/<user>/err.log failed for a',
  );

  // Common secrets, API headers, Bearer tokens, and Feishu/Lark webhook URLs
  assert.equal(
    redact('GET /fapi/v2/account?timestamp=123&signature=abcdef1234567890ABCD&access_token=tok_xyz'),
    'GET /fapi/v2/account?timestamp=123&signature=<redacted>&access_token=<redacted>',
  );
  assert.equal(
    redact('Header X-MBX-APIKEY: mySecretApiKey12345 failed'),
    'Header X-MBX-APIKEY: <redacted> failed',
  );
  assert.equal(
    redact('Header "X-MBX-APIKEY": "mySecretApiKey12345" failed'),
    'Header "X-MBX-APIKEY": "<redacted>" failed',
  );
  assert.equal(
    redact('CG-API-KEY=cg_live_9876543210'),
    'CG-API-KEY=<redacted>',
  );
  assert.equal(
    redact('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig'),
    'Authorization: Bearer <redacted>',
  );
  assert.equal(
    redact('Webhook failed: https://open.feishu.cn/open-apis/bot/v2/hook/1234abcd-5678-ef90-1234-567890abcdef'),
    'Webhook failed: https://open.feishu.cn/open-apis/bot/v2/hook/<redacted>',
  );
  assert.equal(
    redact('Webhook failed: https://open.larksuite.com/open-apis/bot/v2/hook/abcd1234-ef56-7890'),
    'Webhook failed: https://open.larksuite.com/open-apis/bot/v2/hook/<redacted>',
  );

  // PID and Windows Event Log Process ID redaction (#435)
  assert.equal(redact('Process exited (PID=12345, lastPid=6789)'), 'Process exited (PID=<n>, lastPid=<n>)');
  assert.equal(redact('Faulting Process ID: 0x1a2b in binance-copy-monitor.exe'), 'Faulting Process ID: <n> in binance-copy-monitor.exe');
  assert.equal(redact('Process ID: 4567 exited'), 'Process ID: <n> exited');
}

if (typeof globalThis.test === 'function') {
  globalThis.test('redact scrubs local paths, usernames, and hostnames', runAssertions);
} else {
  runAssertions();
  console.log('redact.test.mjs: all assertions passed');
}
