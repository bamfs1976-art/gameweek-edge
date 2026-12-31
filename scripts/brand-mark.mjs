/* The Gameweek Edge mark: a plain shirt, as on Home, carrying the rising line.
   Every raster icon is drawn from here. Pages carry the same paths inline, and
   dev/test-brand-mark.mjs fails if any copy drifts from this one. */
export const TILE = '#0b5a33';
export const SHIRT = 'M90 30 40 54Q34 57 31 63L13 104Q9 113 18 117L44 129Q50 132 54 126L62 114V216Q62 228 74 228H182Q194 228 194 216V114L202 126Q206 132 212 129L238 117Q247 113 243 104L225 63Q222 57 216 54L166 30Q160 27 156 33C146 51 110 51 100 33Q96 27 90 30Z';
export const LINE = 'M88 178 114 146 140 170 170 116';
/* The shirt and line on a 256 grid. `line` is whatever the shirt sits on. */
export const art = (line = TILE, shirt = '#fff') =>
  `<path d="${SHIRT}" fill="${shirt}"/><path d="${LINE}" fill="none" stroke="${line}" stroke-width="22" stroke-linecap="round" stroke-linejoin="round"/>`;
/* Inside the pages' 38-unit tile. */
export const inTile = (line = TILE) => `<g transform="translate(4.5 4.5) scale(.1133)">${art(line)}</g>`;
/* A square icon. `size` is the shirt's share of the square; rx rounds it. */
export const square = (px, { size = 0.76, rx = 0, bg = TILE } = {}) => {
  const s = px * size / 256, o = px * (1 - size) / 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}">` +
    (bg ? `<rect width="${px}" height="${px}" rx="${px * rx}" fill="${bg}"/>` : '') +
    `<g transform="translate(${o} ${o}) scale(${s})">${art()}</g></svg>`;
};
