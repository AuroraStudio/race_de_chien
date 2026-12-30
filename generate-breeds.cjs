#!/usr/bin/env node
/**
 * generate-breeds.cjs
 * Génère tout le site statique depuis data/breeds.json et templates/ :
 * pages, fiches des races, sélections thématiques, sitemap, robots,
 * index de données léger pour l'accueil, CSS compilé et numéros de version des fichiers.
 *
 * Usage : npm run generate
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const I18N = require('./lib/i18n.cjs');
// js/scoring.js est partagé avec le navigateur (le dépôt est en "type": "module") : on l'évalue à la main
const S = (() => {
    const m = { exports: {} };
    new Function('module', 'exports', fs.readFileSync(path.join(__dirname, 'js/scoring.js'), 'utf8'))(m, m.exports);
    return m.exports;
})();

const ROOT = __dirname;
const SITE_URL = 'https://race-de-chien.com';
const TODAY = new Date().toISOString().split('T')[0];
const written = [];

const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');

// Date de dernière modification réelle de chaque page (sitemap, JSON-LD, « mis à jour le ») :
// on garde la date précédente tant que le contenu ne change pas, numéros de version des fichiers exclus.
const LASTMOD_FILE = 'data/lastmod.json';
const lastmodPrev = fs.existsSync(path.join(ROOT, LASTMOD_FILE)) ? JSON.parse(fs.readFileSync(path.join(ROOT, LASTMOD_FILE), 'utf8')) : {};
const lastmod = {};
const DATE = '__LASTMOD__', DATE_FR = '__LASTMOD_FR__';
// Date affichée « mis à jour le » selon la langue de la page
const FMT_DATE = {
    fr: d => d.split('-').reverse().join('/'),
    en: d => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }),
    es: d => new Date(`${d}T00:00:00Z`).toLocaleDateString('es-ES', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }),
    de: d => new Date(`${d}T00:00:00Z`).toLocaleDateString('de-DE', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }),
    pt: d => new Date(`${d}T00:00:00Z`).toLocaleDateString('pt-BR', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })
};
function stamp(p, html, fmt = FMT_DATE.fr) {
    if (!html.includes('<html')) return html;
    const h = crypto.createHash('sha1').update(html.replace(/\?v=[\w-]+/g, '').split('__V_CSS__').join('')).digest('hex').slice(0, 12);
    const prev = lastmodPrev[p];
    const d = prev && prev.h === h ? prev.d : TODAY;
    lastmod[p] = { h, d };
    return html.split(DATE_FR).join(fmt(d)).split(DATE).join(d);
}
// Typographie française : espace insécable avant : ; ? ! » et après «, entre un nombre et son unité.
// Appliquée au texte des pages seulement, jamais dans les balises, les scripts ou les styles.
function frTypo(html) {
    let raw = false;
    return html.split(/(<[^>]+>)/).map(part => {
        if (part.startsWith('<')) {
            if (/^<(script|style)\b/i.test(part)) raw = true;
            else if (/^<\/(script|style)/i.test(part)) raw = false;
            return part;
        }
        if (raw) return part;
        return part.replace(/(\S) ([:;?!»])/g, '$1\u00a0$2').replace(/« /g, '«\u00a0')
            .replace(/(\d) (h|min|minutes|ans|cm|kg|%)(?![\p{L}])/gu, '$1\u00a0$2');
    }).join('');
}
const writeFile = (p, s) => {
    fs.mkdirSync(path.dirname(path.join(ROOT, p)), { recursive: true });
    fs.writeFileSync(path.join(ROOT, p), s, 'utf8');
    written.push(p);
};
// Autres langues (i18n/<langue>/) : chargées plus bas, une fois les sélections et les groupes connus
let L10N = [];
const pageUrl = p => (p === 'index.html' ? '/' : `/${p.replace(/\.html$/, '')}`);
// Sélecteur de langue du pied de page : un menu repliable sans script, chaque langue écrite dans sa propre langue
const langLinks = (versions, cur) => `<details class="lang-menu relative" translate="no">
            <summary class="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-lg px-2 py-1.5 font-medium text-slate-300 hover:text-white [&::-webkit-details-marker]:hidden">${icon('globe', 'h-4 w-4')}${versions.find(v => v.lang === cur).label}${icon('caret-down', 'h-3.5 w-3.5')}</summary>
            <ul class="absolute bottom-full right-0 z-10 mb-2 w-44 rounded-2xl border border-slate-700 bg-slate-800 p-1.5 text-sm shadow-lg">
                ${versions.map(v => (v.lang === cur
        ? `<li><span aria-current="true" class="flex items-center gap-2 rounded-xl px-3 py-2 font-semibold text-white">${icon('check', 'h-4 w-4')}${v.label}</span></li>`
        : `<li><a href="${v.url}" hreflang="${v.lang}" lang="${v.lang}" class="flex items-center gap-2 rounded-xl px-3 py-2 text-slate-300 hover:bg-slate-700 hover:text-white"><span class="h-4 w-4" aria-hidden="true"></span>${v.label}</a></li>`)).join('')}
            </ul>
        </details>`;
/**
 * Écrit une page en français, puis sa version dans chaque autre langue (même page, phrases traduites).
 * variants : { en: html } quand la version d'une langue part d'un autre rendu (ordre alphabétique des noms traduits).
 */
const write = (p, s, variants = {}) => {
    if (!p.endsWith('.html')) return writeFile(p, s);
    const url = pageUrl(p);
    const alts = L10N.map(L => [L, L.routes[url]]).filter(([, u]) => u);
    const abs = u => SITE_URL + u;
    // hreflang : seulement entre les langues indexées (une langue en noindex n'a rien à annoncer à Google)
    const indexed = alts.filter(([L]) => L.indexable);
    const head = indexed.length
        ? [['fr', url], ...indexed.map(([L, u]) => [L.lang, u]), ['x-default', url]].map(([l, u]) => `<link rel="alternate" hreflang="${l}" href="${abs(u)}">`).join('\n    ')
        : '';
    const versions = [{ lang: 'fr', url, label: 'Français' }, ...alts.map(([L, u]) => ({ lang: L.lang, url: u, label: L.cfg.switchLabel }))];
    const finish = (html, sw) => (head ? html.replace('</head>', `    ${head}\n</head>`) : html).replace(/__LANG_SWITCH__\n?/, sw ? `${sw}\n` : '');
    const noindex = html => (/<meta name="robots" content="[^"]*">/.test(html)
        ? html.replace(/<meta name="robots" content="[^"]*">/, '<meta name="robots" content="noindex, follow">')
        : html.replace('</head>', '    <meta name="robots" content="noindex, follow">\n</head>'));
    // Sections écrites à la main en français seulement (<!--guide-->…<!--/guide-->) : retirées des versions traduites
    const noGuide = h => h.replace(/<!--guide-->[\s\S]*?<!--\/guide-->\n?/g, '');
    for (const [L, u] of alts) {
        let html = L.localize(frTypo(noGuide(variants[L.lang] || s)), p);
        html = html.replace(/\/data\/breeds-index\.json(\?v=[\w-]+)?/g, `/data/breeds-index.${L.lang}.json?v=${L.vData}`)
            .replace('<script src="/js/icons.js', `<script src="/js/i18n.${L.lang}.js?v=${L.vClient}" defer></script>\n    <script src="/js/icons.js`);
        if (!L.indexable) html = noindex(html);
        const file = L.fileOf(u);
        writeFile(file, stamp(file, finish(html, langLinks(versions, L.lang)), FMT_DATE[L.lang] || FMT_DATE.fr));
    }
    writeFile(p, stamp(p, finish(frTypo(s.replace(/<!--\/?guide-->\n?/g, '')), alts.length ? langLinks(versions, 'fr') : '')));
};
const hash = p => crypto.createHash('sha1').update(fs.readFileSync(path.join(ROOT, p))).digest('hex').slice(0, 10);

// ============================================
// DONNÉES
// ============================================

const data = JSON.parse(read('data/breeds.json'));
const breeds = data.breeds.slice().sort((a, b) => a.name_fr.localeCompare(b.name_fr, 'fr'));
// Sections « Vivre avec… » écrites à la main pour les races les plus recherchées (data/guides.json)
const GUIDES = fs.existsSync(path.join(ROOT, 'data/guides.json')) ? JSON.parse(read('data/guides.json')) : {};
// Conseils des pages de sélection (data/guides-selections.json), en français seulement comme les fiches
const SEL_GUIDES = fs.existsSync(path.join(ROOT, 'data/guides-selections.json')) ? JSON.parse(read('data/guides-selections.json')) : {};
function selectionGuideHtml(sel) {
    const g = SEL_GUIDES[sel.slug];
    if (!g) return '';
    return `<!--guide-->
        <section class="mt-14 max-w-3xl" aria-labelledby="conseils">
            <h2 id="conseils" class="text-2xl font-bold text-slate-900">${esc(g.titre)}</h2>${g.parties.map(([h, p]) => `
            <h3 class="mt-6 text-lg font-bold text-slate-900">${esc(h)}</h3>
            <p class="mt-2 leading-relaxed text-slate-700">${esc(p)}</p>`).join('')}
        </section>
<!--/guide-->`;
}
// Prix affichés dans les annonces de chiots LOF (data/prix-annonces.json) : relevé ponctuel, daté, pour les races les plus courantes
const PRIX = fs.existsSync(path.join(ROOT, 'data/prix-annonces.json')) ? JSON.parse(read('data/prix-annonces.json')) : { races: {} };
const PRIX_DATE = (PRIX.releve || '').split('-').reverse().join('/');
const euros = n => `${Number(n).toLocaleString('fr-FR').replace(/\u202f|\u00a0/g, ' ')} €`;
// « Sur 23 annonces…, le prix médian affiché était de 1 200 €, et la moitié se situaient entre 1 150 et 1 350 €. »
function prixPhrase(slug) {
    const x = PRIX.races[slug];
    if (!x) return '';
    return `Sur ${x.n} annonces de chiots inscrits au LOF relevées le ${PRIX_DATE} sur ${PRIX.source.nom}, le prix médian affiché était de ${euros(x.mediane)}${x.bas === x.haut ? '' : `, et la moitié des annonces se situaient entre ${euros(x.bas)} et ${euros(x.haut)}`}${x.note ? ` (${x.note})` : ''}. C’est un relevé ponctuel, pas une moyenne officielle.`;
}
const COUNT = breeds.length;
breeds.filter(b => b.lof?.['2025']).sort((a, b) => b.lof['2025'] - a.lof['2025']).forEach((b, i) => { b.lofRank = i + 1; });
const popular = breeds.filter(b => b.lofRank).sort((a, b) => a.lofRank - b.lofRank);

// ============================================
// UTILS
// ============================================

