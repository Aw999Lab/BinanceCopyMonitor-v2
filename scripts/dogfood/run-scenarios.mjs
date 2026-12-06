import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { connectMainPage, prepareScenarioPage } from './lib/cdp.mjs';

function parseArgs(argv) {
  const args = { port: 9333, outDir: '', version: 'unknown' };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--port' && argv[i + 1]) args.port = Number(argv[i + 1]);
    if (argv[i] === '--out' && argv[i + 1]) args.outDir = argv[i + 1];
    if (argv[i] === '--version' && argv[i + 1]) args.version = argv[i + 1];
  }
  if (!args.outDir) {
    throw new Error('--out <runDir> is required');
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const scenariosDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scenarios');
const screenshotsDir = path.join(args.outDir, 'screenshots');
fs.mkdirSync(screenshotsDir, { recursive: true });

const scenarioFiles = fs
  .readdirSync(scenariosDir)
  .filter((f) => f.endsWith('.mjs'))
  .sort();

const report = {
  runId: path.basename(args.outDir),
  version: args.version,
  startedAt: new Date().toISOString(),
  finishedAt: null,
  status: 'passed',
  consoleErrors: [],
  pageErrors: [],
  scenarios: [],
};

let browser;
try {
  const conn = await connectMainPage(args.port, 15000);
  browser = conn.browser;
  const page = conn.page;

  const currentConsoleErrors = [];
  const currentPageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const entry = { at: new Date().toISOString(), text: msg.text() };
      report.consoleErrors.push(entry);
      currentConsoleErrors.push(entry);
    }
  });
  page.on('pageerror', (err) => {
    const entry = { at: new Date().toISOString(), text: String(err) };
    report.pageErrors.push(entry);
    currentPageErrors.push(entry);
  });

  for (const file of scenarioFiles) {
    const mod = await import(pathToFileURL(path.join(scenariosDir, file)).href);
    const scenarioName = mod.name || file.replace(/\.mjs$/, '');
    const t0 = Date.now();
    const cErrStart = currentConsoleErrors.length;
    const pErrStart = currentPageErrors.length;

    const ctx = {
      screenshot: async (label) => {
        const dest = path.join(screenshotsDir, `${label}.png`);
        await page.screenshot({ path: dest, fullPage: false });
        return dest;
      },
    };

    try {
      await prepareScenarioPage(page);
      const details = await mod.run(page, ctx);
      const durationMs = Date.now() - t0;
      const newPageErrors = currentPageErrors.slice(pErrStart);
      const newConsoleErrors = currentConsoleErrors.slice(cErrStart);
      if (newPageErrors.length > 0) {
        throw new Error(`Uncaught pageerror during scenario: ${newPageErrors.map((e) => e.text).join('; ')}`);
      }
      report.scenarios.push({
        name: scenarioName,
        file,
        status: 'passed',
        durationMs,
        consoleErrorCount: newConsoleErrors.length,
        details: details ?? null,
      });
    } catch (err) {
      const durationMs = Date.now() - t0;
      const failShot = path.join(screenshotsDir, `${scenarioName}-FAIL.png`);
      await page.bringToFront().catch(() => {});
      await page.screenshot({ path: failShot, fullPage: false, timeout: 8000 }).catch(() => {});
      report.status = 'failed';
      report.scenarios.push({
        name: scenarioName,
        file,
        status: 'failed',
        durationMs,
        error: err instanceof Error ? err.message : String(err),
        screenshot: fs.existsSync(failShot) ? failShot : null,
        consoleErrors: currentConsoleErrors.slice(cErrStart),
      });
      // Dismiss any leftover modal/drawer so one scenario failure doesn't block subsequent scenarios
      await page.keyboard.press('Escape').catch(() => {});
    }
  }
} finally {
  if (browser) {
    await browser.close().catch(() => {});
  }
}

report.finishedAt = new Date().toISOString();

const reportPath = path.join(args.outDir, 'report.json');
fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');

const lines = [
  `# Dogfood Run \`${report.runId}\``,
  ``,
  `- **Version**: \`${report.version}\``,
  `- **Status**: **${report.status.toUpperCase()}**`,
  `- **Started**: ${report.startedAt}`,
  `- **Finished**: ${report.finishedAt}`,
  `- **Console Errors**: ${report.consoleErrors.length}`,
  `- **Page Errors**: ${report.pageErrors.length}`,
  ``,
  `| Scenario | Status | Duration | Details / Error |`,
  `| --- | --- | --- | --- |`,
];

for (const s of report.scenarios) {
  const info = s.status === 'passed'
    ? (s.details ? JSON.stringify(s.details) : 'ok')
    : `**${s.error}**${s.screenshot ? ` (screenshot: \`${s.screenshot}\`)` : ''}`;
  lines.push(`| ${s.name} | ${s.status} | ${s.durationMs}ms | ${info.replace(/\|/g, '\\|')} |`);
}

fs.writeFileSync(path.join(args.outDir, 'summary.md'), lines.join('\n') + '\n', 'utf8');
console.log(JSON.stringify({ status: report.status, reportPath, scenarioCount: report.scenarios.length }));
if (report.status !== 'passed') {
  process.exitCode = 1;
}
