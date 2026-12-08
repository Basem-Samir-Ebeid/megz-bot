// كابتشا التحقق: صورة Canvas (نص مشوّه + ضوضاء) + تجهيزات كابتشا صوتية.
// الصوت: مفيش محرّك TTS مجاني محلي في الاعتماديات الحالية، فالصوت بيتبني من
// مقاطع WAV جاهزة لكل حرف/رقم لو الإدارة حطّتها في assets/verify-audio/
// (ملف لكل رمز: 0.wav .. 9.wav و A.wav .. Z.wav بنفس الصيغة PCM16).
// من غير المقاطع دي الدالة بترجع null والمستدعي بيقع على الكابتشا الصورية.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// أبجدية من غير رموز بتتلخبط بصريًا (0/O و 1/I/L)
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateCode(len = 5) {
  const n = Math.min(8, Math.max(4, Number(len) || 5));
  let out = '';
  for (let i = 0; i < n; i++) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return out;
}

// تطبيع إجابة المستخدم: أرقام عربية → لاتينية، مسافات/شرطات تتشال، حروف كبيرة
function normalizeAnswer(s) {
  return String(s || '')
    .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/[\s-]+/g, '')
    .toUpperCase();
}

let fontsReady = false;
function fonts(canvasMod) {
  if (fontsReady) return;
  fontsReady = true;
  try {
    const dir = path.dirname(require.resolve('@fontsource/cairo/package.json')) + '/files';
    for (const w of [400, 700]) for (const sub of ['arabic', 'latin']) {
      for (const ext of ['woff2', 'woff']) {
        try { if (canvasMod.GlobalFonts.registerFromPath(`${dir}/cairo-${sub}-${w}-normal.${ext}`, 'MegzCairo')) break; } catch { /* next */ }
      }
    }
  } catch { /* خط افتراضي */ }
}
const FONT = 'MegzCairo, Cairo, sans-serif';
const rnd = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// صورة كابتشا: خلفية متدرجة، حروف مائلة ومهتزة، خطوط ونقط ضوضاء، وتشويه موجي (شرائح)
function captchaImage(code) {
  const cv = require('@napi-rs/canvas'); // lazy: نفس اعتماد rankCard/welcome
  fonts(cv);
  const W = 340, H = 130;
  const c = cv.createCanvas(W, H), ctx = c.getContext('2d');
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, '#171233'); g.addColorStop(1, '#2a1470');
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

  // خطوط ضوضاء خلفية
  for (let i = 0; i < 6; i++) {
    ctx.strokeStyle = `rgba(${140 + Math.random() * 100 | 0},${120 + Math.random() * 80 | 0},255,.35)`;
    ctx.lineWidth = rnd(1, 2.5);
    ctx.beginPath();
    ctx.moveTo(rnd(0, W), rnd(0, H));
    ctx.bezierCurveTo(rnd(0, W), rnd(0, H), rnd(0, W), rnd(0, H), rnd(0, W), rnd(0, H));
    ctx.stroke();
  }
  // الحروف
  const colors = ['#ffffff', '#ffd166', '#8be9fd', '#f8a5ff', '#a7f3d0', '#fca5a5'];
  const step = W / (code.length + 1);
  [...code].forEach((ch, idx) => {
    ctx.save();
    ctx.translate(step * (idx + 1), H / 2 + rnd(-10, 10));
    ctx.rotate(rnd(-0.45, 0.45));
    ctx.font = `700 ${Math.round(rnd(46, 58))}px ${FONT}`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = pick(colors);
    ctx.fillText(ch, 0, 0);
    ctx.restore();
  });
  // نقط ضوضاء فوق الحروف
  for (let i = 0; i < 140; i++) {
    ctx.fillStyle = `rgba(255,255,255,${rnd(0.08, 0.4)})`;
    ctx.beginPath(); ctx.arc(rnd(0, W), rnd(0, H), rnd(0.6, 2.2), 0, Math.PI * 2); ctx.fill();
  }
  // تشويه موجي: إعادة رسم بشرائح رأسية مزاحة جيبيًا
  const out = cv.createCanvas(W, H), octx = out.getContext('2d');
  const slice = 6, amp = 4, period = rnd(50, 90), phase = rnd(0, Math.PI * 2);
  for (let x = 0; x < W; x += slice) {
    const dy = Math.sin((x / period) * Math.PI * 2 + phase) * amp;
    octx.drawImage(c, x, 0, slice, H, x, dy, slice, H);
  }
  return out.toBuffer('image/png');
}

// ---------- الصوت: تجميع مقاطع WAV (PCM16) جاهزة ----------
function parseWav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let fmt = null, data = null, off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4), size = buf.readUInt32LE(off + 4);
    const body = off + 8;
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(body), channels: buf.readUInt16LE(body + 2), sampleRate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };
    if (id === 'data') data = buf.subarray(body, body + size);
    off = body + size + (size % 2);
  }
  if (!fmt || !data || fmt.format !== 1 || fmt.bits !== 16) return null;
  return { ...fmt, data };
}

function wavBuffer({ channels, sampleRate }, pcm) {
  const head = Buffer.alloc(44);
  head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(36 + pcm.length, 4); head.write('WAVE', 8, 'ascii');
  head.write('fmt ', 12, 'ascii'); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20);
  head.writeUInt16LE(channels, 22); head.writeUInt32LE(sampleRate, 24);
  head.writeUInt32LE(sampleRate * channels * 2, 28); head.writeUInt16LE(channels * 2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii'); head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

// يلحم مقاطع PCM16 بنفس الصيغة وبينها صمت — بيرجع Buffer WAV أو null لو الصيغ مختلفة
function concatWavs(buffers, gapMs = 220) {
  const parts = (buffers || []).map(parseWav);
  if (!parts.length || parts.some((p) => !p)) return null;
  const f = parts[0];
  if (parts.some((p) => p.channels !== f.channels || p.sampleRate !== f.sampleRate)) return null;
  const gap = Buffer.alloc(Math.floor(f.sampleRate * (gapMs / 1000)) * f.channels * 2);
  const chunks = [];
  parts.forEach((p, i) => { if (i) chunks.push(gap); chunks.push(p.data); });
  return wavBuffer(f, Buffer.concat(chunks));
}

const audioSamplesDir = () => path.join(__dirname, '..', 'assets', 'verify-audio');

// كابتشا صوتية من مقاطع جاهزة لكل رمز. null = المقاطع مش متوفرة (الوضع الحالي افتراضيًا).
function buildAudioCaptcha(code, dir = audioSamplesDir()) {
  try {
    const files = [...String(code)].map((ch) => {
      const p = path.join(dir, `${ch}.wav`);
      return fs.existsSync(p) ? fs.readFileSync(p) : null;
    });
    if (files.some((f) => !f)) return null;
    return concatWavs(files);
  } catch { return null; }
}

const audioCaptchaAvailable = (dir = audioSamplesDir()) => {
  try { return [...ALPHABET].every((ch) => fs.existsSync(path.join(dir, `${ch}.wav`))); } catch { return false; }
};

module.exports = { ALPHABET, generateCode, normalizeAnswer, captchaImage, parseWav, concatWavs, buildAudioCaptcha, audioSamplesDir, audioCaptchaAvailable };