function esc(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
const num = n => String(n).replace('.', ',');
const fmtInt = n => Number(n).toLocaleString('fr-FR').replace(/ | /g, ' ');
const ordinal = n => (n === 1 ? '1re' : `${n}e`);
// « le Golden Retriever », « l’Akita » (le h des noms de races est aspiré : « le Husky »)
const le = n => (/^[AEIOUYÉÈÊÂÎÔ]/i.test(n) ? `l’${n}` : `le ${n}`);
const Le = n => le(n).replace(/^l/, 'L');
// Suffixe de marque seulement s'il tient dans les 60 caractères affichés par Google
const withBrand = t => (t.length + 16 <= 60 ? `${t} | Race de Chien` : t);
// Coupe une description au dernier mot avant la limite (Google affiche environ 155 caractères)
function clip(text, max = 158) {
    const t = text.replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    return t.slice(0, max - 1).replace(/[\s,;:.]+\S*$/, '') + '…';
}
function range(min, max, unit) {
    if (min == null && max == null) return '';
    if (min == null || max == null || min === max) return `${num(min ?? max)} ${unit}`;
    return `${num(min)} à ${num(max)} ${unit}`;
}
const MASC = ['Japon', 'Mexique', 'Canada', 'Tibet', 'Mali', 'Maroc', 'Portugal', 'Royaume-Uni', 'Pays de Galles', 'Danemark', 'Congo', 'Groenland', 'Zimbabwe', 'Brésil', 'Chili', 'Pérou', 'Liechtenstein', 'Luxembourg', 'Vietnam', 'Cambodge'];
function fromOrigin(origin) {
    if (!origin) return '';
    const o = origin.split(/[,(]/)[0].trim();
    if (/^(États-Unis|Pays-Bas)/.test(o)) return `des ${o}`;
    if (MASC.some(m => o.startsWith(m))) return `du ${o}`;
    if (/^[AEIOUÉÈÊÂ]/i.test(o)) return `d'${o}`;
    return `de ${o}`;
}
const SIZE_WORD = { toy: 'très petit', small: 'petit', medium: 'moyen', large: 'grand', giant: 'géant' };
const SIZE_LABEL = { toy: 'Très petit', small: 'Petit', medium: 'Moyen', large: 'Grand', giant: 'Géant' };

const SCORE_META = {
    energie: { label: 'Énergie', words: ['Très calme', 'Calme', 'Modérée', 'Élevée', 'Débordante'], neutral: true },
    appartement: { label: 'En appartement', words: ['Impossible', 'Difficile', 'Possible', 'Bien', 'Parfait'] },
    solitude: { label: 'Seul à la maison', words: ['Très mal', 'Mal', 'Quelques heures', 'Bien', 'Très bien'] },
    enfants: { label: 'Avec les enfants', words: ['À éviter', 'Prudence', 'Correct', 'Bon', 'Excellent'] },
    chiens: { label: 'Avec les autres chiens', words: ['À éviter', 'Prudence', 'Correct', 'Bon', 'Excellent'] },
    chats: { label: 'Avec les chats', words: ['À éviter', 'Prudence', 'Correct', 'Bon', 'Excellent'] },
    inconnus: { label: 'Avec les inconnus', words: ['Très méfiant', 'Réservé', 'Poli', 'Ouvert', 'Très ouvert'] },
    education: { label: "Facilité d'éducation", words: ['Très difficile', 'Difficile', 'Moyenne', 'Facile', 'Très facile'] },
    premier_chien: { label: 'Pour un premier chien', words: ['Déconseillé', 'Peu adapté', 'Possible', 'Bien adapté', 'Idéal'] },
    garde: { label: 'Instinct de garde', words: ['Nul', 'Faible', 'Modéré', 'Marqué', 'Très marqué'], neutral: true },
    instinct_chasse: { label: 'Instinct de chasse', words: ['Très faible', 'Faible', 'Modéré', 'Fort', 'Très fort'], reverse: true },
    fugue: { label: 'Tendance à fuguer', words: ['Très faible', 'Faible', 'Modérée', 'Forte', 'Très forte'], reverse: true },
    entretien_pelage: { label: 'Entretien du poil', words: ['Minimal', 'Faible', 'Moyen', 'Important', 'Très important'], reverse: true },
    perte_poils: { label: 'Perte de poils', words: ['Quasi nulle', 'Faible', 'Modérée', 'Forte', 'Très forte'], reverse: true },
    bave: { label: 'Bave', words: ['Jamais', 'Rarement', 'Un peu', 'Souvent', 'Beaucoup'], reverse: true },
    aboiements: { label: 'Aboiements', words: ['Très discret', 'Discret', 'Modérés', 'Fréquents', 'Très bavard'], reverse: true },
    chaleur: { label: 'Tolérance à la chaleur', words: ['Très faible', 'Faible', 'Moyenne', 'Bonne', 'Excellente'] },
    froid: { label: 'Tolérance au froid', words: ['Très faible', 'Faible', 'Moyenne', 'Bonne', 'Excellente'] },
    robustesse: { label: 'Robustesse', words: ['Fragile', 'Plutôt fragile', 'Moyenne', 'Bonne', 'Excellente'] }
};
const SCORE_GROUPS = [
    ['Mode de vie', ['energie', 'appartement', 'solitude']],
    ['Famille et sociabilité', ['enfants', 'chiens', 'chats', 'inconnus']],
    ['Éducation et caractère', ['education', 'premier_chien', 'garde', 'instinct_chasse', 'fugue']],
    ['Entretien et voisinage', ['entretien_pelage', 'perte_poils', 'bave', 'aboiements']],
    ['Climat et santé', ['chaleur', 'froid', 'robustesse']]
];

// Ce que la note veut dire pour la plupart des foyers : atout, neutre ou à prévoir.
// L'énergie et la garde ne sont ni bonnes ni mauvaises : tout dépend du maître.
function tone(k, v) {
    const m = SCORE_META[k];
    if (m.neutral) return 'neutral';
    const fav = m.reverse ? 6 - v : v;
    return fav >= 4 ? 'good' : fav <= 2 ? 'watch' : 'mid';
}
const TONE = {
    good: { text: 'text-emerald-700', bar: 'bg-slate-500' },
    mid: { text: 'text-slate-800', bar: 'bg-slate-500' },
    watch: { text: 'text-amber-700', bar: 'bg-slate-500' },
    neutral: { text: 'text-slate-800', bar: 'bg-slate-500' }
};
function gauge(k, v, cls = '') {
    const t = TONE[tone(k, v)];
    return `<span class="gauge ${cls}" aria-hidden="true">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= v ? t.bar : ''}"></i>`).join('')}</span>`;
}
// Les 8 notes qui pèsent le plus dans le choix, résumées en tête de fiche
const KEY_SCORES = [
    ['energie', 'lightning', 'Énergie'], ['enfants', 'baby', 'Enfants'], ['appartement', 'buildings', 'Appartement'], ['solitude', 'house', 'Seul à la maison'],
    ['premier_chien', 'plant', 'Premier chien'], ['chats', 'cat', 'Avec les chats'], ['aboiements', 'speaker-high', 'Aboiements'], ['perte_poils', 'broom', 'Perte de poils']
];

// Versions réduites de chaque photo (créées par sources/photos/ajouter-photos.py) : les cartes chargent 9 Ko au lieu de 60
const VARIANTS = [480, 768];
function srcset(b) {
    const base = b.image.url.replace(/\.jpg$/, '');
    const ok = VARIANTS.filter(w => fs.existsSync(path.join(ROOT, `${base}-${w}.webp`)));
    if (ok.length < VARIANTS.length) console.warn(`⚠️  versions réduites manquantes : ${base}`);
    return [...ok.map(w => `/${base}-${w}.webp ${w}w`), `/${base}.webp ${b.image.width}w`].join(', ');
}
const SIZES_CARD = '(min-width: 1024px) 300px, (min-width: 640px) calc(50vw - 40px), calc(100vw - 32px)';
const SIZES_HERO = '(min-width: 1024px) 620px, calc(100vw - 32px)';

function picture(b, cls, opts = {}) {
    if (!b.image) {
        return `<div class="flex h-full w-full flex-col items-center justify-center gap-1 bg-slate-100 text-slate-400 ${opts.box || ''}">${icon('paw-print', opts.big ? 'h-16 w-16' : 'h-10 w-10')}<span class="text-xs font-medium text-slate-500">Photo à venir</span></div>`;
    }
    const src = `/${b.image.url}`;
    const load = opts.eager ? 'fetchpriority="high"' : opts.soon ? '' : 'loading="lazy"';
    return `<picture><source srcset="${srcset(b)}" sizes="${opts.sizes || SIZES_CARD}" type="image/webp"><img src="${src}" alt="${esc(opts.alt ?? b.name_fr)}" width="${b.image.width}" height="${b.image.height}" class="${cls}" ${load} decoding="async"></picture>`;
}

function staticCard(b, extra = {}) {
    const h = extra.h || 'h3';
    // Score à côté du nom, jamais sur la photo
    const pct = extra.pct != null ? `<span class="score ${extra.pct >= 75 ? 'score-hi' : extra.pct >= 55 ? 'score-mid' : 'score-lo'}" title="${extra.pct} % de compatibilité">${extra.pct} %<span class="sr-only"> de compatibilité</span></span>` : '';
    const reasons = (extra.reasons || []).slice(0, 4).map(x => `<span class="${x.ok ? 'chip-ok' : 'chip-ko'}">${icon(x.ok ? 'check' : 'warning-circle')}${esc(x.text)}</span>`).join('');
    // Repères pour départager des races qui répondent toutes au critère : taille, énergie, entretien, et ce qu'il faut prévoir
    const keyFacts = extra.facts ? `<p class="mt-2 text-sm text-slate-600">${esc(SIZE_LABEL[b.physical?.size_category] || '')} · énergie ${esc(SCORE_META.energie.words[b.scores.energie - 1].toLowerCase())} · entretien ${esc(SCORE_META.entretien_pelage.words[b.scores.entretien_pelage - 1].toLowerCase())}</p>` : '';
    const watch = extra.facts ? watchOuts(b, extra.skip)[0] : null;
    const watchChip = watch ? `<span class="chip-ko">${icon('warning-circle')}${esc(watch)}</span>` : '';
    const law = b.legal_category ? `<span class="chip-law">Catégorie ${esc(b.legal_category)}</span>` : '';
    return `<li class="group overflow-hidden rounded-2xl border border-slate-200 bg-white card-hover">
                <a href="/races/${b.slug}" class="block">
                    <div class="relative aspect-[4/3] overflow-hidden bg-slate-100">${picture(b, 'h-full w-full object-cover transition-transform duration-500 group-hover:scale-105', { eager: extra.eager, soon: extra.soon })}</div>
                    <div class="p-4">
                        <div class="flex items-start justify-between gap-2"><${h} class="text-[17px] font-bold leading-snug text-slate-900">${esc(b.name_fr)}</${h}>${pct}</div>
                        <p class="mt-0.5 text-sm text-slate-500">${esc(b.origin || '')}${b.fci?.group ? ` · ${esc(S.FCI_GROUPS[b.fci.group])}` : ''}</p>
                        ${keyFacts}
                        ${extra.note ? `<p class="mt-2 text-sm text-slate-600">${esc(extra.note)}</p>` : ''}
                        ${reasons || law || watchChip ? `<div class="mt-3 flex flex-wrap gap-1.5">${law}${reasons}${watchChip}</div>` : ''}
                    </div>
                </a>
            </li>`;
}

// ============================================
// TEXTES GÉNÉRÉS DEPUIS LES NOTES
// ============================================

function forWho(b) {
    const s = b.scores;
    const yes = [], no = [];
    if (s.enfants >= 5) yes.push('une famille avec de jeunes enfants');
    else if (s.enfants >= 4) yes.push('une famille avec des enfants');
    if (s.appartement >= 4) yes.push('la vie en appartement, avec des sorties régulières');
    if (s.premier_chien >= 4) yes.push('un premier chien');
    if (s.energie >= 5) yes.push('un maître sportif : course, randonnée, canicross');
    else if (s.energie <= 2) yes.push('une vie calme et plutôt casanière');
    if (s.solitude >= 4) yes.push('rester seul quelques heures dans la journée');
    if (s.chats >= 4) yes.push('cohabiter avec un chat');
    if (b.hypoallergenic) yes.push('les personnes gênées par les poils (aucune race n’est garantie sans allergie)');
    if (s.aboiements <= 2) yes.push('un voisinage proche : il aboie peu');
    if (s.garde >= 4) yes.push('veiller sur la maison');

    if (s.appartement <= 2) no.push('un appartement : il lui faut de l’espace');
    if (s.enfants <= 2) no.push('de jeunes enfants, sans surveillance attentive');
    if (s.premier_chien <= 2) no.push('un premier chien : il demande un maître expérimenté');
    if (s.energie >= 5) no.push(`une vie sédentaire : comptez ${s.exercice_min_jour} minutes d’activité par jour`);
    if (s.solitude <= 2) no.push('de longues absences : il supporte mal la solitude');
    if (s.chats <= 2) no.push('un foyer avec des chats');
    if (s.perte_poils >= 4) no.push('les allergiques : il perd beaucoup de poils');
    if (s.aboiements >= 4) no.push('un voisinage sensible au bruit : il aboie volontiers');
    if (s.chaleur <= 2) no.push('les fortes chaleurs : prudence en été');
    if (s.instinct_chasse >= 4 && s.fugue >= 4) no.push('les balades sans laisse : instinct de chasse et rappel difficile');
    if (s.bave >= 4) no.push('ceux que la bave rebute');
    return { yes: yes.slice(0, 4), no: no.slice(0, 4) };
}

// Ce qu'il faut prévoir, en mots courts pour une étiquette (le critère de la page est passé dans skip)
function watchOuts(b, skip = []) {
    const s = b.scores, w = [];
    const add = (key, cond, text) => { if (cond && !skip.includes(key)) w.push(text); };
    add('solitude', s.solitude <= 2, 'Supporte mal la solitude');
    add('perte_poils', s.perte_poils >= 4, 'Perd beaucoup de poils');
    add('energie', s.energie >= 5, 'Très énergique');
    add('appartement', s.appartement <= 2, 'Pas fait pour l’appartement');
    add('entretien_pelage', s.entretien_pelage >= 4, 'Entretien du poil important');
    add('aboiements', s.aboiements >= 4, 'Aboie volontiers');
    add('education', s.education <= 2, 'Éducation exigeante');
    add('enfants', s.enfants <= 2, 'Prudence avec de jeunes enfants');
    add('chats', s.chats <= 2, 'À éviter avec un chat');
    add('chaleur', s.chaleur <= 2, 'Craint la chaleur');
    add('bave', s.bave >= 4, 'Bave beaucoup');
    return w;
}

const SIM_KEYS = ['energie', 'enfants', 'appartement', 'education', 'premier_chien', 'entretien_pelage', 'perte_poils', 'garde', 'solitude'];
function similar(b, limit = 4) {
    const size = S.SIZE_ID[b.physical.size_category];
    return breeds
        .filter(o => o.slug !== b.slug && o.fci?.recognized !== false)
        .map(o => {
            let d = Math.abs(S.SIZE_ID[o.physical.size_category] - size) * 1.5;
            for (const k of SIM_KEYS) d += Math.abs(o.scores[k] - b.scores[k]);
            if (o.fci?.group && o.fci.group === b.fci?.group) d -= 1;
            return { o, d };
        })
        .sort((a, c) => a.d - c.d)
        .slice(0, limit)
        .map(x => x.o);
}

const LAW = {
    '1': 'Chien de 1re catégorie (loi du 6 janvier 1999) : acquisition, cession et importation interdites, stérilisation obligatoire, permis de détention, muselière et laisse sur la voie publique. Un chien de ce type sans pedigree LOF est classé par diagnose vétérinaire.',
    '2': 'Chien de 2e catégorie (loi du 6 janvier 1999) : permis de détention, évaluation comportementale, assurance responsabilité civile, muselière et laisse tenue par un majeur sur la voie publique.'
};

// ============================================
// ICÔNES : une seule famille, Phosphor Regular (MIT), insérée en SVG
// ============================================

const ICON_DIR = path.join(ROOT, 'node_modules/@phosphor-icons/core/assets/regular');
const iconSrc = {};
function icon(name, cls = 'h-5 w-5') {
    if (!iconSrc[name]) iconSrc[name] = fs.readFileSync(path.join(ICON_DIR, `${name}.svg`), 'utf8').trim();
    return iconSrc[name].replace('<svg ', `<svg class="${cls}" aria-hidden="true" focusable="false" `);
}
// Celles que les scripts du navigateur dessinent (en-tête, accueil, test, comparateur, Tel Maître)
const CLIENT_ICONS = ['camera', 'list', 'globe', 'caret-down', 'x', 'check', 'warning-circle', 'paw-print', 'plus', 'arrow-right', 'arrow-left',
    'couch', 'person-simple-walk', 'tree', 'boot', 'person-simple-run', 'buildings', 'house', 'farm', 'user', 'student', 'baby',
    'cat', 'dog', 'prohibit', 'hourglass-simple-low', 'hourglass-simple-medium', 'hourglass-simple-high', 'plant', 'thumbs-up',
    'graduation-cap', 'smiley', 'broom', 'sparkle', 'speaker-simple-slash', 'clock', 'armchair', 'sun', 'flag', 'arrow-counter-clockwise'];
write('js/icons.js', `// Généré par generate-breeds.cjs : icônes Phosphor (MIT) dessinées par les scripts du site
window.RDCIcons = ${JSON.stringify(Object.fromEntries(CLIENT_ICONS.map(n => [n, icon(n, '__C__')])))};
window.RDCIcon = function (name, cls) { return (window.RDCIcons[name] || '').replace('__C__', cls || 'h-5 w-5'); };
// Textes et adresses des scripts : js/i18n.<langue>.js les traduit sur les pages d'une autre langue, sinon le français reste
window.RDCT = window.RDCT || function (s) { var o = ''; for (var i = 0; i < s.length; i++) o += s[i] + (i + 1 < arguments.length ? arguments[i + 1] : ''); return o; };
window.RDCPath = window.RDCPath || function (h) { return h; };
window.RDCOrd = window.RDCOrd || function (n) { return n === 1 ? '1re' : n + 'e'; };
`);

// ============================================
// PARTIALS ET VERSIONS
// ============================================

const versions = {
    V_SCORING: hash('js/scoring.js'),
    V_APP: hash('js/app.js'),
    V_HEADER: hash('js/header.js'),
    V_ICONS: hash('js/icons.js'),
    V_COMPARE: fs.existsSync(path.join(ROOT, 'js/compare.js')) ? hash('js/compare.js') : '1',
    V_QUIZ: fs.existsSync(path.join(ROOT, 'js/quiz.js')) ? hash('js/quiz.js') : '1',
    V_TELMAITRE: hash('js/tel-maitre.js'),
    V_CSS: '__V_CSS__'
};

// ============================================
// SÉLECTIONS THÉMATIQUES (pages /selections/...)
// ============================================

const SELECTIONS = [
    { slug: 'chiens-pour-appartement', seo: 'Chiens pour appartement : les races qui s’y plaisent', short: 'Chiens pour appartement', icon: 'buildings', state: { logement: 'appart' },
      title: 'Chiens pour appartement : les races qui s’y plaisent vraiment',
      intro: 'Un chien peut être heureux en appartement si ses besoins d’activité sont couverts dehors. Nous avons classé les races selon leur adaptation à un logement sans jardin : calme à l’intérieur, aboiements, taille, besoin d’espace.',
      avoid: 'Les races qui supportent le moins un appartement' },
    { slug: 'chiens-calmes', short: 'Chiens calmes et pantouflards', icon: 'couch', state: { rythme: 1 },
      title: 'Races de chiens calmes et pantouflards',
      intro: 'Vous rêvez d’un compagnon de canapé plutôt que d’un athlète ? Voici les races les moins énergiques, qui se contentent de promenades tranquilles et adorent la sieste.',
      avoid: 'Les races les plus énergiques' },
    { slug: 'chiens-pour-enfants', short: 'Chiens pour enfants', icon: 'baby', state: { enfants: 'jeunes' },
      title: 'Chiens pour enfants : les races les plus douces en famille',
      intro: 'Patience, tolérance aux câlins un peu maladroits, absence d’agressivité : certaines races sont réputées pour leur douceur avec les petits. Aucune race ne dispense de surveiller un enfant avec un chien.',
      avoid: 'Les races à éviter avec de jeunes enfants' },
    { slug: 'chiens-qui-perdent-peu-de-poils', seo: 'Chien qui ne perd pas ses poils : les races pour allergiques', short: 'Chiens qui perdent peu de poils', icon: 'broom', state: { hypo: true },
      title: 'Chiens qui perdent peu de poils : les races conseillées aux personnes allergiques',
      intro: 'Aucun chien n’est vraiment hypoallergénique : l’allergie vient de protéines présentes dans la salive et les squames. Les races à poil qui pousse en continu (caniches, bichons, schnauzers…) perdent très peu de poils et sont souvent mieux tolérées. Passez du temps avec la race avant de vous décider.' },
    { slug: 'chiens-pour-personnes-agees', seo: 'Chiens pour personnes âgées : races calmes et faciles', short: 'Chiens pour personnes âgées', icon: 'armchair', state: { rythme: 2, experience: 'premier', sizes: [1, 2, 3] },
      title: 'Chiens pour personnes âgées : calmes, faciles et pas trop grands',
      intro: 'Pour une retraite paisible, mieux vaut un chien calme, facile à éduquer, de petite ou moyenne taille, qui ne tire pas en laisse. Notre sélection croise ces critères.' },
    { slug: 'chiens-qui-supportent-la-solitude', seo: 'Chiens qui supportent la solitude : les races indépendantes', short: 'Chiens qui supportent la solitude', icon: 'clock', state: { seul: 'long' },
      title: 'Chiens qui supportent la solitude : les races les plus indépendantes',
      intro: 'Aucun chien n’est fait pour rester seul huit heures par jour tous les jours. Certaines races, plus indépendantes, vivent cependant mieux les absences. Pensez aussi au promeneur ou à la garderie.',
      avoid: 'Les races qui vivent le plus mal la solitude' },
    { slug: 'chiens-sportifs', seo: 'Chiens sportifs : les races pour courir et randonner', short: 'Chiens sportifs', icon: 'person-simple-run', state: { rythme: 5 },
      title: 'Chiens sportifs : les meilleures races pour courir et randonner',
      intro: 'Canicross, trail, randonnée, vélo : ces races ont l’endurance et l’envie de vous suivre. Elles demandent en retour une à deux heures d’activité par jour et de la stimulation mentale.' },
    { slug: 'premier-chien', short: 'Pour un premier chien', icon: 'plant', state: { experience: 'premier' },
      title: 'Premier chien : les races les plus faciles à vivre',
      intro: 'Facile à éduquer, bonne humeur, peu de comportements difficiles : ces races pardonnent les erreurs de débutant. Une éducation positive dès l’arrivée du chiot reste indispensable.',
      avoid: 'Les races déconseillées pour un premier chien' },
    { slug: 'chiens-qui-aboient-peu', short: 'Chiens qui aboient peu', icon: 'speaker-simple-slash', state: { discret: true },
      title: 'Chiens qui aboient peu : les races les plus discrètes',
      intro: 'Pour un immeuble ou des voisins proches, certaines races sont nettement plus silencieuses que d’autres. L’éducation et l’activité comptent aussi beaucoup : un chien qui s’ennuie aboie.' },
    { slug: 'races-francaises', short: 'Races françaises', icon: 'flag', state: { france: true },
      title: 'Les races de chiens françaises',
      intro: 'La France compte une cinquantaine de races reconnues : bergers, braques, épagneuls, chiens courants, molosses et chiens de compagnie. Les voici, de la plus inscrite au LOF à la plus rare.' },
    { slug: 'petits-chiens', short: 'Petits chiens', icon: 'dog', state: { sizes: [1, 2] }, all: true,
      title: 'Petits chiens : toutes les races de petite taille',
      intro: 'Moins de 40 cm au garrot : des chiens faciles à emmener partout. Petit ne veut pas dire calme : beaucoup de terriers débordent d’énergie.' },
    { slug: 'chiens-de-taille-moyenne', short: 'Chiens de taille moyenne', icon: 'dog', state: { sizes: [3] }, all: true,
      title: 'Chiens de taille moyenne : toutes les races de 40 à 60 cm',
      intro: 'Entre 40 et 60 cm au garrot, les chiens de taille moyenne sont le compromis le plus courant : assez robustes pour les longues balades, assez compacts pour la voiture et la maison. Bergers, épagneuls, braques, spitz : les tempéraments vont du très calme au très sportif.' },
    { slug: 'grands-chiens', short: 'Grands chiens', icon: 'dog', state: { sizes: [4, 5] }, all: true,
      title: 'Grands chiens : toutes les races de plus de 60 cm',
      intro: 'Plus de 60 cm au garrot : chiens de garde, de troupeau, de trait ou de chasse. Souvent calmes à la maison, ils ont besoin d’espace et d’une éducation précoce, et coûtent plus cher à nourrir et à soigner. Leur espérance de vie est aussi plus courte que celle des petits chiens.' },
    { slug: 'chiens-de-garde', short: 'Chiens de garde', icon: 'shield-check', state: { nocat: true },
      custom: b => ({ pct: Math.round(((b.scores.garde - 1) / 4) * 100), ok: b.scores.garde >= 4 }),
      title: 'Chiens de garde : les races à fort instinct de protection',
      intro: 'Un bon chien de garde prévient plus qu’il n’attaque. Ces races ont un instinct de protection marqué ; elles demandent une socialisation précoce et un maître ferme et juste. Nous excluons les chiens catégorisés.' },
    { slug: 'chiens-qui-supportent-la-chaleur', short: 'Chiens qui supportent la chaleur', icon: 'sun', state: { chaleur: true },
      title: 'Chiens qui supportent la chaleur : les races pour le Sud',
      intro: 'Poil court, museau long, silhouette fine : certaines races encaissent mieux les étés chauds. À l’inverse, les chiens à museau écrasé souffrent vite. Promenades tôt le matin et eau fraîche restent la règle.',
      avoid: 'Les races qui craignent le plus la chaleur' },
    { slug: 'chiens-et-chats', short: 'Chiens qui s’entendent avec les chats', icon: 'cat', state: { chat: true },
      title: 'Chiens qui s’entendent avec les chats',
      intro: 'Les races au faible instinct de chasse cohabitent plus facilement avec un chat, surtout si elles le côtoient dès le plus jeune âge.',
      avoid: 'Les races à éviter avec un chat' },

    // Croisements de deux critères (combo) : mêmes pages, en français seulement, liées depuis leurs sélections parentes
    { combo: true, parents: ['petits-chiens', 'chiens-pour-appartement'], slug: 'petits-chiens-pour-appartement', short: 'Petits chiens pour appartement', icon: 'buildings', state: { logement: 'appart', sizes: [1, 2] },
      title: 'Petits chiens pour appartement : les races qui s’y plaisent',
      intro: 'Un petit gabarit ne suffit pas pour vivre heureux en appartement : certains terriers de poche débordent d’énergie et aboient au moindre bruit. Nous avons croisé la taille (moins de 40 cm au garrot) avec notre note d’adaptation à un logement sans jardin.' },
    { combo: true, parents: ['petits-chiens', 'chiens-qui-perdent-peu-de-poils'], slug: 'petits-chiens-qui-perdent-peu-de-poils', seo: 'Petit chien qui ne perd pas ses poils : les races', short: 'Petits chiens qui perdent peu de poils', icon: 'broom', state: { hypo: true, sizes: [1, 2] }, all: true,
      title: 'Petits chiens qui ne perdent pas leurs poils',
      intro: 'Bichons, caniches, yorkshires, schnauzers nains : beaucoup de petites races ont un poil qui pousse en continu et tombe très peu. La contrepartie est un toilettage régulier. Aucun chien n’est garanti sans allergie : passez du temps avec la race avant de vous décider.' },
    { combo: true, parents: ['petits-chiens', 'chiens-pour-enfants'], slug: 'petits-chiens-pour-enfants', short: 'Petits chiens pour enfants', icon: 'baby', state: { enfants: 'jeunes', sizes: [1, 2] },
      title: 'Petits chiens pour enfants : les races les plus patientes',
      intro: 'Un petit chien n’est pas toujours le meilleur choix avec de jeunes enfants : les plus fragiles supportent mal les gestes brusques. Voici les races de moins de 40 cm les mieux notées pour leur patience en famille. Aucune race ne dispense de surveiller un enfant avec un chien.' },
    { combo: true, parents: ['petits-chiens', 'chiens-calmes'], slug: 'petits-chiens-calmes', short: 'Petits chiens calmes', icon: 'couch', state: { rythme: 1, sizes: [1, 2] },
      title: 'Petits chiens calmes : les races de canapé',
      intro: 'Petit ne veut pas dire calme : la plupart des terriers de petite taille sont de vraies piles. Ces races de moins de 40 cm sont les moins énergiques : de courtes sorties leur suffisent, et elles aiment la sieste.' },
    { combo: true, parents: ['petits-chiens', 'premier-chien'], slug: 'petits-chiens-pour-premier-chien', short: 'Petits chiens pour un premier chien', icon: 'plant', state: { experience: 'premier', sizes: [1, 2] },
      title: 'Premier chien : les petites races les plus faciles',
      intro: 'Pour un premier chien de petite taille, mieux vaut une race facile à éduquer et de bonne composition qu’un caractère bien trempé. Voici les races de moins de 40 cm qui pardonnent le mieux les erreurs de débutant.' },
    { combo: true, parents: ['petits-chiens', 'chiens-sportifs'], slug: 'petits-chiens-sportifs', short: 'Petits chiens sportifs', icon: 'person-simple-run', state: { rythme: 5, sizes: [1, 2] },
      title: 'Petits chiens sportifs : les races pleines d’énergie',
      intro: 'Vous voulez un compagnon de course ou de randonnée qui tienne dans un petit gabarit ? Ces races de moins de 40 cm ont l’énergie et l’endurance pour vous suivre. Elles demandent beaucoup d’activité : sans dépense, elles inventent leurs propres occupations.' },
    { combo: true, parents: ['grands-chiens', 'chiens-calmes'], slug: 'grands-chiens-calmes', short: 'Grands chiens calmes', icon: 'couch', state: { rythme: 2, sizes: [4, 5] },
      title: 'Grands chiens calmes : les géants tranquilles',
      intro: 'Beaucoup de grands chiens sont plus posés à la maison que des races deux fois plus petites. Voici les races de plus de 60 cm au tempérament le plus tranquille. Calme ne veut pas dire sans besoin : il leur faut de la place et des sorties quotidiennes.' },
    { combo: true, parents: ['grands-chiens', 'chiens-pour-enfants'], slug: 'grands-chiens-pour-enfants', short: 'Grands chiens pour enfants', icon: 'baby', state: { enfants: 'jeunes', sizes: [4, 5] },
      title: 'Grands chiens pour enfants : les races de famille',
      intro: 'Patients et tolérants, certains grands chiens sont d’excellents compagnons de famille. Leur poids demande tout de même de la prudence avec les tout-petits, qu’un chien de 40 kg peut bousculer sans le vouloir. Aucune race ne dispense de surveiller un enfant avec un chien.' },
    { combo: true, parents: ['grands-chiens', 'chiens-qui-perdent-peu-de-poils'], slug: 'grands-chiens-qui-perdent-peu-de-poils', seo: 'Grand chien qui ne perd pas ses poils : les races', short: 'Grands chiens qui perdent peu de poils', icon: 'broom', state: { hypo: true, sizes: [4, 5] }, all: true,
      title: 'Grands chiens qui ne perdent pas leurs poils',
      intro: 'Les grandes races qui perdent très peu de poils sont rares : en voici la liste complète. Leur poil pousse en continu et demande un toilettage régulier. Aucun chien n’est garanti sans allergie : passez du temps avec la race avant de vous décider.' },
    { combo: true, parents: ['chiens-de-taille-moyenne', 'chiens-qui-perdent-peu-de-poils'], slug: 'chiens-moyens-qui-perdent-peu-de-poils', seo: 'Chien moyen qui ne perd pas ses poils : les races', short: 'Chiens moyens qui perdent peu de poils', icon: 'broom', state: { hypo: true, sizes: [3] }, all: true,
      title: 'Chiens de taille moyenne qui ne perdent pas leurs poils',
      intro: 'Entre 40 et 60 cm au garrot, plusieurs races perdent très peu de poils : chiens d’eau, schnauzers, certains terriers. Leur poil demande un toilettage régulier. Aucun chien n’est garanti sans allergie : passez du temps avec la race avant de vous décider.' },
    { combo: true, parents: ['chiens-pour-appartement', 'chiens-calmes'], slug: 'chiens-calmes-pour-appartement', short: 'Chiens calmes pour appartement', icon: 'couch', state: { logement: 'appart', rythme: 1 },
      title: 'Chiens calmes pour appartement',
      intro: 'Pour un appartement, le calme à l’intérieur compte plus que la taille. Ces races sont à la fois peu énergiques et à l’aise dans un logement sans jardin. Elles ont tout de même besoin de sortir plusieurs fois par jour.' },
    { combo: true, parents: ['chiens-pour-appartement', 'chiens-qui-supportent-la-solitude'], slug: 'chiens-pour-appartement-qui-restent-seuls', seo: 'Chien d’appartement qui reste seul la journée', short: 'Chiens d’appartement qui restent seuls', icon: 'clock', state: { logement: 'appart', seul: 'long' },
      title: 'Chiens d’appartement qui supportent de rester seuls',
      intro: 'Vous travaillez la journée et vivez en appartement : c’est la situation la plus exigeante pour un chien. Aucun n’est fait pour rester seul huit heures tous les jours. Ces races, plus indépendantes, vivent mieux les absences ; pensez aussi au promeneur ou à la garderie.' },
    { combo: true, parents: ['chiens-pour-appartement', 'chiens-qui-aboient-peu'], slug: 'chiens-pour-appartement-qui-aboient-peu', short: 'Chiens d’appartement qui aboient peu', icon: 'speaker-simple-slash', state: { logement: 'appart', discret: true },
      title: 'Chiens d’appartement qui aboient peu',
      intro: 'En immeuble, les aboiements sont la première source de conflit avec les voisins. Ces races sont à la fois à l’aise en appartement et discrètes. L’éducation et l’activité comptent aussi beaucoup : un chien qui s’ennuie aboie.' },
    { combo: true, parents: ['chiens-pour-enfants', 'chiens-qui-perdent-peu-de-poils'], slug: 'chiens-pour-enfants-qui-perdent-peu-de-poils', short: 'Chiens de famille qui perdent peu de poils', icon: 'broom', state: { enfants: 'jeunes', hypo: true },
      title: 'Chiens de famille qui perdent peu de poils',
      intro: 'Un chien doux avec les enfants et qui ne sème pas ses poils dans toute la maison : ces races réunissent les deux. Leur poil demande un toilettage régulier. Aucun chien n’est garanti sans allergie : passez du temps avec la race avant de vous décider.' },
    { combo: true, parents: ['chiens-pour-enfants', 'chiens-et-chats'], slug: 'chiens-pour-enfants-et-chats', short: 'Chiens pour enfants et chats', icon: 'cat', state: { enfants: 'jeunes', chat: true },
      title: 'Chiens qui s’entendent avec les enfants et les chats',
      intro: 'Une maison avec de jeunes enfants et un chat demande un chien patient, au faible instinct de chasse. Ces races sont bien notées sur les deux points. La cohabitation se passe d’autant mieux que le chien côtoie le chat dès son plus jeune âge.' },
    { combo: true, parents: ['chiens-pour-enfants', 'premier-chien'], slug: 'chiens-de-famille-pour-debutants', short: 'Chiens de famille pour débutants', icon: 'plant', state: { enfants: 'jeunes', experience: 'premier' },
      title: 'Chiens de famille pour débutants : les races faciles avec des enfants',
      seo: 'Chiens de famille pour débutants : les races faciles',
      intro: 'Premier chien et jeunes enfants à la maison : il vous faut une race patiente, facile à éduquer et de bonne composition. Voici celles qui sont bien notées sur les deux points. Une éducation positive dès l’arrivée du chiot reste indispensable.' },
    { combo: true, parents: ['chiens-calmes', 'chiens-qui-supportent-la-solitude'], slug: 'chiens-calmes-qui-restent-seuls', short: 'Chiens calmes qui restent seuls', icon: 'clock', state: { rythme: 2, seul: 'long' },
      title: 'Chiens calmes qui supportent la solitude',
      intro: 'Des journées de travail et un mode de vie tranquille : ces races sont à la fois posées et plus indépendantes que la moyenne. Aucun chien n’est fait pour rester seul huit heures tous les jours ; pensez au promeneur ou à la garderie.' }
];
const BASE_SELECTIONS = SELECTIONS.filter(x => !x.combo);
const COMBOS = SELECTIONS.filter(x => x.combo);

let SELECTION_MEMBERS = null;
let CMP = null;
let GP = null;
function selectionResults(sel) {
    const state = { ...S.emptyState(), ...sel.state };
    if (sel.custom) {
        const list = breeds.filter(b => S.passesHard(b, state)).map(b => ({ breed: b, ...sel.custom(b), reasons: [] }))
            .filter(x => x.ok).sort((a, c) => c.pct - a.pct || (c.breed.lof?.['2025'] ?? 0) - (a.breed.lof?.['2025'] ?? 0));
        return { top: list.slice(0, 24), avoid: [], state };
    }
    const { results, criteria } = S.rank(breeds, { ...state, classerSeulement: true });
    const top = criteria.length ? results.filter(r => r.pct >= 70) : results;
    const avoid = criteria.length && sel.avoid ? results.slice().reverse().filter(r => r.pct <= 40).slice(0, 6) : [];
    return { top: sel.all ? top : top.slice(0, 24), total: top.length, avoid, state };
}

// ============================================
// TEMPLATES DE PAGES
// ============================================

function fill(tpl, vars) {
    let html = tpl
        .replace('<!-- @head -->', read('templates/partials/head.html'))
        .replace('<!-- @footer -->', read('templates/partials/footer.html'));
    for (const [k, v] of Object.entries(vars)) html = html.split(`{{${k}}}`).join(v);
    // {{icon:nom|classes}} dans les modèles
    return html.replace(/\{\{icon:([a-z0-9-]+)(?:\|([^}]*))?\}\}/g, (m, name, cls) => icon(name, cls || undefined));
}

const commonVars = {
    COUNT: String(COUNT),
    UPDATED: DATE_FR,
    SELECTION_LINKS: BASE_SELECTIONS.slice(0, 7).map(s => `                        <li><a href="/selections/${s.slug}" class="inline-block py-1.5 hover:text-white">${esc(s.short)}</a></li>`).join('\n'),
    POPULAR_LINKS: popular.slice(0, 7).map(b => `                        <li><a href="/races/${b.slug}" class="inline-block py-1.5 hover:text-white">${esc(b.name_fr)}</a></li>`).join('\n'),
    ...versions
};

// Image de partage par défaut (celle de l'accueil) pour les pages sans photo propre :
// sans og:image, un lien partagé s'affiche sans visuel.
const OG_DEFAUT = `${SITE_URL}/images/breeds/bouledogue-francais.jpg`;

function headMeta({ title, description, url, image, type = 'website' }) {
    return `    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}">
    <link rel="canonical" href="${url}">
    <meta property="og:type" content="${type}">
    <meta property="og:title" content="${esc(title)}">
    <meta property="og:description" content="${esc(description)}">
    <meta property="og:url" content="${url}">
    <meta property="og:image" content="${image || OG_DEFAUT}">
    <meta property="og:locale" content="fr_FR">
    <meta property="og:site_name" content="Race de Chien">
    <meta name="twitter:card" content="summary_large_image">`;
}

function page({ head, body, scripts = '' }) {
    return fill(`<!DOCTYPE html>
