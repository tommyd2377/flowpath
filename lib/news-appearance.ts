export const NEWS_ACCENTS = { blue: '#477aff', violet: '#965bfa', rose: '#eb518c', amber: '#db811b', green: '#29a766', teal: '#12a6b0', indigo: '#6166e9', plum: '#c054ca', coral: '#f65d57', orange: '#ed772e', lime: '#88b52b', cyan: '#189fdb' };
export function validAccent(value: string | null): value is string { return Boolean(value && /^#[0-9a-f]{6}$/i.test(value)); }
export function readableAccent(hex: string, dark: boolean) {
  const values = [1, 3, 5].map(index => parseInt(hex.slice(index, index + 2), 16));
  const luminance = () => values.map(value => value / 255).map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
    .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
  for (let step = 0; step < 30 && (dark ? luminance() < 0.49 : luminance() > 0.13); step++) {
    values.forEach((value, index) => { values[index] = Math.round(value + ((dark ? 255 : 0) - value) * 0.12); });
  }
  return '#' + values.map(value => value.toString(16).padStart(2, '0')).join('');
}
