import { connectMainPage, getRenderedSummary } from './cdp.mjs';
import { parseCliArgs } from '../../lib/cli-args.mjs';

const { values } = parseCliArgs(process.argv.slice(2), { flags: ['require-sandbox'] });
const port = values.port ? Number(values.port) : 9333;
const timeoutMs = values.timeout ? Number(values.timeout) : 15000;
const requireSandbox = Boolean(values['require-sandbox']);

let browser;
try {
  const conn = await connectMainPage(port, timeoutMs);
  browser = conn.browser;
  const summary = await getRenderedSummary(conn.page);
  if (summary.rootTextLength === 0) {
    console.error(JSON.stringify({ ok: false, error: '#root innerText is empty', summary }));
    process.exitCode = 1;
  } else if (requireSandbox && !summary.hasSandboxBadge) {
    console.log(JSON.stringify({ ok: false, sandboxUnsupported: true, summary }));
    process.exitCode = 3;
  } else {
    console.log(JSON.stringify({ ok: true, summary }));
  }
} catch (err) {
  console.error(JSON.stringify({ ok: false, error: String(err) }));
  process.exitCode = 1;
} finally {
  if (browser) {
    await browser.close().catch(() => { /* best-effort CDP browser disconnect */ });
  }
}