<html lang="fr">
<head>
<!-- @head -->
${head}
</head>
<body class="bg-slate-50 font-sans antialiased text-slate-800">
    <div class="site-header"></div>
    <div class="h-[68px]" aria-hidden="true"></div>
${body}
<!-- @footer -->
${scripts}
    <script src="/js/header.js?v={{V_HEADER}}" defer></script>
</body>
</html>
`, commonVars);
}

// ============================================
// FICHE RACE
// ============================================

// Titre de fiche : le plus complet qui tient dans les 60 caractères affichés par Google
// avecPrix : la fiche affiche un prix relevé (data/prix-annonces.json), le titre l'annonce.
function breedTitle(n, avecPrix = false) {
    const names = [n, n.replace(/\s*\([^)]*\)/, '')];
    for (const x of names) {
        const t = [...(avecPrix ? [`${x} : caractère, prix, santé et entretien`, `${x} : caractère, prix et santé`] : []),
            `${x} : caractère, éducation, santé et entretien`, `${x} : caractère, santé et entretien`, `${x} : caractère et santé`].find(t => t.length <= 60);
        if (t) return t;
    }
    return n;
}

// Questions fréquentes, réponses tirées des notes et mesures de la race
function faq(b) {
    const s = b.scores, p = b.physical || {}, n = b.name_fr, N = Le(n);
    const w = k => SCORE_META[k].words[s[k] - 1].toLowerCase();
    const out = [];
    const h = range(p.height_cm?.min, p.height_cm?.max, 'cm'), kg = range(p.weight_kg?.min, p.weight_kg?.max, 'kg');
    if (h || kg) out.push([`Quelle taille et quel poids pour ${le(n)} ?`, `${esc(N)} mesure ${h ? `${h} au garrot` : ''}${h && kg ? ' pour ' : ''}${kg}. C’est un chien ${{ toy: 'de très petite taille', small: 'de petite taille', medium: 'de taille moyenne', large: 'de grande taille', giant: 'de taille géante' }[p.size_category] || 'de taille moyenne'}.`]);
    const poils = [`Sa perte de poils est ${w('perte_poils')} et l’entretien de son poil est ${w('entretien_pelage')}.`];
    if (b.hypoallergenic) poils.push('Il fait partie des races qui perdent très peu de poils, souvent mieux tolérées par les personnes allergiques, sans garantie : passez du temps avec la race avant de vous décider.');
    // Un poil facile à entretenir mais qui tombe beaucoup : une fois par semaine, sauf pendant les mues
    else if (s.perte_poils >= 4) poils.push(s.entretien_pelage <= 2
        ? 'Un brossage par semaine suffit le reste de l’année, mais passez à un brossage quotidien pendant les mues de printemps et d’automne.'
        : 'Prévoyez un brossage plusieurs fois par semaine, et davantage pendant les mues de printemps et d’automne.');
    if (s.entretien_pelage >= 4) poils.push('Son poil demande un toilettage régulier, parfois chez un professionnel.');
    out.push([`${N} perd-il beaucoup de poils ?`, esc(poils.join(' '))]);
    const appart = {
        5: 'Oui, très bien : calme à l’intérieur, il s’adapte parfaitement à un appartement.',
        4: 'Oui, s’il sort plusieurs fois par jour : il s’adapte bien à un logement sans jardin.',
        3: 'C’est possible, à condition de lui offrir de vraies sorties chaque jour ; un jardin reste un plus.',
        2: 'C’est difficile : il a besoin d’espace et d’activité, un logement avec jardin lui convient mieux.',
        1: 'Ce n’est pas recommandé : il lui faut de l’espace, idéalement une maison avec jardin.'
    }[s.appartement];
    out.push([`${N} peut-il vivre en appartement ?`, esc(appart + (s.aboiements >= 4 ? ' Attention au voisinage : il aboie volontiers.' : ''))]);
    if (s.exercice_min_jour) out.push([`Combien de temps faut-il promener ${le(n)} ?`, esc(`Comptez environ ${s.exercice_min_jour} minutes d’activité par jour, pour une énergie ${w('energie')}.${s.energie >= 4 ? ' Ajoutez des jeux et des exercices d’éducation pour occuper aussi sa tête.' : ''}`)]);
    const kids = {
        5: 'Oui : patient et doux, c’est un excellent chien de famille, même avec de jeunes enfants.',
        4: 'Oui, il s’entend bien avec les enfants qui le respectent.',
        3: 'Correctement, plutôt avec des enfants assez grands pour respecter ses limites.',
        2: 'Avec prudence : il tolère mal l’agitation des jeunes enfants.',
        1: 'Il est déconseillé avec de jeunes enfants.'
    }[s.enfants];
    out.push([`${N} est-il adapté aux enfants ?`, esc(kids + ' Ne laissez jamais un jeune enfant seul avec un chien, quelle que soit sa race.')]);
    const life = range(p.life_span_years?.min, p.life_span_years?.max, 'ans');
    const lcFirst = x => (/^[A-ZÀ-Ý][a-zà-ÿ]/.test(x) ? x[0].toLowerCase() + x.slice(1) : x);
    const issues = (b.health?.common_issues || []).slice(0, 2).map(x => lcFirst(x.split(/ \(|, /)[0]));
    if (life) out.push([`Quelle est l’espérance de vie ${/^[AEIOUYÉÈÊÂÎÔ]/i.test(n) ? 'de l’' : 'du '}${n} ?`, esc(`Elle est de ${life}, pour une robustesse ${w('robustesse')}.${issues.length ? ` Les problèmes de santé à surveiller en priorité : ${issues.join(' et ')}.` : ''}`)]);
    if (b.legal_category) out.push([`${N} est-il un chien catégorisé ?`, `${esc(LAW[b.legal_category])} <a href="/chiens-categorises" class="font-semibold text-primary-700 underline">Tout sur les chiens catégorisés</a>.`]);
    return out;
}

// Frais d'adoption affichés par la SPA (page « Participation financière », relevés le 16/11/2026, mêmes montants que le guide du budget)
const SPA = { chien: 275, chiot: 365 };

// Questions fréquentes des fiches françaises : chaque réponse croise plusieurs notes, au lieu d'en répéter une
function faqFr(b) {
    const s = b.scores, p = b.physical || {}, n = b.name_fr, N = Le(n);
    const w = k => SCORE_META[k].words[s[k] - 1].toLowerCase();
    const de = /^[AEIOUYÉÈÊÂÎÔ]/i.test(n) ? `de l’${n}` : `du ${n}`;
    const out = [];
    const j = (...x) => esc(x.filter(Boolean).join(' '));
    const h = range(p.height_cm?.min, p.height_cm?.max, 'cm'), kg = range(p.weight_kg?.min, p.weight_kg?.max, 'kg');
    const sizeTxt = { toy: 'de très petite taille', small: 'de petite taille', medium: 'de taille moyenne', large: 'de grande taille', giant: 'de taille géante' }[p.size_category] || 'de taille moyenne';
    if (h || kg) out.push([`Quelle taille et quel poids pour ${le(n)} ?`, j(`${N} mesure ${h ? `${h} au garrot` : ''}${h && kg ? ' pour ' : ''}${kg}. C’est un chien ${sizeTxt}.`)]);

    // Famille : enfants, autres chiens, chats, visiteurs
    const kids = ['Non : il est déconseillé avec de jeunes enfants.', 'Ce n’est pas son point fort : il tolère mal l’agitation des jeunes enfants.', 'Plutôt avec des enfants déjà grands, qui respectent ses limites.',
        'Oui, avec des enfants qui le respectent.', 'Oui : patient et doux, il est à l’aise même avec de jeunes enfants.'][s.enfants - 1];
    const autres = s.chiens >= 4 && s.chats >= 4 ? 'Il s’entend bien avec les autres chiens comme avec les chats.'
        : s.chiens >= 4 && s.chats <= 2 ? 'Il s’entend bien avec les autres chiens, mais son instinct le pousse à poursuivre les chats.'
        : s.chiens <= 2 && s.chats >= 4 ? 'Il accepte les chats, mais cohabite mal avec d’autres chiens.'
        : s.chiens <= 2 && s.chats <= 2 ? 'Il vit mieux en animal unique : la cohabitation avec un autre chien ou un chat est difficile.'
        : s.chiens >= 4 ? 'Il s’entend bien avec les autres chiens.' : s.chats >= 4 ? 'Il cohabite bien avec un chat.'
        : s.chiens <= 2 ? 'Il cohabite mal avec d’autres chiens.' : s.chats <= 2 ? 'Son instinct le pousse à poursuivre les chats.' : '';
    const visites = s.inconnus >= 4 ? 'Il accueille volontiers les visiteurs.' : s.inconnus <= 2 ? 'Il reste méfiant avec les inconnus : habituez-le tôt aux visites.' : '';
    out.push([`${N} est-il un bon chien de famille ?`, j(kids, autres, visites, 'Ne laissez jamais un jeune enfant seul avec un chien, quelle que soit sa race.')]);

    // Solitude : note, besoin de dépense, aboiements
    const seul = ['Très mal : il a besoin de présence presque toute la journée.', 'Mal : très attaché à son maître, il vit mal les longues absences.', 'Quelques heures, pas davantage : au-delà, il s’ennuie.',
        'Plutôt bien : il supporte quelques heures seul sans en souffrir.', 'Oui, mieux que la plupart des races : indépendant, il supporte bien une demi-journée d’absence.'][s.solitude - 1];
    out.push([`${N} peut-il rester seul la journée ?`, j(seul,
        s.energie >= 4 && s.exercice_min_jour ? `Avant une absence, une vraie sortie est indispensable : il a besoin d’environ ${s.exercice_min_jour} minutes d’activité par jour.` : '',
        s.aboiements >= 4 ? 'Seul, il peut donner de la voix : à anticiper si vous avez des voisins.' : '',
        'Aucun chien n’est fait pour rester seul huit heures tous les jours.')]);

    // Éducation : facilité, premier chien, rappel
    const edu = ['Non : c’est une race réservée aux maîtres expérimentés.', 'Non : indépendant ou têtu, il demande de la patience et de l’expérience.', 'Moyennement : il apprend, mais demande de la constance.',
        'Oui : il apprend bien avec une éducation régulière et positive.', 'Oui, très : il comprend vite et aime travailler avec son maître.'][s.education - 1];
    const premier = s.premier_chien >= 4 ? 'Il convient à un premier chien.' : s.premier_chien <= 2 ? 'Il est déconseillé pour un premier chien.' : 'Pour un premier chien, c’est possible en se faisant accompagner par un éducateur.';
    const rappel = s.instinct_chasse >= 4 && s.fugue >= 4 ? 'Le rappel est le point à travailler en priorité : son instinct de chasse est fort et il s’éloigne facilement.'
        : s.instinct_chasse >= 4 ? 'Travaillez le rappel tôt : son instinct de chasse est fort.' : s.fugue >= 4 ? 'Travaillez le rappel tôt : il a tendance à s’éloigner.'
        : s.instinct_chasse <= 2 && s.fugue <= 2 ? 'En balade, il reste volontiers près de vous.' : '';
    out.push([`${N} est-il facile à éduquer ?`, j(edu, premier, rappel)]);

    // Aboiements : note, garde
    const voix = ['Très peu : c’est l’une des races les plus silencieuses.', 'Peu : il n’aboie que lorsqu’il a une raison.', 'Modérément : il donne de la voix pour prévenir ou quand il s’ennuie.',
        'Oui, volontiers : il prévient au moindre bruit.', 'Oui, beaucoup : c’est une race très bavarde.'][s.aboiements - 1];
    out.push([`${N} aboie-t-il beaucoup ?`, j(voix, s.garde >= 4 ? `Son instinct de garde est ${w('garde')} : il signale toute arrivée.` : '',
        s.aboiements >= 3 ? 'Un chien assez dépensé et occupé aboie moins : c’est le premier levier.' : '')]);

    // Appartement : note, activité, gabarit, voisinage
    const appart = ['Ce n’est pas recommandé : il lui faut de l’espace, idéalement une maison avec jardin.', 'C’est difficile : il a besoin d’espace et d’activité, un logement avec jardin lui convient mieux.',
        'C’est possible, à condition de lui offrir de vraies sorties chaque jour ; un jardin reste un plus.', 'Oui, s’il sort plusieurs fois par jour : il s’adapte bien à un logement sans jardin.',
        'Oui, très bien : calme à l’intérieur, il s’adapte parfaitement à un appartement.'][s.appartement - 1];
    out.push([`${N} peut-il vivre en appartement ?`, j(appart,
        s.exercice_min_jour ? `Comptez environ ${s.exercice_min_jour} minutes d’activité par jour.` : '',
        s.appartement >= 3 && ['large', 'giant'].includes(p.size_category) ? 'Son gabarit demande tout de même de la place pour circuler.' : '',
        s.appartement >= 3 && s.aboiements >= 4 ? 'Attention au voisinage : il aboie volontiers.' : '')]);

    // Poils
    const poils = [`Sa perte de poils est ${w('perte_poils')} et l’entretien de son poil est ${w('entretien_pelage')}.`];
    if (b.hypoallergenic) poils.push('Il fait partie des races qui perdent très peu de poils, souvent mieux tolérées par les personnes allergiques, sans garantie : passez du temps avec la race avant de vous décider.');
    else if (s.perte_poils >= 4) poils.push(s.entretien_pelage <= 2
        ? 'Un brossage par semaine suffit le reste de l’année, mais passez à un brossage quotidien pendant les mues de printemps et d’automne.'
        : 'Prévoyez un brossage plusieurs fois par semaine, et davantage pendant les mues de printemps et d’automne.');
    if (s.entretien_pelage >= 4) poils.push('Son poil demande un toilettage régulier, parfois chez un professionnel.');
    out.push([`${N} perd-il beaucoup de poils ?`, j(...poils)]);

    // Climat
    const ADV = ['très mal', 'mal', 'moyennement', 'bien', 'très bien'];
    const climat = s.chaleur === s.froid ? `Il supporte ${ADV[s.chaleur - 1]} la chaleur comme le froid.` : `Il supporte ${ADV[s.chaleur - 1]} la chaleur et ${ADV[s.froid - 1]} le froid.`;
    out.push([`${N} supporte-t-il la chaleur et le froid ?`, j(climat,
        s.chaleur <= 2 ? 'En été, sortez-le tôt le matin et tard le soir, et ne le laissez jamais dans une voiture.' : '',
        s.froid <= 2 ? 'En hiver, écourtez les sorties par temps froid et humide.' : '')]);

    // Santé et longévité
    const life = range(p.life_span_years?.min, p.life_span_years?.max, 'ans');
    const lcFirst = x => (/^[A-ZÀ-Ý][a-zà-ÿ]/.test(x) ? x[0].toLowerCase() + x.slice(1) : x);
    const issues = (b.health?.common_issues || []).slice(0, 2).map(x => lcFirst(x.split(/ \(|, /)[0]));
    if (life) out.push([`Quelle est l’espérance de vie ${de} ?`, j(`Elle est de ${life}. Sa robustesse est ${w('robustesse')}.`, issues.length ? `Les problèmes de santé à surveiller en priorité : ${issues.join(' ; ')}.` : '')]);

    // Prix : les prix sont libres, on ne donne que ce qui se vérifie (la vente d'un chien de 1re catégorie est interdite)
    if (b.legal_category !== '1') {
        const rare = b.fci?.recognized === false ? 'La race n’est pas reconnue par la FCI : aucun chiot ne peut être inscrit au LOF en France, et les élevages y sont très rares.'
            : b.lof?.['2025'] ? (b.lof['2025'] < 300 ? `La race est peu répandue en France (${fmtInt(b.lof['2025'])} chiots inscrits au LOF en 2025) : les élevages sont peu nombreux.` : `${fmtInt(b.lof['2025'])} chiots ont été inscrits au LOF en 2025.`)
            : 'Aucun chiot n’a été inscrit au LOF en 2025 : la race est très rare en France.';
        out.push([`Combien coûte ${le(n)} ?`, `${j(`Les prix sont libres : chaque éleveur fixe le sien, selon la lignée et l’inscription au LOF, et aucun organisme ne publie de prix moyen.`, prixPhrase(b.slug), rare,
            `Demandez ce que le prix comprend : l’identification et un certificat vétérinaire doivent vous être remis. En refuge, la SPA demande ${SPA.chien} € pour un chien et ${SPA.chiot} € pour un chiot de moins de 6 mois.`)} <a href="/guides/combien-coute-un-chien" class="font-semibold text-primary-700 underline">Le budget d’un chien, poste par poste</a>.`]);
    }
    if (b.legal_category) out.push([`${N} est-il un chien catégorisé ?`, `${esc(LAW[b.legal_category])} <a href="/chiens-categorises" class="font-semibold text-primary-700 underline">Tout sur les chiens catégorisés</a>.`]);
    return out;
}

// Section « Vivre avec un … » (data/guides.json) : en français seulement, write() la retire des versions traduites
function guideHtml(b) {
    const g = GUIDES[b.slug];
    if (!g) return '';
    const part = (id, h, txt) => `
                        <h3 id="${id}" class="mt-6 text-lg font-bold text-slate-900">${h}</h3>
                        <p class="mt-2 leading-relaxed text-slate-700">${esc(txt)}</p>`;
    return `<!--guide-->
                    <section aria-labelledby="vivre">
                        <h2 id="vivre" class="text-2xl font-bold text-slate-900">Vivre avec un ${esc(b.name_fr)}</h2>${part('quotidien', 'Au quotidien', g.quotidien)}${part('education', 'Éducation', g.education)}${part('activite', 'Activité et dépense', g.activite)}${part('soins', 'Alimentation et soins', g.soins)}
                        <h3 id="avant-adopter" class="mt-6 text-lg font-bold text-slate-900">Avant d’adopter</h3>
                        <ul class="mt-3 space-y-2">${g.vigilance.map(x => `<li class="flex gap-2 text-slate-700">${icon('warning-circle', 'mt-1 h-4 w-4 shrink-0 text-amber-700')}<span>${esc(x)}</span></li>`).join('')}</ul>
                    </section>
