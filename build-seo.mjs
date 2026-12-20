// build-seo.mjs — Node 18+, sin dependencias.
// Uso (en la carpeta raíz del sitio, donde está index.html):
//   node build-seo.mjs              -> lee los grupos aprobados de Firestore
//   node build-seo.mjs --mock g.json -> usa un JSON local (para probar)
// Genera:
//   /<kategorie>/index.html        (copia de la app con título/canonical propios + enlaces a los grupos)
//   /group/join/<slug>-<id>/index.html  (página ligera por grupo = URL principal que comparte la app)
//   /grupo/<slug>-<id>/index.html        (copia antigua; su canonical apunta a /group/join/...)
//   /index.html                    (solo reescribe el bloque entre <!--GL-SEO-START--> y <!--GL-SEO-END-->)
//   /groups/<kategorie>/page-<n>/index.html  (paginación: 12 grupos por página)
//   /sitemap.xml
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';

const SITE = 'https://gruppenlink.de';
const PROJECT = 'groupio-58815';
const API_KEY = 'AIzaSyBp6Irj2Bvrdph0KuGpgf2AEXdR0LL6tXE';
const CATEGORIES = ['Allgemein', 'Gaming', 'Fan Gruppen', 'Flohmarkt', 'Musik', 'Selbsthilfe', 'Serien & Filme', 'Freundschaft', 'Adult', 'Finanzen', 'Anime & Manga', 'Dating & Singles', 'LGBTQ', 'Memes & Humor', 'Community'];
const ADULT = ['Adult'];
const INDEX_ADULT = true; // true: Adult se indexa y entra al sitemap. Pon false para noindex + fuera del sitemap.
const HOME_SHOW_ADULT = true; // true: la portada también lista los grupos Adult (solo si INDEX_ADULT es true). Pon false para ocultarlos de la portada.
const NOINDEX = '<meta name="robots" content="noindex, follow">';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clip = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s; };
const slug = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s-]/g, '').trim().replace(/\s+/g, '-').replace(/-+/g, '-').slice(0, 60).replace(/-$/, '');
const catSlug = c => c.toLowerCase().replace(/&/g, ' ').trim().replace(/\s+/g, '-'); // igual que glCatSlug en index.html
const title = g => g.name || (g.tags ? g.tags.split(' ')[0] : (g.category || 'WhatsApp Gruppe'));
const gPath = g => `/group/join/${slug(title(g)) || 'gruppe'}-${g.id}/`; // URL principal (la misma que comparte la app)
const gPathOld = g => `/grupo/${slug(title(g)) || 'gruppe'}-${g.id}/`; // URL antigua: misma página, canonical apunta a gPath

