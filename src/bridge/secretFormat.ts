/** Formats masked backend secret status into Chinese UI copy without leaking `<empty>`. */
export function formatSecretStatusLabel(masked?: string | null): string {
  const trimmed = masked?.trim();
  if (!trimmed || trimmed === '<empty>') {
    return '未配置';
  }
  return trimmed;
}
