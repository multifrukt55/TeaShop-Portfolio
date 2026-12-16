// Вписывание единого полотна SVG и интерактивных точек без искажения пропорций.
export function fitMap(width: number, height: number) {
  const scale = Math.max(0, Math.min(width / 400, height / 500))
  return { width: 400 * scale, height: 500 * scale }
}
