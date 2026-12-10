import { describe, expect, it } from 'vitest';
import { formatSecretStatusLabel } from './secretFormat';

describe('formatSecretStatusLabel', () => {
  it('renders empty and decrypt failure states explicitly', () => {
    expect(formatSecretStatusLabel(undefined)).toBe('未配置');
    expect(formatSecretStatusLabel(null)).toBe('未配置');
    expect(formatSecretStatusLabel('<empty>')).toBe('未配置');
    expect(formatSecretStatusLabel('<decrypt_failed>')).toBe('密钥解密失败，请重新保存');
    expect(formatSecretStatusLabel('pp_l****cdef')).toBe('pp_l****cdef');
  });
});
