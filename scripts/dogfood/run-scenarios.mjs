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

export function isBrowserConnectionLost(err, browser) {
  if (browser && typeof browser.isConnected === 'function' && !browser.isConnected()) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  return /Target page, context or browser has been closed|Browser has been closed/i.test(msg);
}

export function listScenarioFiles(scenariosDir) {
  return fs
    .readdirSync(scenariosDir)
    .filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'))
    .sort()
    .map((file) => ({ file, path: path.join(scenariosDir, file) }));
}

export async function executeScenarios({
  browser,
  page,
  scenariosDir,
  scenarios = null,
  screenshotsDir,
  version = 'unknown',
  runId = 'unknown',
  currentConsoleErrors = [],
  currentPageErrors = [],
  reportConsoleErrors = currentConsoleErrors,
  reportPageErrors = currentPageErrors,
}) {
  const scenarioEntries = scenarios ?? listScenarioFiles(scenariosDir);

  const report = {
    runId,
    version,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    status: 'passed',
    consoleErrors: reportConsoleErrors,
    pageErrors: reportPageErrors,
    scenarios: [],
  };

  for (const entry of scenarioEntries) {
    if (browser && typeof browser.isConnected === 'function' && !browser.isConnected()) {
      break;
    }
    const mod = entry.run ? entry : await import(pathToFileURL(entry.path).href);
    const file = entry.file || `${mod.name || 'scenario'}.mjs`;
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
      if (isBrowserConnectionLost(err, browser)) {
        break;
      }
      // Dismiss any leftover modal/drawer so one scenario failure doesn't block subsequent scenarios
      await page.keyboard.press('Escape').catch(() => {});
    }
  }

  report.finishedAt = new Date().toISOString();
  return report;
}

export async function runCli(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const scenariosDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'scenarios');
  const screenshotsDir = path.join(args.outDir, 'screenshots');
  fs.mkdirSync(screenshotsDir, { recursive: true });

  const consoleErrors = [];
  const pageErrors = [];
  let browser;
  let report;

  try {
    const conn = await connectMainPage(args.port, 15000);
    browser = conn.browser;
    const page = conn.page;

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push({ at: new Date().toISOString(), text: msg.text() });
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push({ at: new Date().toISOString(), text: String(err) });
    });

    report = await executeScenarios({
      browser,
      page,
      scenariosDir,
      screenshotsDir,
      version: args.version,
      runId: path.basename(args.outDir),
      currentConsoleErrors: consoleErrors,
      currentPageErrors: pageErrors,
    });
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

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
}

const isMain =
  Boolean(process.argv[1]) &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  await runCli();
}
