// Writes QR matrices for many texts to a JSON file, for decoding by
// decode_qr.swift. Usage: node qr_roundtrip.cjs out.json
const fs = require('fs');
const QR = require('../src/assets/qr.js');

const ECC = [-1,10,16,26,18,24,16,18,22,22,26,30,22,22,24,24,28,28,26,26,26,26,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28,28];
const BLK = [-1,1,1,1,2,2,4,4,4,5,5,5,8,9,9,10,10,11,13,14,16,17,17,18,20,21,23,25,26,28,29,31,33,35,37,38,40,43,45,47,49];
function raw(v){let r=(16*v+128)*v+64;if(v>=2){const n=Math.floor(v/7)+2;r-=(25*n-10)*n-55;if(v>=7)r-=36;}return r;}
const capBytes = v => Math.floor((Math.floor(raw(v)/8 - ECC[v]*BLK[v])*8 - 4 - (v<=9?8:16))/8);

let seed = 7;
const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 -./:';
const randomText = n => Array.from({length: n}, () => chars[Math.floor(rnd() * chars.length)]).join('');

const texts = [
  'BCD\n002\n1\nSCT\n\nAtlas Design Studio\nDE89370400440532013000\nEUR1250.00\n\n\nINV-0004',
  'BCD\n002\n1\nSCT\nCOBADEFFXXX\nMüller & Söhne Gärtnerei GmbH\nDE89370400440532013000\nEUR99.90\n\n\nRechnung 2026/041 – Dank für Ihren Auftrag',
  '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D',
  'upi://pay?pa=atlas@okaxis&pn=Atlas%20Design&am=1500.00&cu=INR&tn=INV-0004',
  'https://paypal.me/atlas/25',
  'a',
  'Ünïcödé ✓ 日本語 – emoji 🎉',
];
for (let v = 1; v <= 40; v++) {
  const max = capBytes(v);
  texts.push(randomText(max));                 // fills version v exactly
  if (v < 40) texts.push(randomText(max + 1)); // spills into v + 1
}
const out = texts.map(text => {
  const qr = QR.encode(text);
  return { text, version: qr.version, mask: qr.mask, rows: qr.modules.map(r => r.map(b => b ? 1 : 0).join('')) };
});
// Sanity: expected versions for the capacity texts.
let bad = 0;
out.slice(7).forEach((o, i) => {
  const v = i % 2 === 0 ? i / 2 + 1 : (i + 1) / 2 + 1;
  if (o.version !== v) { bad++; console.error('version mismatch', i, o.version, v); }
});
fs.writeFileSync(process.argv[2], JSON.stringify(out));
console.log('codes', out.length, 'version mismatches', bad, 'masks used', [...new Set(out.map(o => o.mask))].sort().join(','));