<!--/guide-->`;
}

// Fiches approfondies (data/approfondis.json) : mâle ou femelle, robes, croissance, stérilisation, avec leurs sources ; français seulement
const APPROFONDIS = fs.existsSync(path.join(ROOT, 'data/approfondis.json')) ? JSON.parse(read('data/approfondis.json')) : {};
// Standards FCI lus le 30/12/2026 : numéro → fichier et date du standard en vigueur
const FCI_STD = { 5: ['005g08-en', '08/09/2026'], 44: ['044g01-fr', '01/08/2023'], 45: ['045g02-fr', '25/03/2003'], 86: ['086g03-en', '08/09/2026'],
    111: ['111g08-en', '08/09/2026'], 113: ['113g01-fr', '04/11/2008'], 122: ['122g08-en', '08/09/2026'], 148: ['148g04-fr', '25/05/2021'],
    342: ['342g01-fr', '26/03/2009'], 345: ['345g03-fr', '08/10/2012'] };
const APPRO_SOURCES = {
    hart: ['Hart et coll., Frontiers in Veterinary Science, 2020 : âge de stérilisation chez 35 races (en anglais)', 'https://doi.org/10.3389/fvets.2020.00388'],
    mix: ['Hart et coll., Frontiers in Veterinary Science, 2020 : âge de stérilisation chez les chiens croisés, par poids (en anglais)', 'https://doi.org/10.3389/fvets.2020.00472'],
    rc: ['Royal Canin (fabricant d’aliments) : quand un chiot devient-il adulte ?', 'https://www.royalcanin.com/ch/fr-ch/dogs/puppy/when-does-my-puppy-become-an-adult-dog']
};
function approSource(k) {
    if (!k.startsWith('fci:')) return APPRO_SOURCES[k];
    const n = k.slice(4), [f, d] = FCI_STD[n];
    return [`Standard FCI n° ${n}, en vigueur depuis le ${d}${f.endsWith('-en') ? ' (en anglais)' : ''}`, `https://www.fci.be/Nomenclature/Standards/${f}.pdf`];
}
function approfondiHtml(b) {
    const a = APPROFONDIS[b.slug];
    if (!a) return '';
    const n = esc(b.name_fr.replace(/\s*\([^)]*\)/, ''));
    const h3 = (id, t) => `
                        <h3 id="${id}" class="mt-6 text-lg font-bold text-slate-900">${t}</h3>`;
    const p = t => `
                        <p class="mt-2 leading-relaxed text-slate-700">${esc(t)}</p>`;
    return `
<!--guide-->
                    <section aria-labelledby="choisir">
                        <h2 id="choisir" class="text-2xl font-bold text-slate-900">Bien choisir son ${n}</h2>${h3('male-femelle', 'Mâle ou femelle : les différences')}
                        <div class="mt-3 overflow-hidden rounded-2xl border border-slate-200 bg-white"><table class="w-full border-collapse text-sm">
                            <caption class="sr-only">${n} : mesures du mâle et de la femelle selon le standard</caption>
                            <thead><tr class="text-left text-slate-600"><th scope="col" class="px-3 py-2.5 font-semibold">Mesure</th><th scope="col" class="px-3 py-2.5 font-semibold">Mâle</th><th scope="col" class="px-3 py-2.5 font-semibold">Femelle</th></tr></thead>
                            <tbody>${a.tailles.map(([m, x, y]) => `<tr class="border-t border-slate-200"><th scope="row" class="px-3 py-2.5 text-left font-semibold text-slate-900">${esc(m)}</th><td class="px-3 py-2.5 text-slate-700">${esc(x)}</td><td class="px-3 py-2.5 text-slate-700">${esc(y)}</td></tr>`).join('')}</tbody>
                        </table></div>${p(a.taille_note)}${h3('robes', 'Robes et couleurs')}
                        <ul class="mt-3 list-disc space-y-1 pl-5 text-slate-700">${a.robes.map(r => `<li>${esc(r)}</li>`).join('')}</ul>${p(a.robes_note)}${h3('croissance', 'La croissance du chiot')}${p(a.croissance)}${h3('sterilisation', 'Stérilisation : à quel âge ?')}${p(a.sterilisation)}
                        <p class="mt-6 text-sm font-semibold text-slate-900">Sources</p>
                        <ul class="mt-2 space-y-1 text-sm text-slate-600">${a.sources.map(approSource).map(([t, u]) => `<li><a href="${u}" rel="noopener" class="text-primary-700 underline">${esc(t)}</a></li>`).join('')}</ul>
                    </section>
<!--/guide-->`;
}

