// Regenerates the app icons in public/ from brand/vlrl-logo.png. Run from the repo root: node brand/make-icons.cjs
const path = require("path");
const fs = require("fs");
const sharp = require(path.resolve("node_modules/sharp"));
const SRC = path.resolve("brand/vlrl-logo.png");
const OUT = path.resolve("public");
const BG = "#111111";

// size: canvas px; fill: wordmark width as a share of the canvas; rounded: corner radius share (0 = full bleed square).
async function tile(size, fill, rounded, transparentOutside = true) {
	const logoW = Math.round(size * fill);
	const logo = await sharp(SRC).resize({ width: logoW }).png().toBuffer();
	const { height: logoH } = await sharp(logo).metadata();
	const r = Math.round(size * rounded);
	const bgSvg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="${size}" height="${size}" rx="${r}" ry="${r}" fill="${BG}"/></svg>`);
	let img = sharp({ create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
		.composite([{ input: bgSvg }, { input: logo, left: Math.round((size - logoW) / 2), top: Math.round((size - logoH) / 2) }]);
	if (!transparentOutside) img = sharp(await img.png().toBuffer()).flatten({ background: BG });
	return img.png().toBuffer();
}

(async () => {
	for (const s of [48, 96, 192, 512]) fs.writeFileSync(path.join(OUT, `icon-${s}.png`), await tile(s, 0.84, 0.22));
	// Maskable: the OS crops to its own shape; the wordmark stays inside the central 80% safe circle.
	fs.writeFileSync(path.join(OUT, "icon-maskable-512.png"), await tile(512, 0.68, 0, false));
	// iOS rounds corners itself and rejects transparency.
	fs.writeFileSync(path.join(OUT, "apple-touch-icon.png"), await tile(180, 0.8, 0, false));
	// favicon.ico with PNG-encoded 16, 32 and 48 px entries.
	const sizes = [16, 32, 48];
	const pngs = await Promise.all(sizes.map((s) => tile(s, 0.94, 0.18)));
	const header = Buffer.alloc(6); header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(sizes.length, 4);
	let offset = 6 + 16 * sizes.length;
	const dir = sizes.map((s, i) => { const e = Buffer.alloc(16); e.writeUInt8(s, 0); e.writeUInt8(s, 1); e.writeUInt8(0, 2); e.writeUInt8(0, 3); e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6); e.writeUInt32LE(pngs[i].length, 8); e.writeUInt32LE(offset, 12); offset += pngs[i].length; return e; });
	fs.writeFileSync(path.join(OUT, "favicon.ico"), Buffer.concat([header, ...dir, ...pngs]));
	console.log("done");
})();
