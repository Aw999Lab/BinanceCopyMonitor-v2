/** Formats masked backend secret status into Chinese UI copy without leaking `<empty>`. */
export function formatSecretStatusLabel(masked?: string | null): string {
  const trimmed = masked?.trim();
  if (!trimmed || trimmed === '<empty>') {
    return '未配置';
  }
  if (trimmed === '<decrypt_failed>') {
    return '密钥解密失败，请重新保存';
  }
  return trimmed;
}