// Conseils d'entretien tirés des notes, pour les fiches qui n'ont pas encore leur section « Vivre avec… » écrite à la main
const BRUSH = ['Un coup de brosse de temps en temps suffit.', 'Un brossage par semaine suffit en temps normal.', 'Comptez deux à trois brossages par semaine.',
    'Son poil demande un brossage presque quotidien et un toilettage régulier.', 'Son poil demande un brossage quotidien et des passages réguliers chez le toiletteur.'];
function coatAdvice(b) {
    const s = b.scores, out = [BRUSH[s.entretien_pelage - 1]];
    if (b.hypoallergenic || s.perte_poils <= 1) out.push('Il perd très peu de poils, ce qui limite le ménage.');
    else if (s.perte_poils >= 4) out.push('Pendant les mues de printemps et d’automne, il perd beaucoup de poils : brossez-le alors tous les jours.');
    if (s.bave >= 4) out.push('Il bave souvent : gardez un chiffon à portée de main.');
    if (s.chaleur <= 2) out.push('Il craint la chaleur : en été, sortez-le aux heures fraîches.');
    return out.join(' ');
}

// legacy : ancienne description, gardée pour les versions traduites (une par fiche dans leurs dictionnaires)
function breedPage(b, legacy = false) {
    const url = `${SITE_URL}/races/${b.slug}`;
    const s = b.scores;
    const p = b.physical || {};
    const who = forWho(b);
    const sims = similar(b);
    const groupLabel = b.fci?.group ? S.FCI_GROUPS[b.fci.group] : null;
    const gUrl = groupUrl(b.fci?.group);
    const word = k => SCORE_META[k].words[s[k] - 1].toLowerCase();
    const avecPrix = !legacy && !!PRIX.races[b.slug];
    const title = breedTitle(b.name_fr, avecPrix);
    const size = [range(p.height_cm?.min, p.height_cm?.max, 'cm'), range(p.weight_kg?.min, p.weight_kg?.max, 'kg')].filter(Boolean).join(', ');
    const SIZE_DESC = { toy: 'très petit chien', small: 'petit chien', medium: 'chien de taille moyenne', large: 'grand chien', giant: 'très grand chien' };
    // La phrase la plus complète qui tient dans les 158 caractères affichés par Google, sans jamais couper un mot
    const descBase = `${b.name_fr} : ${SIZE_DESC[p.size_category] || 'chien'}${size ? ` (${size})` : ''}${b.origin ? `, origine : ${b.origin}` : ''}. Énergie ${word('energie')}, ${word('enfants')} avec les enfants.`;
    const description = legacy
        ? clip(`${b.name_fr}, ${SIZE_WORD[p.size_category] || ''} chien ${fromOrigin(b.origin)}${size ? ` (${size})` : ''}. Énergie ${word('energie')}, ${word('enfants')} avec les enfants. Caractère, santé, entretien et 20 notes.`)
        : (() => {
            // Taille, poids et espérance de vie en tête : ce sont des recherches fréquentes (« poids du… », « espérance de vie… »).
            // On garde la variante la plus complète qui tient en 155 caractères, pour ne jamais finir sur « … ».
            const vie = range(p.life_span_years?.min, p.life_span_years?.max, 'ans');
            const tete = `${b.name_fr} : ${SIZE_DESC[p.size_category] || 'chien'}${size ? ` (${size})` : ''}${vie ? `, espérance de vie de ${vie}` : ''}.`;
            const notes = `Énergie ${word('energie')}, ${word('enfants')} avec les enfants.`;
            const fin = avecPrix ? 'Caractère, prix, santé et entretien.' : 'Caractère, santé et entretien.';
            const origine = b.origin ? `Origine : ${b.origin}.` : '';
            return clip([`${tete} ${origine} ${notes} ${fin}`, `${tete} ${notes} ${fin}`, `${tete} ${origine} ${notes}`, `${tete} ${notes}`, tete].map(t => t.replace(/\s+/g, ' ')).find(t => t.length <= 155) || descBase);
        })();
    const img = b.image ? `${SITE_URL}/${b.image.url}` : null;
    const ld = [{
        '@context': 'https://schema.org', '@type': 'Article', headline: `${b.name_fr} : fiche complète de la race`, description,
        image: img || undefined, author: { '@type': 'Organization', name: 'Race de Chien', ...(legacy ? {} : { url: `${SITE_URL}/methode` }) },
        publisher: { '@type': 'Organization', name: 'Race de Chien', url: SITE_URL }, mainEntityOfPage: url,
        datePublished: '2026-02-28', dateModified: DATE
    }, {
        '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Races de chiens', item: SITE_URL + '/' },
            ...(gUrl ? [{ '@type': 'ListItem', position: 2, name: groupLabel, item: SITE_URL + gUrl }] : []),
            { '@type': 'ListItem', position: gUrl ? 3 : 2, name: b.name_fr, item: url }
        ]
    }];
    if (!legacy) ld.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqFr(b).map(([q, a]) => ({ '@type': 'Question', name: q,
        acceptedAnswer: { '@type': 'Answer', text: a.replace(/<[^>]+>/g, '').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"') } })) });

    const badges = [];
    if (b.lofRank) badges.push(`<span class="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">${ordinal(b.lofRank)} race en France · ${fmtInt(b.lof['2025'])} chiots LOF en 2025</span>`);
    if (b.legal_category) badges.push(`<span class="rounded-md bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700">Chien de ${b.legal_category === '1' ? '1re' : '2e'} catégorie</span>`);
    if (b.hypoallergenic) badges.push('<span class="rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">Perd très peu de poils</span>');
    if (b.fci?.recognized === false) badges.push('<span class="rounded-md bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">Race non reconnue par la FCI</span>');
    if (b.fci?.scc_only) badges.push('<span class="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">Reconnue par la SCC, pas encore par la FCI</span>');
    if (b.fci?.provisional) badges.push('<span class="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">Reconnue à titre provisoire (FCI)</span>');

    const facts = [
        ['Taille au garrot', range(p.height_cm?.min, p.height_cm?.max, 'cm')],
        ['Poids', range(p.weight_kg?.min, p.weight_kg?.max, 'kg')],
        ['Espérance de vie', range(p.life_span_years?.min, p.life_span_years?.max, 'ans')],
        ['Activité par jour', `${s.exercice_min_jour} minutes`],
        ['Origine', b.origin],
        ['Groupe FCI', groupLabel ? `${b.fci.group} · ${groupLabel}` : (b.fci?.recognized === false ? 'Non reconnue' : b.breed_group)],
        // Prix relevé dans les annonces (fiches françaises seulement, détail dans la FAQ et le guide du budget)
        ['Prix relevé, chiot LOF', !legacy && PRIX.races[b.slug] ? `${euros(PRIX.races[b.slug].mediane)} en médiane` : '']
    ].filter(([, v]) => v);

    const coat = b.coat || {};
    const issues = b.health?.common_issues || [];
    const traits = b.temperament?.traits || [];
    const inSelections = BASE_SELECTIONS.filter(x => SELECTION_MEMBERS[x.slug].has(b.slug));
    const duels = CMP.linksFor(b);
    // Versions traduites : l'ancienne FAQ, dont chaque phrase a sa traduction
    const faqs = legacy ? faq(b) : faqFr(b);
    const shortName = x => x.name_fr.replace(/\s*\([^)]*\)/g, '');

    const body = `
    <main class="max-w-6xl mx-auto px-4 sm:px-6 pb-16">
        <nav class="pt-6 pb-4 text-sm text-slate-500" aria-label="Fil d'Ariane">
            <a href="/" class="hover:text-primary-600">Races de chiens</a>
            ${gUrl ? `<span class="mx-1.5" aria-hidden="true">›</span><a href="${gUrl}" class="hover:text-primary-600">${esc(groupLabel)}</a>` : ''}
            <span class="mx-1.5" aria-hidden="true">›</span><span class="text-slate-800" aria-current="page">${esc(b.name_fr)}</span>
        </nav>

        <article>
            <header class="grid gap-6 overflow-hidden rounded-3xl border border-slate-200 bg-white lg:grid-cols-[1.15fr_1fr]">
                <div class="relative aspect-[4/3] bg-slate-100 sm:aspect-[16/9] lg:aspect-auto lg:min-h-[420px]">
                    ${picture(b, 'absolute inset-0 h-full w-full object-cover', { eager: true, big: true, sizes: SIZES_HERO, alt: `${b.name_fr}, chien de race` })}
                </div>
                <div class="flex flex-col justify-center p-6 lg:py-10 lg:pr-10">
                               <h1 class="display">${esc(b.name_fr)}</h1>
                    ${(b.name_alt || []).length ? `<p class="mt-1 text-sm text-slate-500">Aussi appelé ${b.name_alt.map(esc).join(', ')}</p>` : ''}
                    ${badges.length ? `<div class="mt-4 flex flex-wrap gap-2">${badges.join('')}</div>` : ''}
                    <dl class="mt-6 grid grid-cols-2 gap-x-6 gap-y-4">
                        ${facts.map(([k, v]) => `<div><dt class="text-[13px] text-slate-500">${k}</dt><dd class="mt-0.5 font-semibold text-slate-900">${esc(v)}</dd></div>`).join('')}
                    </dl>
                    <div class="mt-6 flex flex-wrap gap-2">
                        <a href="/quel-chien-choisir?race=${b.slug}" class="rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">Est-il fait pour moi ?</a>
                        <button type="button" data-compare-one="${b.slug}" aria-pressed="false" class="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-800 hover:border-primary-300 aria-pressed:border-primary-600 aria-pressed:bg-primary-50 aria-pressed:text-primary-800"><span data-off class="inline-flex items-center gap-2">${icon('plus', 'h-[18px] w-[18px]')}Comparer</span><span data-on hidden class="inline-flex items-center gap-2">${icon('check', 'h-[18px] w-[18px]')}Dans la comparaison</span></button>
                    </div>
                </div>
            </header>

            ${b.legal_category ? `<div class="mt-6 rounded-2xl border border-red-200 bg-red-50 p-5 text-sm leading-relaxed text-red-900"><p class="font-bold">Ce que dit la loi</p><p class="mt-1">${LAW[b.legal_category]}</p><p class="mt-2"><a class="underline" href="https://www.service-public.gouv.fr/particuliers/vosdroits/F1839" target="_blank" rel="noopener">Les règles complètes sur service-public.gouv.fr</a></p></div>` : ''}
            ${b.fci?.recognized === false ? `<div class="mt-6 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm leading-relaxed text-amber-900">Cette race n’est pas reconnue par la Fédération cynologique internationale : aucun chiot ne peut être inscrit au LOF en France, et elle y est très rare. Les informations ci-dessous viennent des clubs étrangers qui la suivent.</div>` : ''}

            <div class="mt-8 grid gap-8 lg:grid-cols-[minmax(0,1fr)_340px]">
                <div class="min-w-0 space-y-10">
                    <section aria-labelledby="pour-qui">
                        <h2 id="pour-qui" class="text-2xl font-bold text-slate-900">Pour qui ?</h2>
                        <div class="mt-4 grid items-start gap-4 sm:grid-cols-2">
                            <div class="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-5">
                                <p class="font-bold text-emerald-900">Idéal pour</p>
                                <ul class="mt-2 space-y-1.5 text-sm text-emerald-800">${(who.yes.length ? who.yes : ['un maître qui connaît bien la race']).map(x => `<li class="flex gap-2">${icon('check', 'mt-0.5 h-4 w-4 shrink-0 text-emerald-700')}<span>${esc(x)}</span></li>`).join('')}</ul>
                            </div>
                            <div class="rounded-2xl border border-amber-200 bg-amber-50/60 p-5">
                                <p class="font-bold text-amber-900">Moins adapté pour</p>
                                <ul class="mt-2 space-y-1.5 text-sm text-amber-800">${(who.no.length ? who.no : ['peu de contre-indications : il s’adapte à beaucoup de foyers']).map(x => `<li class="flex gap-2">${icon('warning-circle', 'mt-0.5 h-4 w-4 shrink-0 text-amber-700')}<span>${esc(x)}</span></li>`).join('')}</ul>
                            </div>
                        </div>
                    </section>

                    <section aria-labelledby="presentation">
                        <h2 id="presentation" class="text-2xl font-bold text-slate-900">Présentation</h2>
                        <p class="mt-3 leading-relaxed text-slate-700">${esc(b.description)}</p>
                        ${traits.length ? `<div class="mt-4 flex flex-wrap gap-2">${traits.map(t => `<span class="rounded-full bg-slate-100 px-3 py-1 text-sm font-medium text-slate-700">${esc(t)}</span>`).join('')}</div>` : ''}
                    </section>

                    <section aria-labelledby="histoire">
                        <h2 id="histoire" class="text-2xl font-bold text-slate-900">Histoire et origines</h2>
                        <p class="mt-3 leading-relaxed text-slate-700">${esc(b.history)}</p>
                    </section>

                    <section aria-labelledby="sante">
                        <h2 id="sante" class="text-2xl font-bold text-slate-900">Santé</h2>
                        <p class="mt-3 leading-relaxed text-slate-700">Espérance de vie de ${range(p.life_span_years?.min, p.life_span_years?.max, 'ans')}, robustesse ${word('robustesse')}. ${issues.length ? 'Les affections les plus fréquentes dans la race :' : ''}</p>
                        ${issues.length ? `<ul class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">${issues.map(i => `<li class="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-slate-700">${esc(i)}</li>`).join('')}</ul>` : ''}
                        <p class="mt-3 text-sm text-slate-500">Choisissez un éleveur qui fait pratiquer les dépistages de la race sur les parents, et demandez-en les résultats.</p>
                    </section>

                    <section aria-labelledby="entretien">
                        <h2 id="entretien" class="text-2xl font-bold text-slate-900">Poil et entretien</h2>
                        <p class="mt-3 leading-relaxed text-slate-700">Poil ${esc((coat.length || '').toLowerCase())}${coat.type ? `, ${esc(coat.type.toLowerCase())}` : ''}. Perte de poils ${word('perte_poils')}, entretien ${word('entretien_pelage')}.${(coat.colors || []).length ? ` Robes : ${coat.colors.map(esc).join(', ')}.` : ''}</p>
${GUIDES[b.slug] ? '' : `<!--guide-->
                        <p class="mt-3 leading-relaxed text-slate-700">${esc(coatAdvice(b))}</p>
<!--/guide-->`}
                    </section>
${guideHtml(b)}${approfondiHtml(b)}
                </div>

                <aside class="order-first min-w-0 lg:order-none" aria-labelledby="bref">
                    <div class="rounded-3xl border border-slate-200 bg-white p-5 lg:sticky lg:top-[88px]">
                        <h2 id="bref" class="text-lg font-bold text-slate-900">En bref</h2>
                        <p class="mt-1 text-[13px] text-slate-500"><span class="font-semibold text-emerald-700">En vert</span> un atout, <span class="font-semibold text-amber-700">en orange</span> ce qu’il faut prévoir.</p>
                        <dl class="mt-4 grid grid-cols-2 gap-2">
                            ${KEY_SCORES.map(([k, ic, label]) => `<div class="rounded-2xl bg-slate-50 p-3">
                                <dt class="flex items-center gap-1.5 text-[13px] text-slate-500">${icon(ic, 'h-4 w-4 shrink-0')}${label}</dt>
                                <dd class="mt-1 text-[15px] font-bold leading-tight ${TONE[tone(k, s[k])].text}" data-ctx="${k}">${SCORE_META[k].words[s[k] - 1]}<span class="sr-only">, ${s[k]} sur 5</span></dd>
                                <dd class="mt-2">${gauge(k, s[k])}</dd>
                            </div>`).join('')}
                        </dl>
                        <a href="#notes" class="mt-4 flex items-center justify-center gap-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-semibold text-slate-700 hover:border-primary-300 hover:text-primary-700">Toutes ses notes${icon('arrow-down', 'h-4 w-4')}</a>
                    </div>
                </aside>
            </div>

            <div class="mt-12 space-y-12">

                <section aria-labelledby="notes" class="scroll-mt-24">
                    <h2 id="notes" class="text-2xl font-bold text-slate-900">Toutes ses notes</h2>
                    <p class="mt-2 text-sm text-slate-600">De 1 à 5, comparables d’une race à l’autre. En vert ce qui est un atout pour la plupart des foyers, en orange ce qu’il faut prévoir.</p>
<!--guide-->
                    <p class="mt-1 text-sm"><a href="/methode" class="font-semibold text-primary-700 underline">Comment ces notes sont établies</a></p>
<!--/guide-->
                    <div class="mt-5 gap-4 sm:columns-2 lg:columns-3">
                        ${SCORE_GROUPS.map(([g, keys]) => `<div class="mb-4 break-inside-avoid rounded-2xl border border-slate-200 bg-white p-4">
                            <h3 class="text-sm font-bold text-slate-900">${g}</h3>
                            <dl class="mt-3 space-y-3">
                                ${keys.map(k => `<div class="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-1.5 text-sm">
                                    <dt class="text-slate-600">${SCORE_META[k].label}</dt>
                                    <dd class="text-right font-semibold ${TONE[tone(k, s[k])].text}" data-ctx="${k}">${SCORE_META[k].words[s[k] - 1]}<span class="sr-only">, ${s[k]} sur 5</span></dd>
                                    <dd class="col-span-2">${gauge(k, s[k])}</dd>
                                </div>`).join('')}
                            </dl>
                        </div>`).join('')}
                    </div>
                </section>

                ${inSelections.length ? `<section aria-labelledby="selections-race">
                    <h2 id="selections-race" class="text-2xl font-bold text-slate-900">Dans nos sélections</h2>
                    <ul class="mt-4 flex flex-wrap gap-2">${inSelections.map(x => `<li><a href="/selections/${x.slug}" class="opt">${icon(x.icon)}${esc(x.short)}</a></li>`).join('')}</ul>
                </section>` : ''}
${duels.length ? `<!--guide-->
                <section aria-labelledby="duels">
                    <h2 id="duels" class="text-2xl font-bold text-slate-900">Vous hésitez avec une autre race ?</h2>
                    <p class="mt-2 text-sm text-slate-600">Nos comparatifs note par note, avec pour qui chaque race est faite.</p>
                    <ul class="mt-4 flex flex-wrap gap-2">${duels.map(d => `<li class="max-w-full"><a href="${d.url}" class="opt opt-wrap">${esc(shortName(b))} ou ${esc(shortName(d.other))}</a></li>`).join('')}</ul>
                </section>
<!--/guide-->` : ''}

                <section aria-labelledby="faq" class="max-w-3xl">
                    <h2 id="faq" class="text-2xl font-bold text-slate-900">Questions fréquentes sur ${esc(le(b.name_fr))}</h2>
                    <div class="mt-4 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
                        ${faqs.map(([q, a]) => `<div class="p-5"><h3 class="font-bold text-slate-900">${esc(q).replace(/(\S+-(?:il|elle|on))\b/g, '<span class="whitespace-nowrap">$1</span>')}</h3><p class="mt-1.5 text-sm leading-relaxed text-slate-700">${a}</p></div>`).join('')}
                    </div>
                </section>
            </div>
        </article>

        <section class="mt-14" aria-labelledby="similaires">
            <h2 id="similaires" class="text-2xl font-bold text-slate-900">Races proches</h2>
            <p class="mt-1 text-sm text-slate-600">Même gabarit et notes voisines.${gUrl ? ` <a href="${gUrl}" class="inline-flex items-center gap-1 font-semibold text-primary-700 hover:underline">Toutes les races du groupe ${esc(groupLabel)}${icon('arrow-right', 'h-4 w-4')}</a>` : ''}</p>
            <ul class="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            ${sims.map(o => staticCard(o)).join('')}
            </ul>
        </section>

        <section class="mt-14 grid gap-4 sm:grid-cols-2">
            <a href="/quel-chien-choisir" class="rounded-3xl bg-slate-900 p-6 text-white hover:bg-slate-800"><p class="flex items-center gap-2 text-lg font-bold">${icon('compass', 'h-6 w-6')}Quel chien pour moi ?</p><p class="mt-1 text-sm text-slate-300">8 questions sur votre vie, votre classement personnalisé en 45 secondes.</p></a>
            <a href="/tel-maitre-tel-chien" class="rounded-3xl border border-slate-200 bg-white p-6 hover:border-primary-300"><p class="flex items-center gap-2 text-lg font-bold text-slate-900">${icon('camera', 'h-6 w-6')}Tel Maître, Tel Chien</p><p class="mt-1 text-sm text-slate-600">Un selfie, et l’IA vous trouve votre sosie canin.</p></a>
        </section>
<!--guide-->
        <section class="mt-10 rounded-3xl border border-slate-200 bg-white p-6" aria-labelledby="avant">
            <h2 id="avant" class="text-lg font-bold text-slate-900">Avant d’accueillir ${esc(le(b.name_fr.replace(/\s*\([^)]*\)/g, '')))}</h2>
            <ul class="mt-3 flex flex-wrap gap-2">
                <li class="max-w-full"><a href="/guides/combien-coute-un-chien" class="opt opt-wrap">${icon('calculator')}Combien coûte un chien</a></li>
                <li class="max-w-full"><a href="/guides/acheter-ou-adopter-un-chien-les-regles" class="opt opt-wrap">${icon('scales')}Acheter ou adopter : les règles</a></li>
                <li class="max-w-full"><a href="/guides/assurance-chien" class="opt opt-wrap">${icon('shield-check')}Assurance chien</a></li>
                <li class="max-w-full"><a href="/guides/alimentation-du-chiot" class="opt opt-wrap">${icon('bowl-food')}Nourrir un chiot</a></li>
            </ul>
        </section>
<!--/guide-->
    </main>`;

    const script = `    <script>
    (function () {
        var KEY = 'rdc-compare', btn = document.querySelector('[data-compare-one]');
        if (!btn) return;
        var slug = btn.getAttribute('data-compare-one');
        function list() { try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch (e) { return []; } }
        function paint() { var on = list().indexOf(slug) >= 0; btn.querySelector('[data-off]').hidden = on; btn.querySelector('[data-on]').hidden = !on; btn.setAttribute('aria-pressed', on ? 'true' : 'false'); }
        btn.addEventListener('click', function () {
            var l = list(), i = l.indexOf(slug);
            if (i >= 0) l.splice(i, 1); else { if (l.length >= 3) l.shift(); l.push(slug); }
            try { localStorage.setItem(KEY, JSON.stringify(l)); } catch (e) {}
            paint();
            if (l.indexOf(slug) >= 0 && l.length >= 2) location.href = (window.RDCPath ? RDCPath('/compare') : '/compare') + '?races=' + l.join(',');
        });
        paint();
    })();
    </script>`;

    return page({
        head: headMeta({ title, description, url, image: img, type: 'article' }) + `\n    <script type="application/ld+json">${JSON.stringify(ld)}</script>`,
        body,
        scripts: script
    });
}

// ============================================
// PAGE DE SÉLECTION
// ============================================

function selectionPage(sel) {
    const url = `${SITE_URL}/selections/${sel.slug}`;
    const { top, avoid, state } = selectionResults(sel);
    // Le critère de la page ne revient pas dans « à prévoir »
    const SKIP = { logement: ['appartement'], seul: ['solitude'], rythme: ['energie'], enfants: ['enfants'], hypo: ['perte_poils'], chat: ['chats'], discret: ['aboiements'], chaleur: ['chaleur'], experience: ['education'] };
    const skip = Object.keys(sel.state).flatMap(k => SKIP[k] || []);
    const q = S.toQuery(state);
    const description = clip(`${sel.intro.split('. ')[0].replace(/\.$/, '')}. ${sel.all ? `Les ${top.length} races, avec photos et notes.` : `Notre classement de ${top.length} races, avec les raisons.`}`);
    const ld = {
        '@context': 'https://schema.org', '@type': 'ItemList', name: sel.title,
        itemListElement: top.map((r, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE_URL}/races/${r.breed.slug}`, name: r.breed.name_fr }))
    };
    const others = BASE_SELECTIONS.filter(x => x.slug !== sel.slug);
    // Croisements : depuis une sélection, ses croisements ; depuis un croisement, ceux qui partagent un critère
    const related = COMBOS.filter(c => c.slug !== sel.slug && (sel.combo ? c.parents.some(p => sel.parents.includes(p)) : c.parents.includes(sel.slug)));
    const crumbTrail = sel.combo ? [[BASE_SELECTIONS.find(x => x.slug === sel.parents[0]).short, `/selections/${sel.parents[0]}`], [sel.short]] : [[sel.short]];
    const body = `
    <main class="max-w-6xl mx-auto px-4 sm:px-6 pb-16">
        ${sel.combo ? crumbs(crumbTrail) : `<nav class="pt-6 pb-4 text-sm text-slate-500" aria-label="Fil d'Ariane"><a href="/" class="hover:text-primary-600">Races de chiens</a><span class="mx-1.5" aria-hidden="true">›</span><span class="text-slate-800" aria-current="page">${esc(sel.short)}</span></nav>`}
        <header class="max-w-3xl">
            <h1 class="display">${esc(sel.title)}</h1>
            <p class="mt-3 leading-relaxed text-slate-700">${esc(sel.intro)}</p>
            <p class="mt-3 text-sm text-slate-500">Classement établi à partir de nos notes de 1 à 5 sur 20 critères, à jour du ${DATE_FR}.</p>
            <a href="/?${q}" class="mt-5 inline-flex rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-primary-700">Affiner avec vos propres critères</a>
        </header>
        <ul class="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        ${top.map((r, i) => staticCard(r.breed, { facts: true, skip, h: 'h2', eager: i === 0, soon: i > 0 && i < 4 })).join('')}
        </ul>
        ${avoid.length ? `
        <section class="mt-14" aria-labelledby="eviter">
            <h2 id="eviter" class="text-2xl font-bold text-slate-900">${esc(sel.avoid)}</h2>
            <ul class="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            ${avoid.map(r => staticCard(r.breed, { reasons: r.reasons.filter(x => !x.ok) })).join('')}
            </ul>
        </section>` : ''}
        ${selectionGuideHtml(sel)}
        ${related.length ? `<!--guide-->
        <section class="mt-14" aria-labelledby="affiner">
            <h2 id="affiner" class="text-2xl font-bold text-slate-900">${sel.combo ? 'Sélections voisines' : 'Pour affiner'}</h2>
            <ul class="mt-4 flex flex-wrap gap-2">${related.map(o => `<li class="max-w-full"><a href="/selections/${o.slug}" class="opt opt-wrap">${icon(o.icon)}${esc(o.short)}</a></li>`).join('')}</ul>
        </section>
