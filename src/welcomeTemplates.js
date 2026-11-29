// قوالب كروت الترحيب: كود رسم واحد (Canvas 2D عادي) بيشتغل في البوت (@napi-rs/canvas) وفي معاينة الداشبورد (المتصفح)،
// فالمعاينة هي نفس رسمة البوت بالظبط. القوالب بتتولّد من رقمها (0..N-1) بشكل ثابت: نفس الرقم = نفس الشكل دايمًا.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WelcomeTemplates = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const W = 1024, H = 420;
  const CLASSIC = 1200, COUNT = 1500; // 0..1199 كلاسيك، 1200..1499 زجاجي (طبقات)
  // [اسم, خلفية 1, خلفية 2, لون مميز, لون النص]
  const PAL = [
    ['ليل بنفسجي', '#12082e', '#2a1470', '#9b7bff', '#ffffff'], ['محيط', '#031d3a', '#0b4a7a', '#2ec5ff', '#ffffff'],
    ['زمرد', '#04231c', '#0b5a45', '#2bd9a0', '#ffffff'], ['غروب', '#2b0a1f', '#7a1f3d', '#ff8a5c', '#fff6ee'],
    ['ذهب أسود', '#0c0c0c', '#262015', '#e8b84a', '#fff8e6'], ['وردي', '#2a0c24', '#6e1f5e', '#ff6fb5', '#fff0f8'],
    ['ثلج', '#e8f1fb', '#bcd6f2', '#2b6cb0', '#10253f'], ['نعناع', '#e5f7ef', '#b5e8d0', '#12906a', '#0b2e22'],
    ['رمل', '#f7efe1', '#e8d3ae', '#b4651b', '#33210f'], ['لافندر', '#efe9fb', '#cfc0f2', '#6a43d6', '#241a45'],
    ['فحم', '#111418', '#2a313a', '#7fd1ff', '#f2f6fa'], ['نيون', '#07070f', '#1a0f3a', '#00ffd5', '#ffffff'],
    ['كرزي', '#220509', '#6b0f1f', '#ff4d5e', '#fff2f2'], ['غابة', '#0a1a0c', '#1f4a24', '#8be04e', '#f3ffe9'],
    ['سماء', '#0a2a5e', '#2f7be0', '#ffd45a', '#ffffff'], ['كحلي وبرتقالي', '#0b1530', '#1b2f66', '#ff9f1c', '#ffffff'],
    ['بنفسجي وردي', '#1c0b3d', '#5b21b6', '#f472b6', '#ffffff'], ['فيروزي', '#012a2d', '#07686f', '#5eead4', '#ecfeff'],
    ['شوكولاتة', '#1f120b', '#4a2a17', '#f0b27a', '#fff4e8'], ['رمادي ناعم', '#eceff3', '#cfd6df', '#475569', '#111827'],
    ['أحمر وأسود', '#0a0a0a', '#3a0a0a', '#ff3b3b', '#ffffff'], ['أزرق ملكي', '#0a0f3d', '#1e2f9c', '#7aa2ff', '#ffffff'],
    ['أخضر ليموني', '#0d1f07', '#2f5d0f', '#c6f432', '#f7ffe0'], ['وردة', '#fdeef2', '#f8c6d4', '#c2185b', '#3a0f1d'],
    ['برتقالي ناري', '#2a0e02', '#8a2e07', '#ffb347', '#fff3e0'], ['ياقوت', '#1a0524', '#52126e', '#e879f9', '#fdf4ff'],
    ['جليد أزرق', '#e6f4fb', '#a9d8f0', '#0b7fb5', '#0c2a3a'], ['زيتوني', '#1a1c08', '#4a5012', '#d9e14a', '#fbfce8'],
    ['منتصف الليل', '#02030a', '#0d1230', '#6b8cff', '#eaf0ff'], ['مرجان', '#2b0f12', '#8f2d3b', '#ff9aa2', '#fff1f2'],
    ['أخضر ملكي', '#032016', '#0d5a38', '#d4af37', '#fffbe9'], ['بحر عميق', '#00131f', '#033e5c', '#35e0c7', '#e8fffb'],
    ['توتي', '#1b0a1f', '#4d1a5e', '#ff7ac8', '#fff0fa'], ['صحراء', '#2d1b08', '#a8691f', '#ffe08a', '#fffaf0'],
    ['سماوي فاتح', '#eaf8ff', '#bfe6fb', '#0891b2', '#073042'], ['كريمي', '#fbf6ee', '#eadcc4', '#9a6b2f', '#2f2210'],
    ['أرجواني داكن', '#14041c', '#3b0f57', '#c084fc', '#faf5ff'], ['بترولي', '#061c24', '#0f4c5c', '#fb8b24', '#fff7ed'],
    ['أسود وأبيض', '#000000', '#1c1c1c', '#ffffff', '#ffffff'], ['ياسمين', '#fffdf5', '#f3ecd2', '#7a8b2e', '#262b0e'],
  ];
  // [اسم, تدرج 1, تدرج 2, لون مميز, نوع اللوح: dark/light]
  const GP = [
    ['بنفسجي برتقالي', '#6a1b9a', '#c4601a', '#ffb74d', 'dark'], ['أزرق فيروزي', '#1a237e', '#00a8a8', '#7ef2e0', 'dark'], ['وردي أحمر', '#880e4f', '#e5533d', '#ffd1a8', 'dark'],
    ['أخضر ليموني', '#0b5d3b', '#9acd32', '#f4ff81', 'dark'], ['كحلي ذهبي', '#0d1b4f', '#e0a526', '#ffe082', 'dark'], ['أحمر داكن', '#4a0d12', '#d6342c', '#ffab91', 'dark'],
    ['بنفسجي أزرق', '#311b92', '#2979ff', '#b3c7ff', 'dark'], ['تيل برتقالي', '#006064', '#ff8f3a', '#ffe0b2', 'dark'], ['عنابي وردي', '#4a148c', '#ec407a', '#ffc1e3', 'dark'],
    ['ليلي سماوي', '#0a1128', '#1976d2', '#82b1ff', 'dark'], ['زيتوني ذهبي', '#33400f', '#c9a227', '#fff3b0', 'dark'], ['كرزي بنفسجي', '#5c0a3a', '#7b3fe4', '#e1bee7', 'dark'],
    ['خوخي', '#ff9a8b', '#ff6a88', '#ffffff', 'light'], ['سماوي فاتح', '#a1c4fd', '#c2e9fb', '#1565c0', 'light'], ['نعناعي', '#b8f1d0', '#7dd3c0', '#0b6b53', 'light'],
    ['ليموني فاتح', '#fff3a8', '#ffc371', '#8a4b00', 'light'], ['لافندر', '#d4c1ff', '#f3b7e8', '#5b2fb8', 'light'], ['رمادي أزرق', '#cfd9e6', '#a9bdd6', '#27425f', 'light'],
    ['غروب', '#ff512f', '#dd2476', '#ffe0b2', 'dark'], ['محيط', '#02aab0', '#00cdac', '#ffffff', 'dark'], ['نيون', '#7f00ff', '#e100ff', '#ffe6ff', 'dark'], ['جمر', '#200122', '#6f0000', '#ff8a65', 'dark'],
    ['ذهب وردي', '#b76e79', '#f4c4a3', '#fff1e6', 'dark'], ['غابة عميقة', '#0f2f23', '#2e8b57', '#b9f6ca', 'dark'],
  ];
  const TEX = ['ribbons', 'carbon', 'dots', 'waves', 'hex', 'glow'];
  const BG = ['diag', 'radial', 'split', 'stripes', 'dots', 'waves', 'bokeh', 'tri', 'mesh', 'stars', 'grid', 'aurora'];
  const LAYOUT = ['center', 'left', 'right', 'banner', 'bottom', 'panel'];
  const FRAME = ['ring', 'double', 'glow', 'rounded', 'dash'];
  const DECO = ['none', 'brackets', 'border', 'topbar', 'sparkle', 'wave'];
  const KINDS = { welcome: { title: 'WELCOME', sub: 'أنت العضو رقم {memberCount}' }, leave: { title: 'GOODBYE', sub: 'نتمنى نشوفك قريب في {serverName}' }, boost: { title: 'شكرًا على البوست!', sub: 'ساعدتنا نوصل مستوى أعلى في {serverName}' }, rank: { title: 'LEVEL UP', sub: 'ترقّيت لمستوى جديد في {serverName}' } };

  function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  const tierOf = (id) => { if (id >= CLASSIC) { const g = (id - CLASSIC) % 10; return g === 0 ? 'free' : g < 4 ? 'standard' : g < 7 ? 'premium' : 'exclusive'; } const m = id % 20; return m < 5 ? 'free' : m < 12 ? 'standard' : m < 17 ? 'premium' : 'exclusive'; };
  const PRICE = { free: 0, standard: 200, premium: 600, exclusive: 1500 };

  // مواصفات القالب رقم id
  function spec(id) {
    id = ((Number(id) || 0) % COUNT + COUNT) % COUNT;
    const tier = tierOf(id);
    const r = rng(id * 7919 + 13);
    if (id >= CLASSIC) {
      const k = id - CLASSIC, gp = (k * 7 + Math.floor(k / 24)) % GP.length;
      return { id, tier, price: PRICE[tier], glass: true, gp, palName: GP[gp][0], tone: GP[gp][4], tex: TEX[(k * 5 + Math.floor(k / 6)) % TEX.length], flip: k % 2 === 1, backs: (k >> 1) % 3, avstyle: (k >> 2) % 3, seed: Math.floor(r() * 1e9), light: GP[gp][4] === 'light', layout: 'glass', bg: 'glass', frame: '-', deco: '-' };
    }
    const p = (id * 5 + Math.floor(id / 40)) % PAL.length;
    const bg = BG[(id * 7 + Math.floor(id / 12)) % BG.length];
    const layout = LAYOUT[(id + Math.floor(id / 6)) % LAYOUT.length];
    const frame = tier === 'free' ? FRAME[id % 2 ? 0 : 3] : FRAME[(id * 3 + 1) % FRAME.length];
    const deco = tier === 'free' ? (id % 3 === 0 ? 'border' : 'none') : tier === 'standard' ? DECO[(id % 4)] : DECO[1 + (id % 5)];
    const light = isLight(PAL[p][1]);
    return { id, tier, price: PRICE[tier], pal: p, palName: PAL[p][0], bg, layout, frame, deco, seed: Math.floor(r() * 1e9), light };
  }
  function isLight(h) { const n = parseInt(h.slice(1), 16); return (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) > 150; }
  const rgba = (h, a) => { const n = parseInt(h.slice(1), 16); return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`; };
  const okHex = (c, d) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : d);

  const lum = (h) => { const n = parseInt(h.slice(1), 16); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(n >> 16) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255); };
  const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  function drawBg(ctx, s, c1, c2, ac) {
    const r = rng(s.seed);
    const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, c1); g.addColorStop(1, c2); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const t = s.bg;
    if (t === 'radial') { const rg = ctx.createRadialGradient(W * (0.2 + r() * 0.6), H * (0.2 + r() * 0.6), 20, W / 2, H / 2, W * 0.7); rg.addColorStop(0, rgba(ac, 0.45)); rg.addColorStop(1, rgba(ac, 0)); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H); }
    else if (t === 'split') { ctx.fillStyle = rgba(ac, 0.22); ctx.beginPath(); ctx.moveTo(W * 0.55, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.lineTo(W * 0.35, H); ctx.closePath(); ctx.fill(); ctx.fillStyle = rgba(ac, 0.12); ctx.beginPath(); ctx.moveTo(W * 0.75, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H * 0.6); ctx.closePath(); ctx.fill(); }
    else if (t === 'stripes') { ctx.save(); ctx.rotate(-0.35); ctx.fillStyle = rgba(ac, 0.12); for (let x = -W; x < W * 2; x += 70) ctx.fillRect(x, -H, 28, H * 3); ctx.restore(); }
    else if (t === 'dots') { ctx.fillStyle = rgba(ac, 0.22); for (let y = 18; y < H; y += 34) for (let x = ((y / 34) % 2) * 17 + 12; x < W; x += 34) { ctx.beginPath(); ctx.arc(x, y, 3.2, 0, 6.2832); ctx.fill(); } }
    else if (t === 'waves') { for (let k = 0; k < 4; k++) { ctx.fillStyle = rgba(ac, 0.08 + k * 0.05); ctx.beginPath(); ctx.moveTo(0, H); const y0 = H * (0.55 + k * 0.1), a = 18 + r() * 22, f = 0.006 + r() * 0.006, ph = r() * 6; for (let x = 0; x <= W; x += 8) ctx.lineTo(x, y0 + Math.sin(x * f + ph) * a); ctx.lineTo(W, H); ctx.closePath(); ctx.fill(); } }
    else if (t === 'bokeh') { for (let k = 0; k < 16; k++) { const x = r() * W, y = r() * H, rad = 20 + r() * 70; const rg = ctx.createRadialGradient(x, y, 0, x, y, rad); rg.addColorStop(0, rgba(ac, 0.28)); rg.addColorStop(1, rgba(ac, 0)); ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(x, y, rad, 0, 6.2832); ctx.fill(); } }
    else if (t === 'tri') { for (let k = 0; k < 9; k++) { const x = r() * W, y = r() * H, z = 60 + r() * 140, a = r() * 6.28; ctx.fillStyle = rgba(ac, 0.07 + r() * 0.1); ctx.beginPath(); ctx.moveTo(x + Math.cos(a) * z, y + Math.sin(a) * z); ctx.lineTo(x + Math.cos(a + 2.1) * z, y + Math.sin(a + 2.1) * z); ctx.lineTo(x + Math.cos(a + 4.2) * z, y + Math.sin(a + 4.2) * z); ctx.closePath(); ctx.fill(); } }
    else if (t === 'mesh') { for (let k = 0; k < 4; k++) { const x = r() * W, y = r() * H, rad = 220 + r() * 160; const rg = ctx.createRadialGradient(x, y, 0, x, y, rad); rg.addColorStop(0, rgba(k % 2 ? ac : c2, 0.5)); rg.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H); } }
    else if (t === 'stars') { for (let k = 0; k < 70; k++) { const x = r() * W, y = r() * H, z = 0.6 + r() * 1.8; ctx.fillStyle = rgba(s.light ? ac : '#ffffff', 0.25 + r() * 0.6); ctx.beginPath(); ctx.arc(x, y, z, 0, 6.2832); ctx.fill(); } }
    else if (t === 'grid') { ctx.strokeStyle = rgba(ac, 0.16); ctx.lineWidth = 1; for (let x = 0; x <= W; x += 42) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke(); } for (let y = 0; y <= H; y += 42) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); } }
    else if (t === 'aurora') { for (let k = 0; k < 3; k++) { const gr = ctx.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, rgba(ac, 0)); gr.addColorStop(0.5, rgba(ac, 0.28 - k * 0.05)); gr.addColorStop(1, rgba(ac, 0)); ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(0, H * 0.3); const ph = r() * 6; for (let x = 0; x <= W; x += 10) ctx.lineTo(x, H * (0.28 + k * 0.14) + Math.sin(x * 0.008 + ph) * 55); ctx.lineTo(W, H * (0.6 + k * 0.14)); ctx.lineTo(0, H * (0.6 + k * 0.14)); ctx.closePath(); ctx.fill(); } }
  }

  function framePath(ctx, shape, cx, cy, R, pad) { const q = R + pad; ctx.beginPath(); if (shape === 'square') ctx.roundRect(cx - q, cy - q, q * 2, q * 2, 22 + pad); else ctx.arc(cx, cy, q, 0, 6.2832); }

  function drawDeco(ctx, s, ac) {
    const d = s.deco;
    ctx.save();
    if (d === 'border') { ctx.strokeStyle = rgba(ac, 0.8); ctx.lineWidth = 3; ctx.strokeRect(14, 14, W - 28, H - 28); }
    else if (d === 'brackets') { ctx.strokeStyle = ac; ctx.lineWidth = 5; ctx.lineCap = 'round'; const m = 24, l = 56; for (const [x, y, dx, dy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) { ctx.beginPath(); ctx.moveTo(x + dx * l, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * l); ctx.stroke(); } }
    else if (d === 'topbar') { const g = ctx.createLinearGradient(0, 0, W, 0); g.addColorStop(0, rgba(ac, 0)); g.addColorStop(0.5, ac); g.addColorStop(1, rgba(ac, 0)); ctx.fillStyle = g; ctx.fillRect(0, 0, W, 8); ctx.fillRect(0, H - 8, W, 8); }
    else if (d === 'sparkle') { const r = rng(s.seed + 5); ctx.fillStyle = ac; for (let k = 0; k < 9; k++) { const x = r() * W, y = r() * H, z = 6 + r() * 12; ctx.globalAlpha = 0.35 + r() * 0.5; ctx.beginPath(); ctx.moveTo(x, y - z); ctx.quadraticCurveTo(x, y, x + z, y); ctx.quadraticCurveTo(x, y, x, y + z); ctx.quadraticCurveTo(x, y, x - z, y); ctx.quadraticCurveTo(x, y, x, y - z); ctx.fill(); } }
    else if (d === 'wave') { ctx.fillStyle = rgba(ac, 0.25); ctx.beginPath(); ctx.moveTo(0, H); for (let x = 0; x <= W; x += 8) ctx.lineTo(x, H - 26 + Math.sin(x * 0.02) * 10); ctx.lineTo(W, H); ctx.closePath(); ctx.fill(); ctx.fillStyle = rgba(ac, 0.5); ctx.beginPath(); ctx.moveTo(0, H); for (let x = 0; x <= W; x += 8) ctx.lineTo(x, H - 12 + Math.sin(x * 0.03 + 1) * 6); ctx.lineTo(W, H); ctx.closePath(); ctx.fill(); }
    ctx.restore();
  }

  function drawAvatar(ctx, s, img, cx, cy, R, ac, shape) {
    const sq = shape === 'square';
    if (s.frame === 'glow') { ctx.save(); ctx.shadowColor = ac; ctx.shadowBlur = 36; ctx.fillStyle = ac; framePath(ctx, shape, cx, cy, R, 4); ctx.fill(); ctx.restore(); }
    ctx.save(); framePath(ctx, shape, cx, cy, R, 0); ctx.clip();
    if (img) { try { ctx.drawImage(img, cx - R, cy - R, R * 2, R * 2); } catch (e) { ctx.fillStyle = ac; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); } } else { ctx.fillStyle = ac; ctx.fillRect(cx - R, cy - R, R * 2, R * 2); }
    ctx.restore();
    ctx.strokeStyle = ac;
    if (s.frame === 'ring' || s.frame === 'glow') { ctx.lineWidth = 6; framePath(ctx, shape, cx, cy, R, 0); ctx.stroke(); }
    else if (s.frame === 'double') { ctx.lineWidth = 4; framePath(ctx, shape, cx, cy, R, 0); ctx.stroke(); ctx.lineWidth = 2; framePath(ctx, shape, cx, cy, R, 12); ctx.stroke(); }
    else if (s.frame === 'rounded') { ctx.lineWidth = 6; framePath(ctx, 'square', cx, cy, R, 0); ctx.stroke(); }
    else if (s.frame === 'dash') { ctx.lineWidth = 4; ctx.setLineDash([14, 10]); framePath(ctx, shape, cx, cy, R, 10); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 4; framePath(ctx, shape, cx, cy, R, 0); ctx.stroke(); }
  }



  // تنضيف النص للصورة: بيشيل الماركداون والإيموجي والمنشنز (الخط مفيهوش إيموجي) ويضغط المسافات
  const cleanText = (s) => String(s == null ? '' : s)
    .replace(/<a?:\w+:\d+>/g, '').replace(/<[@#][!&]?\d+>/g, '')
    .replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\u200d\ufe0f\u20e3\u{1F3FB}-\u{1F3FF}]/gu, '')
    .replace(/(\*\*|__|~~|\|\||`)/g, '').replace(/[*_~]/g, (m, i, str) => (/\w/.test(str[i - 1] || '') && /\w/.test(str[i + 1] || '') && m === '_' ? m : ''))
    .replace(/^\s*(#{1,3}|>)\s+/gm, '').replace(/\s+/g, ' ').trim();
  // نص قصير ومحترم: لو النص المخصص طويل أوي بعد التنضيف بنرجع للنص الافتراضي
  const prep = (custom, fallback, limit) => { const c = cleanText(custom); return c && c.length <= limit ? c : cleanText(fallback); };
  // بيصغّر الخط لحد حد أدنى، ولو لسه أعرض من المساحة بيقصّ بـ …
  const fitLine = (ctx, text, size, weight, maxW, font, min) => {
    let z = size, s = String(text);
    for (;;) { ctx.font = `${weight} ${z}px ${font}`; if (ctx.measureText(s).width <= maxW || z <= min) break; z -= 2; }
    if (ctx.measureText(s).width > maxW) { while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1); s = s.trimEnd() + '…'; }
    return s;
  };
  const fillVars = (t, o) => { let s = String(t == null ? '' : t).split('{userName}').join(o.username || '').split('{serverName}').join(o.serverName || '').split('{memberCount}').join(o.memberCount == null ? '' : o.memberCount); if (o.vars) for (const k of Object.keys(o.vars)) s = s.split('{' + k + '}').join(String(o.vars[k])); return s; };
  const rr = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  function glassTex(ctx, s, x, y, w, h, base) {
    const r = rng(s.seed + x + y);
    ctx.save(); rr(ctx, x, y, w, h, 16); ctx.clip();
    ctx.fillStyle = base; ctx.fillRect(x, y, w, h);
    const dark = s.tone === 'dark';
    const hi = (a) => (dark ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`);
    if (s.tex === 'ribbons') { for (let k = 0; k < 4; k++) { ctx.strokeStyle = hi(0.05 + r() * 0.06); ctx.lineWidth = 16 + r() * 26; ctx.beginPath(); const yy = y + r() * h; ctx.moveTo(x - 20, yy); ctx.bezierCurveTo(x + w * 0.3, yy - 80 + r() * 160, x + w * 0.6, yy - 80 + r() * 160, x + w + 20, y + r() * h); ctx.stroke(); } }
    else if (s.tex === 'carbon') { ctx.strokeStyle = hi(0.05); ctx.lineWidth = 2; for (let k = -h; k < w; k += 10) { ctx.beginPath(); ctx.moveTo(x + k, y + h); ctx.lineTo(x + k + h, y); ctx.stroke(); } }
    else if (s.tex === 'dots') { ctx.fillStyle = hi(0.1); for (let yy = y + 10; yy < y + h; yy += 18) for (let xx = x + ((yy - y) / 18 % 2) * 9 + 8; xx < x + w; xx += 18) { ctx.beginPath(); ctx.arc(xx, yy, 1.6, 0, 6.2832); ctx.fill(); } }
    else if (s.tex === 'waves') { ctx.strokeStyle = hi(0.07); ctx.lineWidth = 2; for (let k = 0; k < 9; k++) { ctx.beginPath(); for (let xx = 0; xx <= w; xx += 8) { const yy = y + 14 + k * (h / 8) + Math.sin(xx * 0.02 + k) * 8; xx ? ctx.lineTo(x + xx, yy) : ctx.moveTo(x + xx, yy); } ctx.stroke(); } }
    else if (s.tex === 'hex') { ctx.strokeStyle = hi(0.06); ctx.lineWidth = 1.5; const z = 26; for (let row = 0; row * z * 1.5 < h + z; row++) for (let col = 0; col * z * 1.74 < w + z; col++) { const cx = x + col * z * 1.74 + (row % 2) * z * 0.87, cy = y + row * z * 1.5; ctx.beginPath(); for (let a = 0; a < 6; a++) { const an = Math.PI / 3 * a + Math.PI / 6; ctx.lineTo(cx + Math.cos(an) * z * 0.9, cy + Math.sin(an) * z * 0.9); } ctx.closePath(); ctx.stroke(); } }
    const g = ctx.createRadialGradient(x + w * (0.3 + r() * 0.4), y + h * 0.5, 10, x + w * 0.5, y + h * 0.5, Math.max(w, h) * 0.7); g.addColorStop(0, hi(0.07)); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
    ctx.restore();
    ctx.strokeStyle = hi(0.1); ctx.lineWidth = 1.5; rr(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, 16); ctx.stroke();
  }

  function drawGlass(ctx, s, o, ac, tc, font, hasBg) {
    const GPp = GP[s.gp], dark = s.tone === 'dark';
    // الخلفية: تدرج قوي أو صورة العضو
    if (hasBg) {
      const im = o.bgImage, k = Math.max(W / im.width, H / im.height);
      ctx.drawImage(im, (W - im.width * k) / 2, (H - im.height * k) / 2, im.width * k, im.height * k);
      ctx.fillStyle = 'rgba(0,0,0,.28)'; ctx.fillRect(0, 0, W, H);
    } else {
      const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, GPp[1]); g.addColorStop(1, GPp[2]); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      const sh = ctx.createRadialGradient(W * 0.2, H * 0.2, 10, W * 0.2, H * 0.2, W * 0.7); sh.addColorStop(0, 'rgba(255,255,255,.14)'); sh.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = sh; ctx.fillRect(0, 0, W, H);
    }
    const base = dark ? '#1b1c21' : '#f4f6fa', back = dark ? '#0b0b0e' : '#dfe4ee';
    const showAv = o.showAvatar !== false;
    const flip = s.flip, mx = (x, w) => (flip ? W - x - w : x);
    const AV = 220, ay = 100, avx = mx(60, AV);
    const tw = showAv ? W - 60 - 60 - AV - 20 : W - 120, tx0 = showAv ? mx(60 + AV + 20, tw) : 60;
    // لوحات خلفية أغمق مزاحة
    if (s.backs >= 1) glassTex(ctx, { ...s, tex: s.tex }, mx(130, 520), 44, 520, 90, back);
    if (s.backs === 2 || s.backs === 1) glassTex(ctx, s, mx(370, 520), 292, 520, 84, back);
    if (s.backs === 0) glassTex(ctx, s, mx(110, 600), 52, 600, 60, back);
    // وصلة صغيرة
    if (showAv) { ctx.fillStyle = back; ctx.fillRect(flip ? avx - 22 : avx + AV - 2, 160, 24, 70); }
    if (showAv) {
      glassTex(ctx, s, avx, ay, AV, AV, base);
      const pad = 26, ix = avx + pad, iy = ay + pad, is = AV - pad * 2;
      ctx.save();
      ctx.beginPath(); if (o.avatarShape === 'circle') ctx.arc(ix + is / 2, iy + is / 2, is / 2, 0, 6.2832); else ctx.roundRect(ix, iy, is, is, 6);
      ctx.clip();
      if (o.avatar) { try { ctx.drawImage(o.avatar, ix, iy, is, is); } catch (e) { ctx.fillStyle = ac; ctx.fillRect(ix, iy, is, is); } } else { ctx.fillStyle = ac; ctx.fillRect(ix, iy, is, is); }
      ctx.restore();
    }
    glassTex(ctx, s, tx0, ay, tw, AV, base);
    // نصوص
    const kind = KINDS[o.kind] || KINDS.welcome;
    const fill = (t) => fillVars(t, o);
    const title = prep(fill(o.title), fill(kind.title), 34), sub = prep(fill(o.subtitle), fill(kind.sub), 64), name = cleanText(o.username) || 'Member';
    const main = tc || (dark ? '#ffffff' : '#101828');
    const align = flip ? 'right' : 'left', tx = flip ? tx0 + tw - 40 : tx0 + 40, mw = tw - 80;
    const fit = (text, size, weight, min) => fitLine(ctx, text, size, weight, mw, font, min);
    ctx.textAlign = align; ctx.textBaseline = 'alphabetic'; ctx.shadowColor = 'rgba(0,0,0,0)';
    const acc = contrast(ac, base) < 2.6 ? main : ac;
    ctx.fillStyle = acc; ctx.fillText(fit(title, 30, 700, 20), tx, ay + 60);
    ctx.fillStyle = main; ctx.fillText(fit(name, 54, 700, 28), tx, ay + 126);
    ctx.fillStyle = acc; ctx.fillRect(flip ? tx - 56 : tx, ay + 160, 56, 4);
    ctx.fillStyle = main; ctx.globalAlpha = 0.8; ctx.fillText(fit(sub, 26, 400, 17), tx, ay + 200); ctx.globalAlpha = 1;
  }

  // الرسم الكامل. opts: { template, kind, title, subtitle, username, serverName, memberCount, avatar (Image/Canvas أو null), bgImage (Image أو null),
  //   accent, textColor, showAvatar, avatarShape, font }
  function draw(ctx, o) {
    const s = spec(o.template || 0);
    const font = o.font || 'MegzCairo, sans-serif';
    const hasBg = !!o.bgImage;
    if (s.glass) { ctx.save(); drawGlass(ctx, s, o, okHex(o.accent, GP[s.gp][3]), /^#[0-9a-f]{6}$/i.test(o.textColor || '') ? o.textColor : '', font, hasBg); ctx.restore(); return; }
    const P = PAL[s.pal];
    const ac = okHex(o.accent, P[3]), tc = okHex(o.textColor, P[4]);
    ctx.save();
    if (hasBg) {
      const im = o.bgImage, k = Math.max(W / im.width, H / im.height);
      ctx.drawImage(im, (W - im.width * k) / 2, (H - im.height * k) / 2, im.width * k, im.height * k);
      const sh = ctx.createLinearGradient(0, 0, 0, H); sh.addColorStop(0, 'rgba(0,0,0,.2)'); sh.addColorStop(1, 'rgba(0,0,0,.6)'); ctx.fillStyle = sh; ctx.fillRect(0, 0, W, H);
    } else drawBg(ctx, s, P[1], P[2], ac);
    drawDeco(ctx, s, ac);
    const kind = KINDS[o.kind] || KINDS.welcome;
    const fill = (t) => fillVars(t, o);
    const title = prep(fill(o.title), fill(kind.title), 34), sub = prep(fill(o.subtitle), fill(kind.sub), 64), name = cleanText(o.username) || 'Member';
    const showAv = o.showAvatar !== false, shape = (o.avatarShape === 'square' || s.frame === 'rounded') ? 'square' : 'circle';
    const L = s.layout;
    // موضع كل عنصر حسب التخطيط
    let av, tx, align, ty;
    if (L === 'center') { av = [W / 2, 140, 84]; tx = W / 2; align = 'center'; ty = showAv ? [300, 348, 392] : [160, 215, 262]; }
    else if (L === 'bottom') { av = [W / 2, 112, 66]; tx = W / 2; align = 'center'; ty = showAv ? [256, 326, 382] : [160, 215, 262]; }
    else if (L === 'left') { av = [190, H / 2, 105]; tx = 340; align = 'left'; ty = [150, 225, 290]; }
    else if (L === 'right') { av = [W - 190, H / 2, 105]; tx = W - 340; align = 'right'; ty = [150, 225, 290]; }
    else if (L === 'banner') { av = [W - 160, H / 2, 95]; tx = 70; align = 'left'; ty = [150, 232, 300]; }
    else { av = [W / 2, 112, 66]; tx = W / 2; align = 'center'; ty = showAv ? [264, 324, 372] : [160, 215, 262]; }
    if (L === 'panel') { ctx.fillStyle = rgba(s.light ? '#ffffff' : '#000000', 0.32); ctx.beginPath(); ctx.roundRect(70, 36, W - 140, H - 72, 34); ctx.fill(); ctx.strokeStyle = rgba(ac, 0.7); ctx.lineWidth = 2; ctx.stroke(); }
    if (!showAv && (L === 'left' || L === 'right' || L === 'banner')) { tx = W / 2; align = 'center'; }
    if (showAv) drawAvatar(ctx, s, o.avatar, av[0], av[1], av[2], ac, shape);
    const fit = (text, size, weight, maxW, min) => fitLine(ctx, text, size, weight, maxW, font, min);
    const maxW = align === 'center' ? W - 160 : (W - 340 - 70) - (L === 'banner' ? 120 : 0);
    ctx.textAlign = align; ctx.textBaseline = 'alphabetic';
    ctx.shadowColor = s.light && !hasBg ? 'rgba(255,255,255,.4)' : 'rgba(0,0,0,.55)'; ctx.shadowBlur = 8;
    ctx.fillStyle = hasBg ? '#ffffff' : tc; ctx.fillText(fit(title, 46, 700, maxW, 24), tx, ty[0]);
    ctx.fillStyle = (!hasBg && contrast(ac, P[1]) < 3 && contrast(ac, P[2]) < 3) ? tc : ac; ctx.fillText(fit(name, 42, 700, maxW, 24), tx, ty[1]);
    ctx.fillStyle = hasBg ? '#ffffff' : tc; ctx.globalAlpha = 0.92; ctx.fillText(fit(sub, 28, 400, maxW, 17), tx, ty[2]);
    ctx.restore();
  }

  function info(id) { const s = spec(id); return { id: s.id, tier: s.tier, price: s.price, palette: s.palName, bg: s.bg, layout: s.layout, frame: s.frame, deco: s.deco, glass: !!s.glass }; }
  return { W, H, COUNT, CLASSIC, PAL, KINDS, spec, info, draw, tierOf, PRICE };
});
