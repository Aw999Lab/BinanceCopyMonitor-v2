/**
 * Parse CLI arguments supporting `--key value`, `--key=value`, boolean `--flag`, and `--` positional separator.
 * @param {string[]} argv
 * @param {{ flags?: string[] }} [options]
 * @returns {{ values: Record<string, string | boolean>, positional: string[] }}
 */
export function parseCliArgs(argv, options = {}) {
  const booleanFlags = new Set(options.flags || []);
  const values = {};
  const positional = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg || !arg.startsWith('--') || arg === '--') {
      if (arg === '--') {
        positional.push(...argv.slice(i + 1));
        break;
      }
      if (arg !== undefined) positional.push(arg);
      continue;
    }

    const eqIdx = arg.indexOf('=');
    if (eqIdx !== -1) {
      const key = arg.slice(2, eqIdx);
      const val = arg.slice(eqIdx + 1);
      values[key] = booleanFlags.has(key) ? val !== 'false' && val !== '0' : val;
      continue;
    }

    const key = arg.slice(2);
    if (booleanFlags.has(key)) {
      values[key] = true;
      continue;
    }

    if (i + 1 < argv.length) {
      values[key] = argv[i + 1];
      i += 1;
    }
  }

  return { values, positional };
}
