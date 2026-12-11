import { describe, expect, it } from 'vitest';
import { parseCliArgs } from './cli-args.mjs';

describe('scripts/lib/cli-args.mjs', () => {
  it('parses --key value pairs, --key=value, boolean flags, and positional arguments', () => {
    const parsed = parseCliArgs(
      ['--port', '9334', '--dry-run', '--tag=v0.5.29', 'click-text', '合约'],
      { flags: ['dry-run', 'require-sandbox'] },
    );
    expect(parsed.values).toEqual({
      port: '9334',
      'dry-run': true,
      tag: 'v0.5.29',
    });
    expect(parsed.positional).toEqual(['click-text', '合约']);
  });

  it('consumes the following token as a value even when it looks like another flag', () => {
    const parsed = parseCliArgs(['--out', '--port', '--viewport', 'mobile']);
    expect(parsed.values).toEqual({
      out: '--port',
      viewport: 'mobile',
    });
    expect(parsed.values.port).toBeUndefined();
  });

  it('treats tokens after -- as positional arguments', () => {
    const parsed = parseCliArgs(['--port', '9333', '--', '--not-a-flag', 'arg2']);
    expect(parsed.values).toEqual({ port: '9333' });
    expect(parsed.positional).toEqual(['--not-a-flag', 'arg2']);
  });
});
