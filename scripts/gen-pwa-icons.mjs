import sharp from 'sharp';
const src='assets/icon-only.png';           // 1024 brand tile with GWE lettering
const mark='assets/icon-mark.png';          // chart-only mark for tiny sizes
const out=[[192,'icons/icon-192.png',src],[512,'icons/icon-512.png',src],
  [180,'icons/apple-touch-icon.png',src],[32,'icons/favicon-32.png',mark]];
for(const [size,file,from] of out){
  await sharp(from).resize(size,size).png().toFile(file);
}
/* Maskable versions. Android crops a maskable icon to whatever shape the
   launcher uses and only promises the centre circle survives. They are
   built from the Android adaptive-icon layers (assets/icon-background.png
   and icon-foreground.png), whose foreground already sits inside that safe
   zone, so the crop only ever removes background. The manifest lists these
   as "maskable" and the full-bleed tiles as "any": one file marked
   "any maskable" is cropped as maskable on every launcher. */
for (const size of [192, 512]) {
  const fg = await sharp('assets/icon-foreground.png').resize(size, size).png().toBuffer();
  await sharp('assets/icon-background.png').resize(size, size)
    .composite([{ input: fg }]).png().toFile('icons/icon-maskable-' + size + '.png');
}
console.log('✓ PWA icons generated (favicon keeps the plain mark; maskable from the adaptive layers)');
