import { connectMainPage, getRenderedSummary } from './cdp.mjs';

function parseArgs(argv) {
  let port = 9333;
  let timeoutMs = 15000;
  let requireSandbox = false;
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--port' && argv[i + 1]) port = Number(argv[i + 1]);
    if (argv[i] === '--timeout' && argv[i + 1]) timeoutMs = Number(argv[i + 1]);
    if (argv[i] === '--require-sandbox') requireSandbox = true;
  }
  return { port, timeoutMs, requireSandbox };
}

const { port, timeoutMs, requireSandbox } = parseArgs(process.argv.slice(2));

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
    await browser.close().catch(() => {});
  }
}
