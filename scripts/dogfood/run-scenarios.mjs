import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { connectMainPage, prepareScenarioPage } from './lib/cdp.mjs';
import { writeFileAtomic } from '../lib/atomic-fs.mjs';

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

export function isBrowserConnectionLost(err, browser, page = null) {
  if (browser && typeof browser.isConnected === 'function' && !browser.isConnected()) {
    return true;
  }
  if (page && typeof page.isClosed === 'function' && page.isClosed()) {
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

export function isCspConsoleError(text) {
  return /Content Security Policy/i.test(String(text || ''));
}

export function filterUnexpectedConsoleErrors(errors, allowedPatterns = []) {
  const patterns = Array.isArray(allowedPatterns) ? allowedPatterns : [];
  return (errors || []).filter((entry) => {
    const text = String(entry?.text ?? entry ?? '');
    // CSP violations are never exemptable
    if (isCspConsoleError(text)) {
      return true;
    }
    return !patterns.some((pat) => {
      if (pat instanceof RegExp) return pat.test(text);
      return typeof pat === 'string' && pat.length > 0 && text.includes(pat);
    });
  });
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
  allowedConsoleErrorPatterns = [],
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

  const preOrInterConsoleErrors = [];
  const preOrInterPageErrors = [];
  let checkedConsoleCursor = 0;
  let checkedPageCursor = 0;

  for (const entry of scenarioEntries) {
    if (isBrowserConnectionLost(null, browser, page)) {
      break;
    }
    const mod = entry.run ? entry : await import(pathToFileURL(entry.path).href);
    const file = entry.file || `${mod.name || 'scenario'}.mjs`;
    const scenarioName = mod.name || file.replace(/\.mjs$/, '');
    const t0 = Date.now();
    const cErrStart = currentConsoleErrors.length;
    const pErrStart = currentPageErrors.length;
    if (cErrStart > checkedConsoleCursor) {
      preOrInterConsoleErrors.push(...currentConsoleErrors.slice(checkedConsoleCursor, cErrStart));
    }
    if (pErrStart > checkedPageCursor) {
      preOrInterPageErrors.push(...currentPageErrors.slice(checkedPageCursor, pErrStart));
    }
    const scenarioAllowed = [
      ...allowedConsoleErrorPatterns,
      ...(Array.isArray(entry.allowedConsoleErrorPatterns) ? entry.allowedConsoleErrorPatterns : []),
      ...(Array.isArray(mod.allowedConsoleErrorPatterns) ? mod.allowedConsoleErrorPatterns : []),
    ];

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
      const unexpectedConsoleErrors = filterUnexpectedConsoleErrors(newConsoleErrors, scenarioAllowed);
      if (newPageErrors.length > 0) {
        throw new Error(`Uncaught pageerror during scenario: ${newPageErrors.map((e) => e.text).join('; ')}`);
      }
      if (unexpectedConsoleErrors.length > 0) {
        const cspCount = unexpectedConsoleErrors.filter((e) => isCspConsoleError(e.text)).length;
        const prefix = cspCount > 0
          ? `Content Security Policy violation during scenario (${cspCount} CSP / ${unexpectedConsoleErrors.length} console errors)`
          : `Unexpected console.error during scenario (${unexpectedConsoleErrors.length})`;
        throw new Error(`${prefix}: ${unexpectedConsoleErrors.slice(0, 3).map((e) => e.text).join('; ')}`);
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
      const connectionLost = isBrowserConnectionLost(err, browser, page);
      const failShot = path.join(screenshotsDir, `${scenarioName}-FAIL.png`);
      if (!connectionLost) {
        await page.bringToFront().catch((bringErr) => {
          console.warn(`[run-scenarios] bringToFront failed for ${scenarioName}: ${bringErr instanceof Error ? bringErr.message : String(bringErr)}`);
        });
        await page.screenshot({ path: failShot, fullPage: false, timeout: 8000 }).catch((shotErr) => {
          console.warn(`[run-scenarios] Failure screenshot failed for ${scenarioName}: ${shotErr instanceof Error ? shotErr.message : String(shotErr)}`);
        });
      }
      report.status = 'failed';
      report.scenarios.push({
        name: scenarioName,
        file,
        status: 'failed',
        durationMs,
        error: err instanceof Error ? err.message : String(err),
        screenshot: !connectionLost && fs.existsSync(failShot) ? failShot : null,
        consoleErrors: currentConsoleErrors.slice(cErrStart),
      });
      if (connectionLost) {
        checkedConsoleCursor = currentConsoleErrors.length;
        checkedPageCursor = currentPageErrors.length;
        break;
      }
      // Dismiss any leftover modal/drawer so one scenario failure doesn't block subsequent scenarios
      await page.keyboard.press('Escape').catch(() => {});
    }
    checkedConsoleCursor = currentConsoleErrors.length;
    checkedPageCursor = currentPageErrors.length;
  }

  if (currentConsoleErrors.length > checkedConsoleCursor) {
    preOrInterConsoleErrors.push(...currentConsoleErrors.slice(checkedConsoleCursor));
  }
  if (currentPageErrors.length > checkedPageCursor) {
    preOrInterPageErrors.push(...currentPageErrors.slice(checkedPageCursor));
  }
  if (reportConsoleErrors !== currentConsoleErrors) {
    for (const entry of reportConsoleErrors || []) {
      if (!currentConsoleErrors.includes(entry)) {
        preOrInterConsoleErrors.push(entry);
      }
    }
  }
  if (reportPageErrors !== currentPageErrors) {
    for (const entry of reportPageErrors || []) {
      if (!currentPageErrors.includes(entry)) {
        preOrInterPageErrors.push(entry);
      }
    }
  }

  const outOfScenarioUnexpectedConsole = filterUnexpectedConsoleErrors(
    preOrInterConsoleErrors,
    allowedConsoleErrorPatterns,
  );
  if (outOfScenarioUnexpectedConsole.length > 0 || preOrInterPageErrors.length > 0) {
    report.status = 'failed';
    const cspCount = outOfScenarioUnexpectedConsole.filter((e) => isCspConsoleError(e.text)).length;
    const parts = [];
    if (preOrInterPageErrors.length > 0) {
      parts.push(
        `Uncaught pageerror outside scenario (${preOrInterPageErrors.length}): ${preOrInterPageErrors.slice(0, 3).map((e) => e.text).join('; ')}`,
      );
    }
    if (outOfScenarioUnexpectedConsole.length > 0) {
      const prefix = cspCount > 0
        ? `Content Security Policy violation during startup/run (${cspCount} CSP / ${outOfScenarioUnexpectedConsole.length} console errors)`
        : `Unexpected console.error during startup/run (${outOfScenarioUnexpectedConsole.length})`;
      parts.push(`${prefix}: ${outOfScenarioUnexpectedConsole.slice(0, 3).map((e) => e.text).join('; ')}`);
    }
    report.scenarios.push({
      name: 'console-errors-gate',
      file: 'runtime',
      status: 'failed',
      durationMs: 0,
      error: parts.join(' | '),
      screenshot: null,
      consoleErrors: outOfScenarioUnexpectedConsole,
    });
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
  writeFileAtomic(reportPath, JSON.stringify(report, null, 2), 'utf8');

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

  writeFileAtomic(path.join(args.outDir, 'summary.md'), lines.join('\n') + '\n', 'utf8');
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
