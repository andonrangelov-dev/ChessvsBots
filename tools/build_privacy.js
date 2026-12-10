// Generates www/privacy.html (public URL for App Store Connect / Google Play) from i18n.js + privacy-config.js
// Run:  node tools/build_privacy.js
const fs = require('fs'), path = require('path'), vm = require('vm');
const www = path.join(__dirname, '..', 'www');
const ctx = { window: {} }; vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(www, 'i18n.js'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(www, 'privacy-config.js'), 'utf8'), ctx);
const W = ctx.window, esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const langs = W.CHESS_LANGS;
const nav = langs.map(l => `<a href="#${l.code}">${l.flag} ${esc(l.name)}</a>`).join(' ');
const secs = langs.map(l => {
  const d = W.CHESS_I18N[l.code];
  return `<section id="${l.code}" lang="${l.code === 'pt' ? 'pt-BR' : l.code === 'zh' ? 'zh-TW' : l.code}"><h2>${esc(d.privacyPolicy)} — Chess vs Bots</h2><p class="upd">${esc(d.privacyUpdated)}</p>` +
    // the Android (Google Play) ads section follows the iPhone/iPad "no ads" section
    [...d.priv.slice(0, 3), d.privAdsAndroid, ...d.priv.slice(3)].map(([h, p]) => `<h3>${esc(h)}</h3><p>${esc(p).replace('{email}', esc(W.PRIVACY_EMAIL))}</p>`).join('') + '</section>';
}).join('\n');
fs.writeFileSync(path.join(www, 'privacy.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Privacy Policy — Chess vs Bots</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:760px;margin:0 auto;padding:20px;line-height:1.55;color:#1a2233}
nav{display:flex;flex-wrap:wrap;gap:8px 14px;margin-bottom:24px}nav a{color:#2a5bd7;text-decoration:none;font-weight:600}
section{margin-bottom:48px;padding-bottom:24px;border-bottom:1px solid #d9e0ee}h2{margin-bottom:4px}h3{margin:20px 0 4px}.upd{color:#667;margin-top:0}p{margin:0}
@media(prefers-color-scheme:dark){body{background:#101826;color:#e8eefc}nav a{color:#7fb0ff}section{border-color:#2a3a55}.upd{color:#9ab}}</style></head>
<body><nav>${nav}</nav>
${secs}
<script>(function(){if(location.hash)return;var c=(navigator.language||'en').toLowerCase().split(/[-_]/)[0];var el=document.getElementById(c);if(el&&c!=='en')el.scrollIntoView();})();</script>
</body></html>`);
console.log('privacy.html written');

// ── support.html (Support URL for App Store Connect / Google Play) in all languages ──
const ST = require('./support-texts.js');
const linkOf = (txt, l) => esc(txt)
  .replace('{email}', `<a href="mailto:${esc(W.PRIVACY_EMAIL)}">${esc(W.PRIVACY_EMAIL)}</a>`)
  .replace('{url}', `<a href="${esc(W.SOURCE_URL)}">${esc(W.SOURCE_URL)}</a>`)
  .replace('{privacy}', `<a href="privacy.html#${l.code}">${esc(W.CHESS_I18N[l.code].privacyPolicy)}</a>`);
for (const l of langs) if (!ST[l.code]) throw new Error('support.html: no texts for ' + l.code);
const sup = langs.map(l => {
  const T = ST[l.code];
  return `<section id="${l.code}" lang="${l.code === 'pt' ? 'pt-BR' : l.code === 'zh' ? 'zh-TW' : l.code}"><h2>${esc(T.h1)}</h2><p>${linkOf(T.intro, l)}</p>` +
    [['adsH', 'ads'], ['techH', 'tech'], ['privH', 'priv'], ['osH', 'os'], ['credH', 'cred']].map(([h, b]) => `<h3>${esc(T[h])}</h3><p>${linkOf(T[b], l)}</p>`).join('') + '</section>';
}).join('\n');
// opens the section in the language of the device when the page is opened without #language
const JUMP = `<script>(function(){if(location.hash)return;var c=(navigator.language||'en').toLowerCase().split(/[-_]/)[0];var el=document.getElementById(c);if(el&&c!=='en')el.scrollIntoView();})();</script>`;
fs.writeFileSync(path.join(www, 'support.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Support — Chess vs Bots</title>
<style>body{font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:760px;margin:0 auto;padding:20px;line-height:1.55;color:#1a2233}
a{color:#2a5bd7}nav{display:flex;flex-wrap:wrap;gap:8px 14px;margin-bottom:24px}nav a{text-decoration:none;font-weight:600}
section{margin-bottom:48px;padding-bottom:24px;border-bottom:1px solid #d9e0ee}h2{margin-bottom:4px}h3{margin:20px 0 4px}p{margin:6px 0}
@media(prefers-color-scheme:dark){body{background:#101826;color:#e8eefc}a{color:#7fb0ff}section{border-color:#2a3a55}}</style></head>
<body><nav>${nav}</nav>
${sup}
${JUMP}
</body></html>`);
console.log('support.html written (' + langs.length + ' languages)');