<!--/guide-->` : ''}
        <section class="mt-14 rounded-3xl border border-slate-200 bg-white p-6" aria-labelledby="autres">
            <h2 id="autres" class="text-lg font-bold text-slate-900">Autres sélections</h2>
            <ul class="mt-3 flex flex-wrap gap-2">${others.map(o => `<li><a href="/selections/${o.slug}" class="opt">${icon(o.icon)}${esc(o.short)}</a></li>`).join('')}</ul>
        </section>
    </main>`;
    return page({ head: headMeta({ title: withBrand(sel.seo || sel.title), description, url, image: top[0]?.breed?.image ? `${SITE_URL}/${top[0].breed.image.url}` : null }) + ldTag([ld, crumbsLd([...(sel.combo ? [[crumbTrail[0][0], crumbTrail[0][1]]] : []), [sel.short, `/selections/${sel.slug}`]])]), body });
}

// ============================================
// SITEMAP & ROBOTS
// ============================================

function sitemap() {
    const file = u => (u === '/' ? 'index.html' : `${u.slice(1)}.html`);
    const urls = [
        ['/', '1.0', 'weekly'], ['/quel-chien-choisir', '0.9', 'monthly'], ['/liste-des-races', '0.8', 'monthly'], ['/groupes-de-races', '0.7', 'monthly'],
        ['/chiens-categorises', '0.7', 'yearly'], ['/compare', '0.6', 'monthly'], ['/tel-maitre-tel-chien', '0.8', 'monthly'],
        ...BASE_SELECTIONS.map(s => [`/selections/${s.slug}`, '0.8', 'monthly']),
        // Guides et méthode avant les croisements et les comparatifs : la tâche d'indexation suit l'ordre du sitemap
        ['/guides', '0.7', 'monthly'], ...GP.guides.map(g => [GP.guideUrl(g), '0.8', 'monthly']), ['/methode', '0.5', 'yearly'],
        ...COMBOS.map(s => [`/selections/${s.slug}`, '0.7', 'monthly']),
        ...CMP.pairs.map(p => [CMP.pairUrl(p), '0.7', 'monthly']),
        ...Object.values(GROUPS).map(G => [`/groupes/${G.slug}`, '0.7', 'monthly']),
        ...breeds.map(b => [`/races/${b.slug}`, '0.7', 'monthly', b]),
        ['/mentions-legales', '0.2', 'yearly'], ['/confidentialite', '0.2', 'yearly']
    ];
    const image = b => (b?.image ? `<image:image><image:loc>${SITE_URL}/${b.image.url}</image:loc></image:image>` : '');
    // Chaque page et ses versions dans les autres langues, liées entre elles
    // Langues en noindex ("indexer": false) : hors du sitemap
    const IDX = L10N.filter(L => L.indexable);
    const alt = u => {
        const a = IDX.map(L => [L.lang, L.routes[u]]).filter(([, x]) => x);
        return a.length ? [['fr', u], ...a, ['x-default', u]].map(([l, x]) => `<xhtml:link rel="alternate" hreflang="${l}" href="${SITE_URL}${x}"/>`).join('') : '';
    };
    const entries = urls.flatMap(([u, pr, f, b]) => [[u, file(u), pr, f, b, u], ...IDX.filter(L => L.routes[u]).map(L => [L.routes[u], L.fileOf(L.routes[u]), pr, f, b, u])]);
    return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
${entries.map(([u, fp, pr, f, b, fr]) => `  <url><loc>${SITE_URL}${u}</loc><lastmod>${lastmod[fp]?.d || TODAY}</lastmod><changefreq>${f}</changefreq><priority>${pr}</priority>${alt(fr)}${image(b)}</url>`).join('\n')}
</urlset>
`;
}

// ============================================
// GROUPES FCI (pages /groupes/...), LISTE DE A À Z, CHIENS CATÉGORISÉS
// ============================================

// Le groupe 4 (Teckels) ne compte qu'une race : pas de page dédiée, le fil d'Ariane renvoie à l'accueil
const GROUPS = {
    1: { slug: 'chiens-de-berger-et-bouviers', h1: 'Chiens de berger et de bouvier', title: 'Chiens de berger et bouviers',
         intro: 'Le groupe 1 de la FCI réunit les chiens nés pour conduire et garder les troupeaux : bergers allemands, belges et australiens, border collies, bouviers des Flandres… Intelligents, vifs et très attachés à leur maître, ils ont besoin d’activité physique et mentale chaque jour. Les bouviers suisses, plus massifs, sont classés dans le groupe 2.' },
    2: { slug: 'molosses-pinschers-et-bouviers-suisses', h1: 'Molosses, pinschers, schnauzers et bouviers suisses', title: 'Molosses, pinschers et bouviers suisses', seo: 'Molosses, pinschers et bouviers suisses : {n} races',
         intro: 'Le groupe 2 rassemble trois familles : les pinschers et schnauzers, les molossoïdes (dogues, mâtins et chiens de montagne comme le Terre-Neuve ou le Saint-Bernard) et les bouviers suisses. Souvent grands et puissants, ce sont d’anciens chiens de garde, de défense et de trait, calmes à la maison mais protecteurs.' },
    3: { slug: 'terriers', h1: 'Terriers', title: 'Terriers',
         intro: 'Les terriers ont été sélectionnés pour chasser les nuisibles et déloger le renard ou le blaireau de son terrier. Du minuscule Yorkshire au grand Airedale, ils partagent un caractère bien trempé : courageux, vifs, joueurs et parfois têtus. Leur instinct de chasse demande une éducation ferme et patiente.' },
    5: { slug: 'spitz-et-chiens-primitifs', h1: 'Spitz et chiens de type primitif', title: 'Spitz et chiens primitifs',
         intro: 'Le groupe 5 regroupe les spitz (chiens nordiques de traîneau comme le Husky ou le Malamute, spitz allemands, Shiba, Akita…) et les chiens de type primitif, restés proches de leurs ancêtres, comme le Basenji ou le Chien du Pharaon. Indépendants et souvent peu démonstratifs, ils demandent un maître patient.' },
    6: { slug: 'chiens-courants', h1: 'Chiens courants et chiens de recherche au sang', title: 'Chiens courants (chiens de chasse)',
         intro: 'Les chiens courants chassent en meute en suivant la piste du gibier à la voix ; les chiens de recherche au sang retrouvent le gibier blessé. Beagles, bassets, griffons, Saint-Hubert : ce sont des chiens de chasse sociables et endurants, guidés par leur flair, qui fuguent facilement dès qu’ils tiennent une piste.' },
    7: { slug: 'chiens-d-arret', h1: 'Chiens d’arrêt', title: 'Chiens d’arrêt', seo: 'Chiens d’arrêt : les {n} races (braques, setters, épagneuls)',
         intro: 'Les chiens d’arrêt s’immobilisent devant le gibier pour le signaler au chasseur. Braques, épagneuls bretons, setters et pointers sont des chiens de chasse doux, proches de leur famille, mais endurants et dynamiques : ils ont besoin d’espace et de longues sorties.' },
    8: { slug: 'rapporteurs-leveurs-et-chiens-d-eau', h1: 'Rapporteurs, leveurs de gibier et chiens d’eau', title: 'Retrievers, cockers et chiens d’eau', seo: 'Retrievers, cockers et chiens d’eau : les {n} races',
         intro: 'Le groupe 8 réunit les rapporteurs (Golden et Labrador retrievers), les leveurs de gibier (cockers, springers) et les chiens d’eau. Joyeux, faciles à éduquer et très sociables, ce sont parmi les meilleurs chiens de famille, à condition de leur offrir de l’exercice.' },
    9: { slug: 'chiens-de-compagnie', h1: 'Chiens d’agrément et de compagnie', title: 'Chiens de compagnie',
         intro: 'Les chiens d’agrément ou de compagnie ont été sélectionnés pour vivre auprès de l’homme : bichons, caniches, Cavalier King Charles, chihuahuas, bouledogues français… Souvent petits et affectueux, ils s’adaptent bien à l’appartement. Les races à museau écrasé supportent mal la chaleur et l’effort.' },
    10: { slug: 'levriers', h1: 'Lévriers', title: 'Lévriers',
         intro: 'Les lévriers chassent à vue grâce à leur vitesse : Whippet, Greyhound, Lévrier afghan, Barzoï… Étonnamment calmes à la maison, ils dorment beaucoup mais ont besoin de courir librement dans un espace clos, car leur instinct de poursuite est très fort.' }
};
const groupUrl = g => (GROUPS[g] ? `/groupes/${GROUPS[g].slug}` : null);
// Ordre alphabétique selon la langue de la page (les races rares, à égalité, se suivent par nom)
const FR_NAMES = { name: b => b.name_fr, locale: 'fr' };
const byPopularity = (N = FR_NAMES) => (a, b) => (b.lof?.['2025'] ?? 0) - (a.lof?.['2025'] ?? 0) || N.name(a).localeCompare(N.name(b), N.locale);
const groupBreeds = (g, N) => breeds.filter(b => b.fci?.group === g).sort(byPopularity(N));

function crumbs(items) {
    return `<nav class="pt-6 pb-4 text-sm text-slate-500" aria-label="Fil d'Ariane"><a href="/" class="hover:text-primary-600">Races de chiens</a>${items.map(([label, href]) => `<span class="mx-1.5" aria-hidden="true">›</span>${href ? `<a href="${href}" class="hover:text-primary-600">${esc(label)}</a>` : `<span class="text-slate-800" aria-current="page">${esc(label)}</span>`}`).join('')}</nav>`;
}
function crumbsLd(items) {
    const all = [['Races de chiens', '/'], ...items];
    return { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: all.map(([name, href], i) => ({ '@type': 'ListItem', position: i + 1, name, item: SITE_URL + href })) };
}
const ldTag = ld => `\n    <script type="application/ld+json">${JSON.stringify(ld)}</script>`;

function groupPage(g, N) {
    const G = GROUPS[g];
    const list = groupBreeds(g, N);
    const url = `${SITE_URL}${groupUrl(g)}`;
    const title = (G.seo || `${G.title} : les {n} races (groupe ${g})`).replace('{n}', list.length);
    const description = clip(`${G.intro.split(/(?<=[.:]) /)[0].replace(/\s*:$/, '.')} Les ${list.length} races du groupe ${g} de la FCI, avec photos, caractère et notes.`);
    const others = Object.entries(GROUPS).filter(([k]) => Number(k) !== g);
    const ld = [{ '@context': 'https://schema.org', '@type': 'CollectionPage', name: G.h1, description, url,
        mainEntity: { '@type': 'ItemList', numberOfItems: list.length, itemListElement: list.map((b, i) => ({ '@type': 'ListItem', position: i + 1, url: `${SITE_URL}/races/${b.slug}`, name: b.name_fr })) } },
        crumbsLd([['Groupes de races', '/groupes-de-races'], [G.h1, groupUrl(g)]])];
    const body = `
    <main class="max-w-6xl mx-auto px-4 sm:px-6 pb-16">
        ${crumbs([['Groupes de races', '/groupes-de-races'], [G.h1]])}
        <header class="max-w-3xl">
            <h1 class="display">${esc(G.h1)}</h1>
            <p class="mt-3 leading-relaxed text-slate-700">${esc(G.intro)}</p>
            <p class="mt-3 text-sm text-slate-500">Groupe ${g} de la FCI, ${list.length} races, de la plus inscrite au LOF en 2025 à la plus rare.</p>
            <a href="/?groups=${g}" class="mt-5 inline-flex rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-primary-700">Classer ces races selon votre vie</a>
        </header>
        <ul class="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        ${list.map((b, i) => staticCard(b, { facts: true, h: 'h2', eager: i === 0, soon: i > 0 && i < 4 })).join('')}
        </ul>
        <section class="mt-14 rounded-3xl border border-slate-200 bg-white p-6" aria-labelledby="autres-groupes">
            <h2 id="autres-groupes" class="text-lg font-bold text-slate-900">Les autres groupes</h2>
            <ul class="mt-4 flex flex-wrap gap-2">${others.map(([k, o]) => `<li><a href="/groupes/${o.slug}" class="inline-flex rounded-full border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 hover:border-primary-300 hover:text-primary-700">${esc(o.title)}</a></li>`).join('')}</ul>
        </section>
    </main>`;
    return page({ head: headMeta({ title: withBrand(title), description, url, image: list[0]?.image ? `${SITE_URL}/${list[0].image.url}` : null }) + ldTag(ld), body });
}

function groupsIndexPage() {
    const url = `${SITE_URL}/groupes-de-races`;
    const title = 'Les groupes de races de chiens (classification FCI)';
    const description = clip('Bergers, molosses, terriers, spitz, chiens de chasse, de compagnie, lévriers : les 10 groupes de la Fédération cynologique internationale et toutes leurs races.');
    const cards = Object.entries(GROUPS).map(([g, G]) => {
        const list = groupBreeds(Number(g));
        const lead = list[0];
        return `<li class="overflow-hidden rounded-2xl border border-slate-200 bg-white card-hover"><a href="/groupes/${G.slug}" class="flex gap-4 p-4">
            <div class="h-20 w-28 shrink-0 overflow-hidden rounded-xl bg-slate-100">${lead?.image ? picture(lead, 'h-full w-full object-cover', { sizes: '112px', alt: '' }) : ''}</div>
            <div class="min-w-0"><h2 class="font-bold leading-snug text-slate-900">${esc(G.h1)}</h2><p class="mt-0.5 text-sm text-slate-500">Groupe ${g}, ${list.length} races : ${list.slice(0, 3).map(b => esc(b.name_fr)).join(', ')}…</p></div>
        </a></li>`;
    }).join('');
    const teckel = groupBreeds(4)[0];
    const body = `
    <main class="max-w-6xl mx-auto px-4 sm:px-6 pb-16">
        ${crumbs([['Groupes de races']])}
        <header class="max-w-3xl">
                       <h1 class="display">Les groupes de races de chiens</h1>
            <p class="mt-3 leading-relaxed text-slate-700">La Fédération cynologique internationale (FCI), à laquelle appartient la Société Centrale Canine, classe les races en 10 groupes selon leur fonction d’origine : garde des troupeaux, chasse, compagnie… Connaître le groupe d’une race, c’est déjà connaître une bonne part de son caractère.</p>
        </header>
        <ul class="mt-10 grid gap-4 md:grid-cols-2">${cards}</ul>
        ${teckel ? `<p class="mt-6 text-sm text-slate-600">Le groupe 4 ne compte qu’une race, avec ses variétés de taille et de poil : <a href="/races/${teckel.slug}" class="font-semibold text-primary-700 underline">le ${esc(teckel.name_fr)}</a>.</p>` : ''}
    </main>`;
    return page({ head: headMeta({ title: withBrand(title), description, url }) + ldTag(crumbsLd([['Groupes de races', '/groupes-de-races']])), body });
}

function azPage(N = FR_NAMES) {
    const url = `${SITE_URL}/liste-des-races`;
    const title = `Liste des races de chiens de A à Z : ${COUNT} races avec photos`;
    const description = clip(`Toutes les races de chiens de A à Z, avec photo, origine et groupe : ${COUNT} races décrites et notées sur 20 critères, des plus courantes aux plus rares.`);
    const letter = b => N.name(b).normalize('NFD').replace(/[\u0300-\u036f]/g, '')[0].toUpperCase();
    const byLetter = {};
    for (const b of breeds.slice().sort((a, c) => N.name(a).localeCompare(N.name(c), N.locale))) (byLetter[letter(b)] ||= []).push(b);
    const letters = Object.keys(byLetter).sort();
    const item = b => `<li><a href="/races/${b.slug}" class="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white p-2 pr-3 hover:border-primary-300">
                <span class="h-14 w-[75px] shrink-0 overflow-hidden rounded-xl bg-slate-100">${b.image ? picture(b, 'h-full w-full object-cover', { sizes: '75px', alt: '' }) : ''}</span>
                <span class="min-w-0"><span class="block font-semibold leading-snug text-slate-900">${esc(b.name_fr)}</span><span class="block truncate text-xs text-slate-500">${esc(b.origin || '')}${b.fci?.group ? ` · ${esc(S.FCI_GROUPS[b.fci.group])}` : ''}</span></span>
            </a></li>`;
    const body = `
    <main class="max-w-6xl mx-auto px-4 sm:px-6 pb-16">
        ${crumbs([['Liste de A à Z']])}
        <header class="max-w-3xl">
                       <h1 class="display">Liste des races de chiens de A à Z</h1>
            <p class="mt-3 leading-relaxed text-slate-700">Les ${COUNT} races du site, par ordre alphabétique. Pour trouver celles qui vont avec votre vie, <a href="/" class="font-semibold text-primary-700 underline">classez-les selon vos critères</a> ou <a href="/quel-chien-choisir" class="font-semibold text-primary-700 underline">faites le test</a>.</p>
        </header>
        <nav class="sticky top-[68px] z-10 -mx-4 mt-6 border-y border-slate-200 bg-slate-50/95 px-4 py-2 backdrop-blur sm:mx-0 sm:rounded-2xl sm:border" aria-label="Lettres">
            <ul class="no-scrollbar flex gap-1 overflow-x-auto">${letters.map(l => `<li><a href="#lettre-${l}" class="flex h-9 w-9 items-center justify-center rounded-lg text-sm font-bold text-slate-700 hover:bg-white hover:text-primary-700">${l}</a></li>`).join('')}</ul>
        </nav>
        ${letters.map(l => `<section class="mt-8 scroll-mt-32" id="lettre-${l}" aria-labelledby="h-${l}">
            <h2 id="h-${l}" class="text-2xl font-extrabold text-slate-900">${l}</h2>
            <ul class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">${byLetter[l].map(item).join('')}</ul>
        </section>`).join('')}
    </main>`;
    return page({ head: headMeta({ title: withBrand(title), description, url }) + ldTag(crumbsLd([['Liste de A à Z', '/liste-des-races']])), body });
}

function categorizedPage() {
    const url = `${SITE_URL}/chiens-categorises`;
    const title = 'Chiens de 1re et 2e catégorie : liste et obligations';
    const description = clip('Quels chiens sont classés en 1re ou 2e catégorie en France, et ce que la loi impose : permis de détention, muselière, assurance, stérilisation. La liste et les règles.');
    const cat = c => breeds.filter(b => b.legal_category === c);
    const body = `
    <main class="max-w-4xl mx-auto px-4 sm:px-6 pb-16">
        ${crumbs([['Chiens catégorisés']])}
        <article>
                       <h1 class="display">Chiens de 1re et 2e catégorie : la liste et les obligations</h1>
            <p class="mt-3 leading-relaxed text-slate-700">La loi du 6 janvier 1999 classe certains chiens jugés potentiellement dangereux en deux catégories, définies par l’arrêté du 27 avril 1999. Le classement dépend de la race et, pour les chiens sans pedigree, de leur apparence.</p>

            <section class="mt-10" aria-labelledby="cat1">
                <h2 id="cat1" class="text-2xl font-bold text-slate-900">1re catégorie : chiens d’attaque</h2>
                <p class="mt-3 leading-relaxed text-slate-700">Ce sont des chiens <strong>sans pedigree LOF</strong> dont l’apparence se rapproche du Staffordshire terrier ou de l’American Staffordshire terrier (les chiens souvent appelés « pit-bulls »), du Mastiff (« boerbulls ») ou du Tosa. Les races non reconnues en France, comme l’American Bully ou le Boerboel, y sont rattachées quand elles en ont l’apparence.</p>
                <ul class="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-3">${cat('1').map(b => staticCard(b)).join('')}</ul>
            </section>

            <section class="mt-10" aria-labelledby="cat2">
                <h2 id="cat2" class="text-2xl font-bold text-slate-900">2e catégorie : chiens de garde et de défense</h2>
                <p class="mt-3 leading-relaxed text-slate-700">Ce sont les Staffordshire terriers, American Staffordshire terriers et Tosas <strong>inscrits au LOF</strong>, les Rottweilers avec ou sans pedigree, et les chiens sans pedigree d’apparence proche du Rottweiler. Le Staffordshire Bull Terrier, race différente, n’est pas catégorisé.</p>
                <ul class="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-3">${cat('2').map(b => staticCard(b)).join('')}</ul>
            </section>

            <section class="mt-10" aria-labelledby="obligations">
                <h2 id="obligations" class="text-2xl font-bold text-slate-900">Ce que la loi impose</h2>
                <div class="mt-4 grid gap-4 md:grid-cols-2">
                    <div class="rounded-2xl border border-slate-200 bg-white p-5">
                        <h3 class="font-bold text-slate-900">Pour les deux catégories</h3>
                        <ul class="mt-3 space-y-2 text-sm leading-relaxed text-slate-700">
                            <li>• Un <strong>permis de détention</strong> délivré par la mairie, après une formation du maître et une évaluation comportementale du chien.</li>
                            <li>• Une <strong>assurance responsabilité civile</strong>, l’identification et la vaccination antirabique à jour.</li>
                            <li>• <strong>Muselière et laisse</strong> tenue par un majeur sur la voie publique et dans les parties communes des immeubles.</li>
                            <li>• Interdits aux mineurs, aux majeurs sous tutelle et aux personnes condamnées pour certains délits.</li>
                        </ul>
                    </div>
                    <div class="rounded-2xl border border-red-200 bg-red-50 p-5">
                        <h3 class="font-bold text-red-900">En plus pour la 1re catégorie</h3>
                        <ul class="mt-3 space-y-2 text-sm leading-relaxed text-red-950">
                            <li>• Acquisition, vente, don et importation <strong>interdits</strong>.</li>
                            <li>• <strong>Stérilisation obligatoire</strong>.</li>
                            <li>• Accès interdit aux transports en commun et aux lieux ouverts au public, sauf la voie publique ; stationnement interdit dans les parties communes des immeubles.</li>
                        </ul>
                    </div>
                </div>
                <p class="mt-5 text-sm text-slate-600">Ce résumé ne remplace pas les textes officiels. Les règles complètes et les démarches sont sur <a href="https://www.service-public.gouv.fr/particuliers/vosdroits/F1839" target="_blank" rel="noopener" class="font-semibold text-primary-700 underline">service-public.gouv.fr</a>.</p>
            </section>

            <section class="mt-10 rounded-3xl bg-slate-900 p-6 text-slate-300" aria-labelledby="alternatives">
                <h2 id="alternatives" class="text-xl font-bold text-white">Vous cherchez un chien protecteur sans ces contraintes ?</h2>
                <p class="mt-2 text-sm leading-relaxed">Notre sélection de <a href="/selections/chiens-de-garde" class="font-semibold text-white underline">chiens de garde non catégorisés</a> réunit les races à fort instinct de protection qui ne demandent pas de permis.</p>
            </section>
        </article>
    </main>`;
    const ld = [{ '@context': 'https://schema.org', '@type': 'Article', headline: title, description, url, mainEntityOfPage: url,
        author: { '@type': 'Organization', name: 'Race de Chien' }, publisher: { '@type': 'Organization', name: 'Race de Chien', url: SITE_URL }, dateModified: DATE },
        crumbsLd([['Chiens catégorisés', '/chiens-categorises']])];
    return page({ head: headMeta({ title: withBrand(title), description, url, type: 'article' }) + ldTag(ld), body });
}

// ============================================
// MÉTHODE ET SOURCES (/methode)
// ============================================

function methodPage() {
    const url = `${SITE_URL}/methode`;
    const title = 'Comment les races sont notées : méthode et sources';
    const description = clip(`D’où viennent les notes des ${COUNT} races, ce que veut dire chaque critère de 1 à 5, comment le pourcentage de compatibilité est calculé et ce qu’il ne dit pas.`);
    const N = SCORE_GROUPS.flatMap(([, k]) => k).length;
    const sens = k => (SCORE_META[k].neutral ? 'Ni bon ni mauvais : dépend de ce que vous cherchez' : SCORE_META[k].reverse ? 'Une note basse est un atout' : 'Une note haute est un atout');
    const h2 = (id, t) => `<h2 id="${id}" class="text-2xl font-bold text-slate-900">${t}</h2>`;
    const body = `
    <main class="max-w-4xl mx-auto px-4 sm:px-6 pb-16">
        ${crumbs([['Méthode et sources']])}
        <article>
            <h1 class="display">Comment les races sont notées</h1>
            <p class="mt-3 leading-relaxed text-slate-700">Le site décrit ${COUNT} races de chiens et note chacune sur 20 critères : ${N} notes de 1 à 5 et le besoin d’activité en minutes par jour. Ces notes servent à tout : le classement de la page d’accueil, le test, les sélections et les comparatifs. Voici d’où elles viennent, ce qu’elles veulent dire et leurs limites.</p>

            <section class="mt-10" aria-labelledby="sources">
                ${h2('sources', 'D’où viennent les informations')}
                <ul class="mt-4 space-y-3 leading-relaxed text-slate-700">
                    <li><strong>Les standards de la <a href="https://www.fci.be" target="_blank" rel="noopener" class="text-primary-700 underline">Fédération cynologique internationale</a> (FCI)</strong> : taille, poids, poil, groupe, pays d’origine et caractère attendu de chaque race reconnue.</li>
                    <li><strong>Les statistiques du LOF de la <a href="https://www.centrale-canine.fr" target="_blank" rel="noopener" class="text-primary-700 underline">Société Centrale Canine</a></strong> : le nombre de chiots inscrits en 2025, qui donne le rang de popularité de chaque race en France.</li>
                    <li><strong>Les clubs de race</strong>, pour le tempérament au quotidien, l’entretien et les dépistages de santé recommandés.</li>
                    <li><strong>Des sources vétérinaires</strong>, pour les affections les plus fréquentes et l’espérance de vie.</li>
                    <li><strong>Les textes officiels</strong> pour les chiens de 1re et 2e catégorie (loi du 6 janvier 1999), avec un lien vers service-public.gouv.fr sur chaque fiche concernée.</li>
                </ul>
                <p class="mt-4 leading-relaxed text-slate-700">Les notes ont été relues race par race en octobre 2026, puis harmonisées pour être comparables d’une race à l’autre : un 4 en énergie veut dire la même chose pour un terrier et pour un chien de berger.</p>
            </section>

            <section class="mt-10" aria-labelledby="criteres">
                ${h2('criteres', `Les ${N} notes`)}
                <p class="mt-3 leading-relaxed text-slate-700">Chaque note va de 1 à 5. Sur les fiches, un mot la traduit (« Élevée », « Discret », « Idéal »…) : il est en vert quand c’est un atout pour la plupart des foyers, en orange quand c’est un point à prévoir.</p>
                ${SCORE_GROUPS.map(([g, keys]) => `<h3 class="mt-6 text-lg font-bold text-slate-900">${g}</h3>
                <div class="mt-3 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                    <table class="w-full min-w-[520px] border-collapse text-sm">
                        <thead><tr class="text-left text-slate-600"><th scope="col" class="px-3 py-2.5 font-semibold">Critère</th><th scope="col" class="px-3 py-2.5 font-semibold">Note 1</th><th scope="col" class="px-3 py-2.5 font-semibold">Note 5</th><th scope="col" class="px-3 py-2.5 font-semibold">Lecture</th></tr></thead>
                        <tbody>${keys.map(k => `<tr class="border-t border-slate-200"><th scope="row" class="px-3 py-2.5 text-left font-semibold text-slate-900">${SCORE_META[k].label}</th><td class="px-3 py-2.5 text-slate-700">${SCORE_META[k].words[0]}</td><td class="px-3 py-2.5 text-slate-700">${SCORE_META[k].words[4]}</td><td class="px-3 py-2.5 text-slate-600">${sens(k)}</td></tr>`).join('')}</tbody>
                    </table>
                </div>`).join('')}
            </section>

            <section class="mt-10" aria-labelledby="compatibilite">
                ${h2('compatibilite', 'Le pourcentage de compatibilité')}
                <p class="mt-3 leading-relaxed text-slate-700">Sur la page d’accueil et dans le test, vous décrivez votre vie : logement, enfants, temps d’absence, expérience, rythme, autres animaux. Chaque réponse est comparée à la note correspondante de chaque race, et le pourcentage est la moyenne de ces adéquations.</p>
                <ul class="mt-4 space-y-2 leading-relaxed text-slate-700">
                    <li>• La question des <strong>enfants</strong> compte double.</li>
                    <li>• L’<strong>expérience</strong> du maître et le <strong>rythme</strong> de vie comptent une fois et demie.</li>
                    <li>• Les critères de la rubrique « Le chien » (taille, poil, groupe, races qui perdent très peu de poils, races qui bavent peu, qui aboient peu ou qui supportent la chaleur) ne notent pas : ils retirent de la liste les races qui n’y répondent pas.</li>
                </ul>
                <p class="mt-4 leading-relaxed text-slate-700">Une sélection thématique retient les races qui atteignent au moins 70 % sur son critère, dans la limite de 24 races, et les classe de la plus compatible à la moins compatible.</p>
            </section>

            <section class="mt-10" aria-labelledby="textes">
                ${h2('textes', 'Les textes des fiches')}
                <p class="mt-3 leading-relaxed text-slate-700">La présentation, l’histoire et la santé de chaque race sont rédigées à partir des sources ci-dessus. Les encadrés « Pour qui ? », « En bref » et les questions fréquentes sont écrits à partir des notes : deux races qui ont la même note y reçoivent la même réponse. La section « Vivre avec… » est écrite race par race ; elle est publiée d’abord pour les races les plus recherchées.</p>
            </section>

            <section class="mt-10" aria-labelledby="photos">
                ${h2('photos', 'Les photos')}
                <p class="mt-3 leading-relaxed text-slate-700">Les photos des races sont des illustrations générées par intelligence artificielle, toutes dans le même style studio, pour comparer les races à l’identique. Elles montrent l’allure typique de la race et non des chiens réels. Pour le standard exact, reportez-vous aux documents de la FCI.</p>
            </section>

            <section class="mt-10" aria-labelledby="limites">
                ${h2('limites', 'Ce que les notes ne disent pas')}
                <p class="mt-3 leading-relaxed text-slate-700">Une race donne une tendance, pas une garantie. L’éducation, la socialisation, la lignée et l’histoire de chaque chien comptent autant que sa race. Les notes ne remplacent ni l’avis d’un vétérinaire, ni celui d’un éleveur ou d’un comportementaliste : rencontrez des chiens de la race avant de vous décider.</p>
            </section>

            <section class="mt-10" aria-labelledby="qui">
                ${h2('qui', 'Qui est derrière le site')}
                <p class="mt-3 leading-relaxed text-slate-700">race-de-chien.com est édité par <a href="https://aurorastudio.fr" target="_blank" rel="noopener" class="text-primary-700 underline">Aurora</a>, studio de création web. Une erreur sur une fiche, une race manquante ? Écrivez-nous depuis le site d’Aurora : les corrections sont les bienvenues. Les détails figurent dans les <a href="/mentions-legales" class="text-primary-700 underline">mentions légales</a>.</p>
                <p class="mt-3 leading-relaxed text-slate-700">Les <a href="/guides" class="text-primary-700 underline">guides pratiques</a> suivent une règle de plus : chaque chiffre y est rattaché à une source citée en bas de page, et nous n’avançons pas de moyenne quand aucune source fiable n’existe.</p>
                <p class="mt-4 text-sm text-slate-500">Dernière mise à jour : ${DATE_FR}</p>
            </section>
        </article>
    </main>`;
    const ld = [{ '@context': 'https://schema.org', '@type': 'AboutPage', name: title, description, url, publisher: { '@type': 'Organization', name: 'Race de Chien', url: SITE_URL }, dateModified: DATE },
        crumbsLd([['Méthode et sources', '/methode']])];
    return page({ head: headMeta({ title, description, url }) + ldTag(ld), body });
}

// ============================================
// AUTRES LANGUES (i18n/<langue>/)
// ============================================

L10N = I18N.languages(ROOT).map(lang => I18N.load({ root: ROOT, siteUrl: SITE_URL, breeds, selections: BASE_SELECTIONS, groups: GROUPS }, lang));
// Chaque langue est régénérée en entier : on repart d'un dossier vide
for (const L of L10N) fs.rmSync(path.join(ROOT, L.routes['/'].slice(1)), { recursive: true, force: true });
const namesOf = L => ({ name: b => L.breedName[b.slug], locale: L.lang });
// Variantes d'une page pour chaque langue (rendu trié selon les noms traduits)
const variantsOf = render => Object.fromEntries(L10N.map(L => [L.lang, render(namesOf(L))]));
// Textes des scripts du navigateur : chaque T`…` de js/
const CLIENT_KEYS = fs.readdirSync(path.join(ROOT, 'js')).filter(f => f.endsWith('.js') && !/^(icons|i18n\.)/.test(f))
    .flatMap(f => I18N.scanT(read(`js/${f}`), f));

// ============================================
// MAIN
// ============================================

// 1. Index léger pour l'accueil, le comparateur, le test et Tel Maître
const index = breeds.map(b => ({
    id: b.id, slug: b.slug, name: b.name, name_fr: b.name_fr, name_alt: b.name_alt || [], origin: b.origin, country_code: b.country_code,
    fci: { group: b.fci?.group ?? null, recognized: b.fci?.recognized !== false }, legal_category: b.legal_category || null,
    lof: { '2025': b.lof?.['2025'] ?? null }, physical: {
        size_category: b.physical.size_category, height_cm: b.physical.height_cm, weight_kg: b.physical.weight_kg, life_span_years: b.physical.life_span_years
    },
    coat: { length: b.coat?.length }, scores: b.scores, hypoallergenic: !!b.hypoallergenic, image: b.image || null, is_new: !!b.is_new
}));
write('data/breeds-index.json', JSON.stringify({ updated: TODAY, breeds: index }));
commonVars.V_DATA = hash('data/breeds-index.json');
// Même index par langue : name_fr y porte le nom affiché dans la langue de la page,
// le nom français rejoint les autres noms pour que la recherche le trouve aussi
const bySlug = Object.fromEntries(breeds.map(b => [b.slug, b]));
for (const L of L10N) {
    const idx = index.map(e => ({ ...e, name_fr: L.breedName[e.slug], name_alt: [...new Set([bySlug[e.slug].name_fr, ...e.name_alt])], origin: L.plain(e.origin, 'index des races') }));
    write(`data/breeds-index.${L.lang}.json`, JSON.stringify({ updated: TODAY, breeds: idx }));
    L.vData = hash(`data/breeds-index.${L.lang}.json`);
    write(`js/i18n.${L.lang}.js`, I18N.clientFile(L, CLIENT_KEYS));
    L.vClient = hash(`js/i18n.${L.lang}.js`);
}

// 2. Fiches (chacune liste les sélections où elle figure et ses comparatifs)
SELECTION_MEMBERS = Object.fromEntries(SELECTIONS.map(x => [x.slug, new Set(selectionResults(x).top.map(r => r.breed.slug))]));
CMP = require('./lib/comparatifs.cjs')({ PRIX, euros, breeds, popular, S, SCORE_META, SCORE_GROUPS, GUIDES, SITE_URL, DATE, DATE_FR,
    tone, TONE, gauge, picture, icon, esc, le, Le, range, clip, fmtInt, ordinal, page, headMeta, ldTag, crumbs, crumbsLd });
fs.rmSync(path.join(ROOT, 'races'), { recursive: true, force: true });
for (const b of breeds) {
    const old = L10N.length ? breedPage(b, true) : null;
    write(`races/${b.slug}.html`, breedPage(b), old ? Object.fromEntries(L10N.map(L => [L.lang, old])) : {});
}

// 2 bis. Comparatifs « race A ou race B » et page méthode (français seulement)
fs.rmSync(path.join(ROOT, 'comparatifs'), { recursive: true, force: true });
for (const p of CMP.pairs) write(`comparatifs/${p.slug}.html`, CMP.pairPage(p));
write('methode.html', methodPage());

// 2 ter. Guides pratiques : budget, règles, assurance (français seulement)
GP = require('./lib/guides-pratiques.cjs')({ PRIX, PRIX_DATE, euros, breeds, popular, icon, esc, page, headMeta, ldTag, crumbs, crumbsLd, clip, SITE_URL, DATE, DATE_FR, COUNT });
fs.rmSync(path.join(ROOT, 'guides'), { recursive: true, force: true });
for (const g of GP.guides) write(`guides/${g.slug}.html`, GP.guidePage(g));
write('guides.html', GP.indexPage());

// 3. Sélections
fs.rmSync(path.join(ROOT, 'selections'), { recursive: true, force: true });
for (const sel of SELECTIONS) write(`selections/${sel.slug}.html`, selectionPage(sel));

// 3 bis. Groupes FCI, liste de A à Z, chiens catégorisés
fs.rmSync(path.join(ROOT, 'groupes'), { recursive: true, force: true });
for (const g of Object.keys(GROUPS)) write(`groupes/${GROUPS[g].slug}.html`, groupPage(Number(g)), variantsOf(N => groupPage(Number(g), N)));
write('groupes-de-races.html', groupsIndexPage());
write('liste-des-races.html', azPage(), variantsOf(azPage));
write('chiens-categorises.html', categorizedPage());

// 4. Pages à partir des modèles
const selectionCards = BASE_SELECTIONS.map(s => {
    const { top } = selectionResults(s);
    return `                        <li><a href="/selections/${s.slug}" class="inline-flex items-center gap-2 rounded-full bg-white/10 px-3.5 py-2 text-sm font-medium text-white hover:bg-white/20">${icon(s.icon, 'h-[18px] w-[18px] text-slate-300')}${esc(s.short)}<span class="tabular-nums text-slate-400">${top.length}</span></a></li>`;
}).join('\n');
const groupLinks = Object.entries(GROUPS).map(([g, G]) => `<li><a href="/groupes/${G.slug}" class="inline-flex items-center gap-1.5 rounded-full border border-white/15 px-3.5 py-2 text-sm font-medium text-slate-200 hover:border-white/40 hover:text-white">${esc(G.title)}<span class="tabular-nums text-slate-400">${groupBreeds(Number(g)).length}</span></a></li>`).join('');
const noscript = breeds.map(b => `                            <li><a href="/races/${b.slug}">${esc(b.name_fr)}</a></li>`).join('\n');
// Boutons de profil écrits dans la page (le JS les redessine à l'identique) : la liste ne saute pas au chargement
// Tel Maître : cinq portraits de la collection en tête de page (le chien d'abord)
const TM_SLUGS = ['golden-retriever', 'bouledogue-francais', 'berger-australien', 'cavalier-king-charles-spaniel', 'chihuahua'];
const tmPortraits = TM_SLUGS.map(slug => breeds.find(b => b.slug === slug)).filter(b => b?.image).map((b, i) =>
    `<li class="h-[60px] w-[80px] overflow-hidden rounded-xl bg-slate-200 ring-4 ring-slate-50 sm:h-[72px] sm:w-[96px] ${i % 2 ? 'translate-y-1.5' : ''}"><img src="/${b.image.url.replace(/\.jpg$/, '-480.webp')}" alt="${esc(b.name_fr)}" width="96" height="72" class="h-full w-full object-cover"></li>`).join('');
// Ligne de tri telle que le script l'écrit pour l'état par défaut : rien ne bouge quand il prend la main
const sortHint = `<span class="hidden sm:inline">classées par popularité en France (LOF 2025)</span><span class="sm:hidden">classées par popularité en France (LOF 2025)</span>`;
const profileButtons = S.PROFILES.map(p => `<button type="button" class="opt" data-profile="${p.id}" aria-pressed="false">${icon(p.icon)}${esc(p.label)}</button>`).join('');
for (const f of fs.readdirSync(path.join(ROOT, 'templates/pages'))) {
    if (!f.endsWith('.html')) continue;
    const html = fill(read(`templates/pages/${f}`), { ...commonVars, COMPARATIFS: CMP.indexHtml(), COMPARATIFS_COUNT: String(CMP.pairs.length), SELECTION_CARDS: selectionCards, NOSCRIPT_LIST: noscript, PROFILE_BUTTONS: profileButtons, GROUP_LINKS: groupLinks, TM_PORTRAITS: tmPortraits, SORT_HINT: sortHint });
    write(f, html);
}

// 5. Sitemap et robots
write('sitemap.xml', sitemap());
write('robots.txt', `User-agent: *\nAllow: /\nDisallow: /api/\n\nSitemap: ${SITE_URL}/sitemap.xml\n`);
fs.writeFileSync(path.join(ROOT, LASTMOD_FILE), JSON.stringify(Object.fromEntries(Object.entries(lastmod).sort()), null, 1) + '\n', 'utf8');

// 6. CSS compilé (après les pages : Tailwind lit les classes utilisées), puis numéro de version
execFileSync(path.join(ROOT, 'node_modules/.bin/tailwindcss'), ['-c', 'tailwind.config.cjs', '-i', 'css/tailwind.src.css', '-o', 'css/site.css', '--minify'], { cwd: ROOT, stdio: 'pipe' });
const vCss = hash('css/site.css');
for (const p of written.filter(p => p.endsWith('.html'))) {
    const full = path.join(ROOT, p);
    fs.writeFileSync(full, fs.readFileSync(full, 'utf8').split('__V_CSS__').join(vCss), 'utf8');
}

for (const L of L10N) {
    const r = L.report();
    console.log(`🌐 ${L.lang} : ${r.used} phrases traduites, ${r.missing} à traduire (i18n/${L.lang}/_a-traduire.json)`);
    for (const w of r.warnings.slice(0, 20)) console.warn(`   ⚠️  ${w}`);
}
console.log(`✅ ${breeds.length} fiches, ${BASE_SELECTIONS.length} sélections, ${COMBOS.length} croisements, ${CMP.pairs.length} comparatifs, ${written.filter(p => !p.includes('/')).length} pages, CSS ${(fs.statSync(path.join(ROOT, 'css/site.css')).size / 1024).toFixed(0)} Ko`);