// ---------- Datos ----------
function val(v) {
  if (!v) return undefined;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  return undefined;
}
async function loadGroups() {
  const i = process.argv.indexOf('--mock');
  if (i > -1) return JSON.parse(readFileSync(process.argv[i + 1], 'utf8'));
  const url = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents:runQuery?key=${API_KEY}`;
  const body = { structuredQuery: { from: [{ collectionId: 'groups' }], where: { fieldFilter: { field: { fieldPath: 'status' }, op: 'EQUAL', value: { stringValue: 'approved' } } }, limit: 10000 } };
  // Tus reglas exigen request.auth != null -> login anónimo (el mismo que usa la app)
  const au = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }) });
  if (!au.ok) throw new Error('Login anónimo falló: ' + au.status + ' ' + await au.text());
  const { idToken } = await au.json();
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + idToken }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error('Firestore: ' + r.status + ' ' + await r.text());
  const rows = await r.json();
  return rows.filter(x => x.document).map(x => {
    const o = { id: x.document.name.split('/').pop() };
    for (const [k, v] of Object.entries(x.document.fields || {})) o[k] = val(v);
    return o;
  });
}

// ---------- Plantillas ----------
// Bloque VISIBLE (antes estaba oculto con display:none, lo que Google ignora o penaliza como "hidden links")
const SEO_STYLE = 'width:100%;box-sizing:border-box;margin:0;padding:.25rem 0;font:14px/1.7 system-ui,sans-serif';
const SEO_UL = 'list-style:none;padding:0;display:flex;flex-wrap:wrap;gap:.4rem 1.2rem';
const wrapBlock = (h2, inner, attrs = '') => `<!--GL-SEO-START--><section class="gl-seo"${attrs ? ' ' + attrs : ''} style="${SEO_STYLE}"><details><summary><h2>${esc(h2)}</h2></summary>${inner}</details></section><!--GL-SEO-END-->`;
const block = (h2, links, extra = '', attrs = '') => wrapBlock(h2, `${extra}<ul style="${SEO_UL}">${links.map(([h, t]) => `<li><a href="${h}">${esc(t)}</a></li>`).join('')}</ul>`, attrs);
const catLinks = CATEGORIES.map(c => ['/' + catSlug(c) + '/', c + ' WhatsApp-Gruppen']);

function groupPage(g, same) {
  const t = title(g), cat = g.category || 'Allgemein', url = SITE + gPath(g);
  const ttl = `${t} – WhatsApp-Gruppe (${cat}) | GruppenLink`;
  const desc = clip(`${t} – WhatsApp-Gruppe in der Kategorie ${cat}. ${g.description || g.tags || ''} Jetzt kostenlos beitreten auf GruppenLink.`, 158);
  const img = /^https?:\/\//.test(g.image || '') && g.image.length < 500 ? g.image : '';
  const adult = ADULT.includes(cat); // Adult: Foto unscharf auf der Seite, Markenbild in der Link-Vorschau (og:image)
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': url, url, name: ttl, description: desc, inLanguage: 'de', isPartOf: { '@id': SITE + '/#website' } },
    { '@type': 'BreadcrumbList', itemListElement: [['GruppenLink', SITE + '/'], [cat, `${SITE}/${catSlug(cat)}/`], [t, url]].map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x[0], item: x[1] })) } ] };
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(ttl)}</title><meta name="description" content="${esc(desc)}"><link rel="canonical" href="${url}">
${ADULT.includes(cat) ? '<meta name="rating" content="adult">' : ''}<meta property="og:type" content="website"><meta property="og:title" content="${esc(ttl)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${esc(adult ? SITE + '/apple-touch-icon.png' : (img || SITE + '/apple-touch-icon.png'))}">
<link rel="icon" href="/favicon-16.png"><script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
<style>body{font-family:system-ui,sans-serif;background:#f1f5f9;color:#0f172a;margin:0}main{max-width:44rem;margin:0 auto;padding:1.5rem 1rem}.c{background:#fff;border:1px solid #e2e8f0;border-radius:1rem;padding:1.5rem}a{color:#006b53}.b{display:inline-block;background:#25d366;color:#fff!important;font-weight:700;padding:.8rem 1.4rem;border-radius:.8rem;text-decoration:none;margin:1rem 0}img{width:96px;height:96px;border-radius:1rem;object-fit:cover}img.nsfw{filter:blur(18px);cursor:pointer}.hint{font-size:.75rem;color:#64748b;margin:.3rem 0 0}ul{padding-left:1.1rem}</style></head><body><main>
<nav aria-label="Breadcrumb" style="font-size:.85rem;margin-bottom:1rem"><a href="/">GruppenLink</a> › <a href="/${catSlug(cat)}/">${esc(cat)}</a> › ${esc(t)}</nav>
<div class="c">${img ? (adult ? `<img class="nsfw" src="${esc(img)}" alt="${esc(t)}" width="96" height="96" loading="lazy" onclick="this.classList.remove('nsfw');this.nextElementSibling.hidden=true"><p class="hint">Unscharf (18+) – zum Anzeigen tippen</p>` : `<img src="${esc(img)}" alt="${esc(t)}" width="96" height="96">`) : ''}<h1>${esc(t)}</h1><p><strong>Kategorie:</strong> <a href="/${catSlug(cat)}/">${esc(cat)}</a></p>
<p>${esc(g.description || '')} ${esc(g.tags || '')}</p><a class="b" href="/?grupo=${encodeURIComponent(g.id)}" rel="nofollow">Gruppe öffnen &amp; beitreten</a>
<p style="font-size:.85rem;color:#475569">Kostenlos und ohne Anmeldung. Gruppenlinks werden von Nutzern eingereicht.</p></div>
${same.length ? `<h2 style="font-size:1.05rem;margin-top:2rem">Weitere ${esc(cat)}-Gruppen</h2><ul>${same.map(x => `<li><a href="${gPath(x)}">${esc(title(x))}</a></li>`).join('')}</ul>` : ''}
<p><a href="/">← Alle WhatsApp-Gruppen auf GruppenLink</a></p></main></body></html>`;
}


