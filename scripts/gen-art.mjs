import sharp from 'sharp';
import { TILE, square, art } from './brand-mark.mjs';
const LIGHT_BG = '#f4f6f8', DARK_BG = '#0a0c0f';
const png = (svg, file, opaque) => { let s = sharp(Buffer.from(svg)); if (opaque) s = s.flatten({ background: TILE }).removeAlpha(); return s.png().toFile(file); };
const splash = (bg) => `<svg xmlns="http://www.w3.org/2000/svg" width="2732" height="2732" viewBox="0 0 2732 2732">
  <rect width="2732" height="2732" fill="${bg}"/>
  <g transform="translate(898 898)"><rect width="936" height="936" rx="250" fill="${TILE}"/><g transform="translate(112 112) scale(2.78)">${art()}</g></g></svg>`;

await png(square(1024), 'assets/icon-only.png');
await png(square(1024, { size: 0.86 }), 'assets/icon-mark.png');           /* tiny sizes: a bigger shirt */
await png(square(1024, { size: 0.56, bg: null }), 'assets/icon-foreground.png'); /* inside Android's safe circle */
await sharp({ create: { width: 1024, height: 1024, channels: 4, background: TILE } }).png().toFile('assets/icon-background.png');
await png(splash(LIGHT_BG), 'assets/splash.png');
await png(splash(DARK_BG), 'assets/splash-dark.png');
/* Social profile pictures. Sites crop these to a circle. */
for (const n of [1024, 400]) for (const v of ['', 'terminal-']) await png(square(n, { size: 0.62 }), `assets/social/gwe-profile-${v}${n}.png`);
/* The iPhone project's own copies. The App Store refuses a transparent icon. */
const X = 'ios/App/App/Assets.xcassets/';
await png(square(1024), X + 'AppIcon.appiconset/AppIcon-512@2x.png', true);
for (const s of [1, 2, 3]) {
  await png(splash(LIGHT_BG), `${X}Splash.imageset/Default@${s}x~universal~anyany.png`);
  await png(splash(DARK_BG), `${X}Splash.imageset/Default@${s}x~universal~anyany-dark.png`);
}
for (const s of ['', '-1', '-2']) await png(splash(LIGHT_BG), `${X}Splash.imageset/splash-2732x2732${s}.png`);
console.log('✓ source artwork written to assets/ and the iOS project');
