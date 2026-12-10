export const TERMINAL_FONT_STACK =
  "BinanceNova, 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Microsoft YaHei UI', Arial, sans-serif";

export function canvasFont(sizePx: number, weight?: 'bold' | number): string {
  return `${weight ? `${weight} ` : ''}${sizePx}px ${TERMINAL_FONT_STACK}`;
}