// Página de grupo = copia de la APP con título/canonical/og propios (igual que las categorías).
// Así /group/join/<slug>-<id>/ abre directamente la app con el modal del grupo (sin redirección),
// y WhatsApp/Telegram/Google leen las metaetiquetas del grupo.
function groupAppPage(g, same, tpl) {
  const t = title(g), cat = g.category || 'Allgemein', url = SITE + gPath(g);
  const ttl = `${t} – WhatsApp-Gruppe (${cat}) | GruppenLink`;
  const desc = clip(`${t} – WhatsApp-Gruppe in der Kategorie ${cat}. ${g.description || g.tags || ''} Jetzt kostenlos beitreten auf GruppenLink.`, 158);
  const adult = ADULT.includes(cat);
  const real = /^https?:\/\//.test(g.image || '') && g.image.length < 500 ? g.image : '';
  const icon = SITE + '/apple-touch-icon.png';
  const img = adult || !real ? icon : real; // Adult: nunca la foto del grupo en la vista previa
  const links = [[`/${catSlug(cat)}/`, cat + ' WhatsApp-Gruppen'], ...same.map(x => [gPath(x), title(x)])];
  const extra = `<p>${esc(clip(g.description || '', 400))}</p>${g.tags ? `<p>${esc(clip(g.tags, 200))}</p>` : ''}<p>Kategorie: <a href="/${catSlug(cat)}/">${esc(cat)}</a></p>`;
  let h = inject(tpl, block(`${t} – WhatsApp-Gruppe (${cat})`, links, extra))
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(ttl)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, (_, a, b) => a + esc(desc) + b)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, (_, a, b) => a + url + b)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, (_, a, b) => a + url + b)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, (_, a, b) => a + esc(ttl) + b)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, (_, a, b) => a + esc(desc) + b)
    .replace(/(<meta property="og:image" content=")[^"]*(")/, (_, a, b) => a + esc(img) + b)
    .replace(/(<meta name="twitter:title" content=")[^"]*(")/, (_, a, b) => a + esc(ttl) + b)
    .replace(/(<meta name="twitter:description" content=")[^"]*(")/, (_, a, b) => a + esc(desc) + b)
    .replace(/(<meta name="twitter:image" content=")[^"]*(")/, (_, a, b) => a + esc(img) + b);
  if (img !== icon) h = h.replace(/<meta property="og:image:(width|height)" content="[^"]*">\s*/g, ''); // tamaño desconocido
  // Datos estructurados (WebPage + BreadcrumbList) ya en el HTML. Mismo id que usa la app (gl-dynamic-ld):
  // al cargar, la app reemplaza este contenido por el suyo, idéntico -> sin duplicados.
  const ld = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': url, url, name: ttl, description: desc, inLanguage: 'de', isPartOf: { '@id': SITE + '/#website' }, breadcrumb: { '@id': url + '#breadcrumb' } },
    { '@id': url + '#breadcrumb', '@type': 'BreadcrumbList', itemListElement: [['GruppenLink', SITE + '/'], [cat, `${SITE}/${catSlug(cat)}/`], [t, url]].map((x, i) => ({ '@type': 'ListItem', position: i + 1, name: x[0], item: x[1] })) } ] };
  h = h.replace('</head>', () => `<script type="application/ld+json" id="gl-dynamic-ld">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script></head>`);
  if (adult) h = h.replace('</head>', `<meta name="rating" content="adult">${INDEX_ADULT ? '' : NOINDEX}</head>`);
  return h;
}

// Dirección antigua /grupo/...: página mínima que apunta a la nueva (canonical + meta refresh)
function legacyPage(g) {
  const url = SITE + gPath(g), t = title(g);
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${esc(t)} | GruppenLink</title><link rel="canonical" href="${url}"><meta http-equiv="refresh" content="0;url=${url}"></head><body><a href="${url}">${esc(t)}</a></body></html>`;
}

// ---------- Build ----------
const groups = (await loadGroups()).filter(g => g.id && g.linkExpired !== true && g.status !== 'rejected');
const today = new Date().toISOString().slice(0, 10);
const tpl = readFileSync('index.html', 'utf8');
if (!tpl.includes('<!--GL-SEO-START-->')) throw new Error('Falta el marcador <!--GL-SEO-START--> en index.html (usa el index.html parcheado).');
const inject = (html, b) => html.replace(/<!--GL-SEO-START-->[\s\S]*?<!--GL-SEO-END-->/, () => b);
const write = (p, c) => { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, c); };
const byCat = c => groups.filter(g => (g.category || 'Allgemein') === c);

// Startseite: todos los grupos, de nuevos a antiguos (sin enlaces de categorías)
const latest = groups.filter(g => (INDEX_ADULT && HOME_SHOW_ADULT) || !ADULT.includes(g.category)).sort((a, b) => String(b.approvedAt || b.submittedAt || '').localeCompare(String(a.approvedAt || a.submittedAt || ''))).slice(0, 1000);
write('index.html', inject(tpl, block('Neueste WhatsApp-Gruppen', latest.map(g => [gPath(g), title(g)]), '', `data-live="home" data-adult="${INDEX_ADULT && HOME_SHOW_ADULT ? 1 : 0}"`)));

// Categorías
const PAGE_SIZE = 12; // igual que PAGE_SIZE en index.html
const pageUrls = [];
const pageLinks = (c, pages) => Array.from({ length: pages }, (_, i) => [i ? `/groups/${catSlug(c)}/page-${i + 1}/` : `/${catSlug(c)}/`, `${c} – Seite ${i + 1}`]);
for (const c of CATEGORIES) {
  const list = byCat(c), n = list.length, url = `${SITE}/${catSlug(c)}/`;
  const ttl = `${c} WhatsApp-Gruppen${n ? ` (${n})` : ''} – kostenlos beitreten | GruppenLink`;
  const desc = `${c} WhatsApp-Gruppen: ${n ? n + ' aktive Gruppen' : 'Gruppen'} entdecken und per Link kostenlos beitreten. Gruppen aus DE, AT & CH – täglich aktualisiert auf GruppenLink.`;
  let h = inject(tpl, block(`${c} WhatsApp-Gruppen`, [...list.map(g => [gPath(g), title(g)]), ...pageLinks(c, Math.ceil(n / PAGE_SIZE)), ...catLinks]))
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(ttl)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, (_, a, b) => a + esc(desc) + b)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, (_, a, b) => a + url + b)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, (_, a, b) => a + url + b)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, (_, a, b) => a + esc(ttl) + b)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, (_, a, b) => a + esc(desc) + b)
    .replace(/(id="category-heading">)[^<]*(<)/, (_, a, b) => a + esc(`Deutsche ${c} WhatsApp Gruppen 2026`) + b);
  if (ADULT.includes(c)) h = h.replace('</head>', `<meta name="rating" content="adult">${INDEX_ADULT ? '' : NOINDEX}</head>`);
  write(`${catSlug(c)}/index.html`, h);

  // Paginación: /groups/<kategorie>/page-<n>/ (mismo tamaño y orden por votos que la app)
  const sorted = [...list].sort((a, b) => (b.votes || 0) - (a.votes || 0));
  const pages = Math.max(1, Math.ceil(n / PAGE_SIZE));
  rmSync(`groups/${catSlug(c)}`, { recursive: true, force: true }); // borra páginas que ya no existen
  write(`groups/${catSlug(c)}/index.html`, h); // misma página que /<kategorie>/ (canonical apunta allí)
  for (let p = 2; p <= pages; p++) {
    const pUrl = `${SITE}/groups/${catSlug(c)}/page-${p}/`;
    const pTtl = `${c} WhatsApp-Gruppen – Seite ${p} | GruppenLink`;
    const pDesc = `Seite ${p} von ${pages}: ${desc}`;
    const links = [
      ...sorted.slice((p - 1) * PAGE_SIZE, p * PAGE_SIZE).map(g => [gPath(g), title(g)]),
      ...pageLinks(c, pages), ...catLinks];
    const ph = inject(h, block(`${c} WhatsApp-Gruppen – Seite ${p}`, links))
      .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(pTtl)}</title>`)
      .replace(/(<meta name="description" content=")[^"]*(")/, (_, a, b) => a + esc(pDesc) + b)
      .replace(/(<link rel="canonical" href=")[^"]*(")/, (_, a, b) => a + pUrl + b)
      .replace(/(<meta property="og:url" content=")[^"]*(")/, (_, a, b) => a + pUrl + b)
      .replace(/(<meta property="og:title" content=")[^"]*(")/, (_, a, b) => a + esc(pTtl) + b)
      .replace(/(<meta property="og:description" content=")[^"]*(")/, (_, a, b) => a + esc(pDesc) + b);
    write(`groups/${catSlug(c)}/page-${p}/index.html`, ph);
    if (INDEX_ADULT || !ADULT.includes(c)) pageUrls.push([pUrl, today, '0.5']);
  }
}

// Rechtsseiten: /datenschutz/, /kontakt/ ... (la app abre la ventana correspondiente)
const LEGAL = { datenschutz: 'Datenschutzerklärung', nutzungsbedingungen: 'Nutzungsbedingungen', gruppenregeln: 'Gruppenregeln', kontakt: 'Kontakt' };
for (const [p, name] of Object.entries(LEGAL)) {
  const url = `${SITE}/${p}/`, ttl = `${name} | GruppenLink`, desc = `${name} von GruppenLink.`;
  write(`${p}/index.html`, tpl
    .replace(/<title>[\s\S]*?<\/title>/, () => `<title>${esc(ttl)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, (_, a, b) => a + esc(desc) + b)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, (_, a, b) => a + url + b)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, (_, a, b) => a + url + b)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, (_, a, b) => a + esc(ttl) + b)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, (_, a, b) => a + esc(desc) + b));
  pageUrls.push([url, today, '0.3']);
}

// Gruppen
for (const g of groups) {
  write(gPath(g).slice(1) + 'index.html', groupAppPage(g, byCat(g.category || 'Allgemein').filter(x => x.id !== g.id).slice(0, 8), tpl));
  write(gPathOld(g).slice(1) + 'index.html', legacyPage(g)); // antigua /grupo/... -> apunta a /group/join/...
}

// Sitemap (solo URLs que existen y devuelven 200)
const inSitemap = g => INDEX_ADULT || !ADULT.includes(g.category);
const dateOf = g => String(g.approvedAt || g.submittedAt || '').slice(0, 10);
const catDate = c => byCat(c).map(dateOf).filter(Boolean).sort().pop() || today; // fecha real, no "hoy"
const latestAll = groups.filter(inSitemap).map(dateOf).filter(Boolean).sort().pop() || today;
const urls = [[SITE + '/', latestAll, '1.0'], ...CATEGORIES.filter(c => INDEX_ADULT || !ADULT.includes(c)).map(c => [`${SITE}/${catSlug(c)}/`, catDate(c), '0.8']),
  ...pageUrls,
  ...groups.filter(inSitemap).map(g => [SITE + gPath(g), dateOf(g) || today, '0.6'])];
for (const p of ['impressum']) if (existsSync(p + '.html') || existsSync(p + '/index.html')) urls.push([`${SITE}/${p}`, today, '0.3']);
writeFileSync('sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map(([l, d, p]) => `  <url><loc>${esc(l)}</loc><lastmod>${d}</lastmod><priority>${p}</priority></url>`).join('\n')}\n</urlset>\n`);
console.log(`OK: ${groups.length} grupos, ${CATEGORIES.length} categorías, ${urls.length} URLs en sitemap.xml`);
