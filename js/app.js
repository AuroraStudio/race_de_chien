// Page d'accueil : profils, questions « Ma vie », filtres, classement par compatibilité
(function () {
    const S = window.RDCScoring;
    // Textes et adresses dans la langue de la page (français par défaut, voir js/icons.js)
    const T = window.RDCT, P = window.RDCPath;
    const PAGE = 24;
    const COMPARE_KEY = 'rdc-compare';
    const COAT_OPTIONS = ['Court', 'Moyen', 'Long', 'Sans poil'];
    const COAT_LABEL = { Court: T`Court`, Moyen: T`Moyen`, Long: T`Long`, 'Sans poil': T`Sans poil` };
    const RYTHME_LEVELS = [
        { v: 1, icon: 'couch', label: T`Canapé`, desc: T`Grand pantouflard : de courtes sorties, 30 à 45 minutes par jour.` },
        { v: 2, icon: 'person-simple-walk', label: T`Calme`, desc: T`Plutôt calme : des balades tranquilles, environ 45 minutes par jour.` },
        { v: 3, icon: 'tree', label: T`Modéré`, desc: T`Équilibré : une belle promenade et des jeux, environ 1 heure par jour.` },
        { v: 4, icon: 'boot', label: T`Actif`, desc: T`Actif : de longues sorties et des randonnées, environ 1 h 30 par jour.` },
        { v: 5, icon: 'person-simple-run', label: T`Sportif`, desc: T`Sportif : course, canicross, vélo, 2 heures et plus par jour.` }
    ];
    const ENTRETIEN = [{ v: 0, label: T`Peu importe` }, { v: 2, label: T`Faible` }, { v: 3, label: T`Moyen au plus` }];

    let breeds = [];
    let state = S.fromQuery(location.search);
    let shown = PAGE;
    let lastResults = [];
    let compare = readCompare();
    const $ = id => document.getElementById(id);
    const ic = (n, c) => window.RDCIcon(n, c);
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function readCompare() {
        try { return JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]').slice(0, 3); } catch (e) { return []; }
    }
    function saveCompare() {
        try { localStorage.setItem(COMPARE_KEY, JSON.stringify(compare)); } catch (e) { /* ignoré */ }
    }

    function toast(msg) {
        const t = $('toast');
        t.textContent = msg;
        t.style.opacity = '1';
        clearTimeout(toast._t);
        toast._t = setTimeout(() => { t.style.opacity = '0'; }, 2600);
    }

    // ---------- Contrôles ----------
    function pressed(on) { return on ? 'true' : 'false'; }

    function renderProfiles() {
        $('profiles').innerHTML = S.PROFILES.map(p =>
            `<button type="button" class="opt" data-profile="${p.id}" aria-pressed="${pressed(p.is(state))}">${ic(p.icon)}${esc(p.label)}</button>`
        ).join('');
    }

    function renderQuestions() {
        $('questions').innerHTML = Object.entries(S.QUESTIONS).map(([key, q]) => `
            <div>
                <p class="mb-1.5 text-sm font-semibold text-slate-700" id="q-${key}">${esc(q.label)}</p>
                <div class="grid ${q.options.length === 4 ? 'grid-cols-2' : 'grid-cols-3'} gap-1 rounded-xl bg-slate-100 p-1" role="group" aria-labelledby="q-${key}">
                    ${q.options.map(o => `<button type="button" class="seg" data-q="${key}" data-v="${o.id}" aria-pressed="${pressed(state[key] === o.id)}">${esc(o.label)}</button>`).join('')}
                </div>
            </div>`).join('');
        $('rythme').innerHTML = RYTHME_LEVELS.map(l =>
            `<button type="button" class="seg !px-0 flex flex-col items-center gap-0.5" data-rythme="${l.v}" aria-pressed="${pressed(state.rythme === l.v)}" title="${esc(S.RYTHME[l.v])}">${ic(l.icon, 'h-5 w-5')}<span class="text-[11px]">${l.label}</span></button>`).join('');
        $('rythme-label').textContent = state.rythme ? RYTHME_LEVELS[state.rythme - 1].desc : T`Peu importe. Touchez un niveau pour classer les races selon leur énergie.`;
        $('soft').innerHTML = Object.entries(S.SOFT).filter(([, c]) => !c.filter).map(([key, c]) =>
            `<button type="button" class="opt" data-soft="${key}" aria-pressed="${pressed(state[key])}">${esc(c.label)}</button>`).join('');
        $('entretien').innerHTML = ENTRETIEN.map(e =>
            `<button type="button" class="seg" data-entretien="${e.v}" aria-pressed="${pressed(state.entretien === e.v)}">${e.label}</button>`).join('');
    }

    // Compteurs par option : combien de races restent si on ajoute cette option
    // Pour une option d'un groupe (taille, poil, groupe FCI), on remplace la sélection du groupe par cette seule option
    function countWith(patch) {
        const s = { ...state, ...patch };
        let n = 0;
        for (const b of breeds) if (S.passesHard(b, s)) n++;
        return n;
    }

    function renderFacets() {
        $('sizes').innerHTML = S.SIZES.map(z => {
            const on = state.sizes.includes(z.id);
            const n = countWith({ sizes: [z.id] });
            return `<button type="button" class="seg !px-0.5 border border-slate-200 bg-white ${n === 0 && !on ? 'opacity-40' : ''}" data-size="${z.id}" aria-pressed="${pressed(on)}" title="${z.hint}">
                <span class="block">${z.label}</span><span class="block text-[11px] text-slate-500">${n}</span></button>`;
        }).join('');
        $('coats').innerHTML = COAT_OPTIONS.map(c => {
            const on = state.coats.includes(c);
            const n = countWith({ coats: [c] });
            return `<button type="button" class="opt" data-coat="${c}" aria-pressed="${pressed(on)}" ${n === 0 && !on ? 'aria-disabled="true"' : ''}>${COAT_LABEL[c]} <span class="count">${n}</span></button>`;
        }).join('');
        const toggles = [
            { key: 'hypo', label: T`Perd très peu de poils`, hint: T`utile en cas d’allergie` },
            { key: 'bave', label: T`Bave peu` },
            ...Object.entries(S.SOFT).filter(([, c]) => c.filter).map(([key, c]) => ({ key, label: c.label })),
            { key: 'france', label: T`Races françaises` },
            { key: 'nocat', label: T`Exclure les chiens catégorisés` }
        ];
        $('hard-toggles').innerHTML = toggles.map(t => {
            const n = countWith({ [t.key]: !state[t.key] });
            const label = `${t.label} <span class="count">${state[t.key] ? '' : n}</span>`;
            return `<button type="button" class="opt opt-wrap" data-toggle="${t.key}" aria-pressed="${pressed(state[t.key])}" ${t.hint ? `title="${t.hint}"` : ''}>${label}</button>`;
        }).join('');
        const groups = [...Object.entries(S.FCI_GROUPS).map(([g, l]) => [Number(g), l])];
        groups.push([0, T`Races non reconnues`]);
        $('groups').innerHTML = groups.map(([g, l]) => {
            const on = state.groups.includes(g);
            const n = countWith({ groups: [g] });
            return `<button type="button" class="flex items-center justify-between rounded-lg px-3 py-2 text-left text-sm ${on ? 'bg-primary-600 text-white' : 'bg-white text-slate-700 hover:bg-primary-50'} border ${on ? 'border-primary-600' : 'border-slate-200'} ${n === 0 && !on ? 'opacity-40' : ''}" data-group="${g}" aria-pressed="${pressed(on)}">
                <span>${g ? `<span class="mr-1.5 font-semibold">${g}</span>` : ''}${esc(l)}</span><span class="text-xs tabular-nums ${on ? 'text-white/80' : 'text-slate-500'}">${n}</span></button>`;
        }).join('');
    }

    function activeChips(criteria) {
        const chips = [];
        if (state.q) chips.push({ label: T`« ${state.q} »`, clear: { q: '' } });
        for (const [key, q] of Object.entries(S.QUESTIONS)) {
            const o = q.options.find(x => x.id === state[key]);
            if (o) chips.push({ label: T`${q.label} : ${o.label}`, clear: { [key]: null } });
        }
        if (state.rythme) chips.push({ label: T`Rythme : ${S.RYTHME[state.rythme]}`, clear: { rythme: 0 } });
        for (const [key, c] of Object.entries(S.SOFT)) if (state[key]) chips.push({ label: c.label, clear: { [key]: false } });
        for (const z of state.sizes) chips.push({ label: T`Taille : ${S.SIZES[z - 1].label}`, clear: { sizes: state.sizes.filter(x => x !== z) } });
        for (const c of state.coats) chips.push({ label: T`Poil ${(COAT_LABEL[c] || c).toLowerCase()}`, clear: { coats: state.coats.filter(x => x !== c) } });
        if (state.entretien) chips.push({ label: T`Entretien : ${ENTRETIEN.find(e => e.v === state.entretien)?.label.toLowerCase()}`, clear: { entretien: 0 } });
        if (state.hypo) chips.push({ label: T`Perd très peu de poils`, clear: { hypo: false } });
        if (state.bave) chips.push({ label: T`Bave peu`, clear: { bave: false } });
        if (state.france) chips.push({ label: T`Races françaises`, clear: { france: false } });
        if (state.nocat) chips.push({ label: T`Sans chiens catégorisés`, clear: { nocat: false } });
        for (const g of state.groups) chips.push({ label: g ? T`Groupe ${g}` : T`Groupe non reconnu`, clear: { groups: state.groups.filter(x => x !== g) } });
        return chips;
    }

    // ---------- Cartes ----------
    // Versions réduites (480 et 768 px) créées avec chaque photo : une carte charge 9 Ko au lieu de 60
    function srcset(b) {
        const base = '/' + b.image.url.replace(/\.jpg$/, '');
        return `${base}-480.webp 480w, ${base}-768.webp 768w, ${base}.webp ${b.image.width}w`;
    }
    function gauge(v) {
        return `<span class="gauge" aria-hidden="true">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= v ? 'on' : ''}"></i>`).join('')}</span><span class="sr-only">${T`${v} sur 5`}</span>`;
    }

    // Score de compatibilité, posé à côté du nom : la photo reste entièrement lisible
    function scoreBadge(pct) {
        if (pct == null) return '';
        const tier = pct >= 75 ? 'score-hi' : pct >= 55 ? 'score-mid' : 'score-lo';
        return `<span class="score ${tier}" title="${T`${pct} % de compatibilité avec vos critères`}">${T`${pct} %`}<span class="sr-only">${T` de compatibilité`}</span></span>`;
    }
    const CHECK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7"/></svg>';

    // Les trois notes de la carte, en mots : vert pour un atout, orange pour un point à prévoir (l'énergie n'est ni l'un ni l'autre)
    const WORDS = {
        energie: [T`Très calme`, T`Calme`, T`Modérée`, T`Élevée`, T`Débordante`],
        enfants: [T`À éviter`, T`Prudence`, T`Correct`, T`Bon`, T`Excellent`],
        entretien_pelage: [T`Minimal`, T`Faible`, T`Moyen`, T`Important`, T`Très important`]
    };
    function note(b, k, label) {
        const v = b.scores[k];
        const fav = k === 'energie' ? 3 : (k === 'entretien_pelage' ? 6 - v : v);
        const tone = fav >= 4 ? 'text-emerald-700' : fav <= 2 ? 'text-amber-700' : 'text-slate-800';
        // Sur téléphone, une ligne par note (le mot suffit) ; à partir de la tablette, trois colonnes avec la jauge
        return `<div class="flex items-baseline justify-between gap-2 sm:block"><dt class="sm:mb-0.5">${label}</dt><dd class="text-[12px] font-semibold leading-tight sm:mb-1 sm:text-[13px] ${tone}">${WORDS[k][v - 1]}</dd><dd class="hidden sm:block">${gauge(v)}</dd></div>`;
    }
    // Gabarit : « Grand · 25 à 36 kg »
    const num = n => (window.RDCLang === 'en' ? String(n) : String(n).replace('.', ','));
    function build(b) {
        const size = S.SIZES[S.SIZE_ID[b.physical?.size_category] - 1]?.label || '';
        const w = b.physical?.weight_kg, unit = 'kg';
        const kg = w ? (w.min === w.max ? `${num(w.min)} ${unit}` : T`${num(w.min)} à ${num(w.max)} ${unit}`) : '';
        return [size, kg].filter(Boolean).join(' · ');
    }

    function card(r, i) {
        const b = r.breed;
        const img = b.image
            ? `<picture><source srcset="${srcset(b)}" sizes="(min-width: 1024px) 330px, (min-width: 640px) 45vw, 38vw" type="image/webp"><img src="/${b.image.url}" alt="" width="${b.image.width}" height="${b.image.height}" class="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105 sm:static" ${i < 4 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></picture>`
            : `<div class="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-slate-100 text-slate-400 sm:static sm:h-full">${ic('paw-print', 'h-8 w-8 sm:h-10 sm:w-10')}<span class="text-[11px] font-medium text-slate-500 sm:text-xs">${T`Photo à venir`}</span></div>`;
        const rank = b.lof?.['2025'] && b.lofRank && b.lofRank <= 30 ? `<span class="font-medium text-slate-600">${T`${window.RDCOrd(b.lofRank)}\u00a0race en France`}</span>` : '';
        const reasons = r.reasons.slice(0, 4).map(x => `<span class="${x.ok ? 'chip-ok' : 'chip-ko'}">${ic(x.ok ? 'check' : 'warning-circle')}${esc(x.text)}</span>`).join('');
        const law = b.legal_category ? `<span class="chip-law">${T`Catégorie ${esc(b.legal_category)}`}</span>` : '';
        const inCmp = compare.includes(b.slug);
        return `<li class="group relative flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white card-hover rise" style="--i:${i % PAGE}">
            <a href="${P('/races/' + b.slug)}" class="flex flex-1 sm:block">
                <div class="relative m-2.5 mr-0 aspect-[4/3] w-[40%] shrink-0 self-start overflow-hidden rounded-xl bg-slate-100 sm:m-0 sm:w-auto sm:rounded-none">${img}</div>
                <div class="min-w-0 flex-1 p-3 sm:p-4">
                    <div class="flex items-start justify-between gap-2">
                        <h3 class="text-[15px] font-bold leading-snug text-slate-900 sm:text-[17px]">${esc(b.name_fr)}</h3>
                        ${scoreBadge(r.pct)}
                    </div>
                    <p class="mt-0.5 text-xs font-medium text-slate-700 sm:text-sm">${esc(build(b))}</p>
                    <p class="text-xs text-slate-500 sm:text-sm">${esc(b.origin || '')}${b.fci?.group ? ` · ${esc(S.FCI_GROUPS[b.fci.group])}` : ''}</p>
                    <dl class="mt-2 grid grid-cols-1 gap-0.5 text-[11px] text-slate-500 sm:mt-3 sm:grid-cols-3 sm:gap-3">
                        ${note(b, 'energie', T`Énergie`)}
                        ${note(b, 'enfants', T`Enfants`)}
                        ${note(b, 'entretien_pelage', T`Entretien`)}
                    </dl>
                    ${reasons || law ? `<div class="mt-3 flex flex-wrap gap-1.5">${law}${reasons}</div>` : ''}
                </div>
            </a>
            <div class="flex min-h-[48px] items-center justify-between gap-3 border-t border-slate-100 pl-3 pr-3 text-xs sm:pl-4 sm:pr-4">
                <span class="flex min-w-0 items-center gap-2">${rank}</span>
                <button type="button" class="cmp" data-compare="${b.slug}" aria-pressed="${pressed(inCmp)}" aria-label="${T`Comparer ${esc(b.name_fr)}`}"><span class="cmp-box">${CHECK}</span>${T`Comparer`}</button>
            </div>
        </li>`;
    }

    // ---------- Rendu ----------
    // Les contrôles sont redessinés à chaque changement : on garde le focus clavier au même endroit
    function focusKey() {
        const a = document.activeElement;
        if (!a || !a.dataset) return null;
        const k = ['profile', 'q', 'soft', 'rythme', 'entretien', 'size', 'coat', 'toggle', 'group'].find(x => a.dataset[x] !== undefined);
        return k ? `[data-${k}="${a.dataset[k]}"]${a.dataset.v ? `[data-v="${a.dataset.v}"]` : ''}` : null;
    }

    function render(opts = {}) {
        const keep = focusKey();
        const { results, criteria, sort } = S.rank(breeds, state);
        renderProfiles();
        renderQuestions();
        renderFacets();
        if (keep) document.querySelector(keep)?.focus();

        const scored = criteria.length > 0;
        const good = scored ? results.filter(r => r.pct >= 75).length : results.length;
        $('count').textContent = results.length;
        $('apply-count').textContent = results.length;
        const hints = { compat: T`classées par compatibilité avec votre vie`, popularite: T`classées par popularité en France (LOF 2025)`, nom: T`classées par nom`, taille: T`de la plus petite à la plus grande`, vie: T`de la plus longue espérance de vie à la plus courte` };
        const goodTxt = T`${good} races à 75 % ou plus`;
        // Version courte sur mobile : l'en-tête des résultats reste collé en haut de l'écran
        $('sort-hint').innerHTML = `<span class="hidden sm:inline">${esc(hints[sort])}${scored ? `, ${goodTxt}` : ''}</span><span class="sm:hidden">${scored ? goodTxt : esc(hints[sort])}</span>`;
        $('sort').value = state.sort;

        const chips = activeChips(criteria);
        const active = $('active');
        active.classList.toggle('hidden', chips.length === 0);
        active.classList.toggle('flex', chips.length > 0);
        active.innerHTML = chips.map((c, i) => `<button type="button" class="inline-flex items-center gap-1.5 rounded-full bg-primary-50 px-3 py-1 text-xs font-semibold text-primary-800 hover:bg-primary-100" data-chip="${i}">${esc(c.label)}${ic('x', 'h-3.5 w-3.5')}<span class="sr-only">${T`retirer`}</span></button>`).join('')
            + (chips.length > 1 ? `<button type="button" id="clear-all" class="text-xs font-semibold text-slate-500 underline hover:text-slate-800">${T`Tout effacer`}</button>` : '');
        active._chips = chips;
        const ac = $('active-count');
        ac.textContent = chips.length;
        ac.classList.toggle('hidden', chips.length === 0);

        const grid = $('grid');
        const empty = $('empty');
        lastResults = results;
        if (!results.length) {
            grid.innerHTML = '';
            empty.classList.remove('hidden');
            empty.innerHTML = emptyState();
        } else {
            empty.classList.add('hidden');
            grid.innerHTML = results.slice(0, shown).map(card).join('');
            placeInterlude();
        }
        renderMore();

        renderCompareBar();
        if (!opts.keepUrl) {
            const qs = S.toQuery(state);
            history.replaceState(null, '', P(qs ? `/?${qs}` : '/'));
        }
    }

    // Sélections, groupes et méthode : insérés dans la liste après les 24 premières races,
    // sinon le chargement automatique les repousserait tout en bas
    function placeInterlude() {
        const tpl = $('interlude');
        const grid = $('grid');
        if (!tpl || grid.querySelector('.interlude')) return;
        const cards = grid.children;
        const node = tpl.content.firstElementChild.cloneNode(true);
        if (cards.length > PAGE) cards[PAGE - 1].after(node);
        else grid.append(node);
    }

    // ---------- Chargement automatique au défilement ----------
    function renderMore() {
        const total = lastResults.length;
        const n = Math.min(shown, total);
        const more = $('list-more');
        more.classList.toggle('hidden', total === 0);
        $('more-status').textContent = n < total ? T`${n} races affichées sur ${total}` : (total > PAGE ? T`Les ${total} races sont affichées` : '');
        $('more-btn').classList.toggle('hidden', n >= total);
        // L'observateur ne se redéclenche que sur un changement : on le relance si le bas est déjà visible
        if (io && n < total) { io.unobserve(more); io.observe(more); }
    }

    function showMore() {
        if (shown >= lastResults.length) return;
        const from = shown;
        shown += PAGE;
        $('grid').insertAdjacentHTML('beforeend', lastResults.slice(from, shown).map((r, k) => card(r, from + k)).join(''));
        placeInterlude();
        renderMore();
    }

    // Zone d'observation prolongée vers le haut : un défilement rapide qui saute par-dessus le bas de liste déclenche quand même
    const io = 'IntersectionObserver' in window
        ? new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) showMore(); }, { rootMargin: '100000px 0px 900px 0px' })
        : null;
    if (io) io.observe($('list-more'));

    // Retour depuis une fiche : on retrouve la même longueur de liste et la même position
    const BACK_KEY = 'rdc-list';
    document.addEventListener('click', e => {
        if (!e.target.closest('#grid li.card-hover > a')) return;
        try { sessionStorage.setItem(BACK_KEY, JSON.stringify({ search: location.search, shown, y: scrollY })); } catch (err) { /* ignoré */ }
    });
    function restoreList() {
        let saved = null;
        try { saved = JSON.parse(sessionStorage.getItem(BACK_KEY) || 'null'); sessionStorage.removeItem(BACK_KEY); } catch (err) { /* ignoré */ }
        if (!saved || saved.search !== location.search) return null;
        shown = Math.max(PAGE, Number(saved.shown) || PAGE);
        return Number(saved.y) || 0;
    }

    // Aucun résultat : on propose le critère à retirer qui libère le plus de races
    function emptyState() {
        const tries = [
            ['sizes', { sizes: [] }, T`la taille`], ['coats', { coats: [] }, T`le poil`], ['hypo', { hypo: false }, T`« perd très peu de poils »`], ['bave', { bave: false }, T`« bave peu »`], ['chaleur', { chaleur: false }, T`« supporte la chaleur »`], ['discret', { discret: false }, T`« plutôt discret »`],
            ['entretien', { entretien: 0 }, T`l’entretien`], ['france', { france: false }, T`« races françaises »`],
            ['groups', { groups: [] }, T`le groupe`], ['q', { q: '' }, T`la recherche`], ['nocat', { nocat: false }, T`l’exclusion des catégorisés`]
        ].filter(([k]) => Array.isArray(state[k]) ? state[k].length : state[k]);
        const best = tries.map(([k, patch, label]) => ({ k, patch, label, n: countWith(patch) })).sort((a, b) => b.n - a.n)[0];
        return `<p class="text-lg font-bold text-slate-900">${T`Aucune race ne remplit tous ces critères`}</p>
            <p class="mt-1 text-sm text-slate-600">${best ? T`Sans le critère sur ${best.label}, ${best.n} races conviendraient.` : T`Essayez d’assouplir un critère.`}</p>
            ${best ? `<button type="button" class="mt-4 rounded-xl bg-primary-600 px-4 py-2.5 text-sm font-bold text-white" data-relax='${JSON.stringify(best.patch)}'>${T`Retirer ce critère`}</button>` : ''}`;
    }

    function renderCompareBar() {
        const bar = $('compare-bar');
        bar.style.transform = compare.length ? 'translateY(0)' : '';
        $('compare-n').textContent = compare.length;
        $('compare-go').href = P('/compare') + '?races=' + compare.join(',');
        $('compare-thumbs').innerHTML = compare.map(slug => {
            const b = breeds.find(x => x.slug === slug);
            return b?.image ? `<img src="/${b.image.url.replace(/\.jpg$/, '-480.webp')}" alt="" class="h-9 w-9 rounded-full border-2 border-white object-cover">`
                : `<span class="flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-slate-100 text-slate-400">${ic('paw-print', 'h-4 w-4')}</span>`;
        }).join('');
    }

    // ---------- Événements ----------
    function update(patch, opts) {
        state = { ...state, ...patch };
        shown = PAGE;
        render(opts);
    }

    document.addEventListener('click', e => {
        const t = e.target.closest('button, [data-relax]');
        if (!t) return;
        const d = t.dataset;
        if (d.profile) {
            const p = S.PROFILES.find(x => x.id === d.profile);
            state = S.applyProfile(state, d.profile, !p.is(state));
            shown = PAGE;
            render();
        } else if (d.q) update({ [d.q]: state[d.q] === d.v ? null : d.v });
        else if (d.soft) update({ [d.soft]: !state[d.soft] });
        else if (d.rythme) update({ rythme: state.rythme === Number(d.rythme) ? 0 : Number(d.rythme) });
        else if (d.entretien) update({ entretien: Number(d.entretien) });
        else if (d.size) {
            const z = Number(d.size);
            update({ sizes: state.sizes.includes(z) ? state.sizes.filter(x => x !== z) : [...state.sizes, z] });
        } else if (d.coat) {
            if (t.getAttribute('aria-disabled') === 'true') return;
            update({ coats: state.coats.includes(d.coat) ? state.coats.filter(x => x !== d.coat) : [...state.coats, d.coat] });
        } else if (d.toggle) update({ [d.toggle]: !state[d.toggle] });
        else if (d.group) {
            const g = Number(d.group);
            update({ groups: state.groups.includes(g) ? state.groups.filter(x => x !== g) : [...state.groups, g] });
        } else if (d.chip) {
            const chip = $('active')._chips?.[Number(d.chip)];
            if (chip) {
                update(chip.clear);
                if ('q' in chip.clear) $('search').value = '';
            }
        } else if (t.id === 'clear-all' || t.id === 'reset' || t.id === 'reset-mobile') {
            state = { ...S.emptyState(), sort: state.sort };
            $('search').value = '';
            shown = PAGE;
            render();
        } else if (d.relax) update(JSON.parse(d.relax));
        else if (d.compare) {
            e.preventDefault();
            const slug = d.compare;
            if (compare.includes(slug)) compare = compare.filter(x => x !== slug);
            else if (compare.length >= 3) { toast(T`Trois races au maximum : retirez-en une pour en ajouter une autre.`); return; }
            else compare = [...compare, slug];
            saveCompare();
            render({ keepUrl: true });
        } else if (t.id === 'compare-clear') {
            compare = [];
            saveCompare();
            render({ keepUrl: true });
        } else if (t.id === 'more-btn') showMore();
        else if (t.id === 'filters-open') openSheet(true);
        else if (t.id === 'filters-close' || t.id === 'filters-apply') {
            openSheet(false);
            if (t.id === 'filters-apply') $('results-title').scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    });

    $('sort').addEventListener('change', e => update({ sort: e.target.value }));
    let searchTimer;
    $('search').addEventListener('input', e => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => update({ q: e.target.value.trim() }), 180);
    });
    $('search').addEventListener('keydown', e => {
        if (e.key !== 'Enter') return;
        const { results } = S.rank(breeds, state);
        if (results.length === 1) location.href = P('/races/' + results[0].breed.slug);
    });

    function openSheet(open) {
        const f = $('filters');
        f.classList.toggle('hidden', !open);
        f.classList.toggle('flex', open);
        document.body.style.overflow = open ? 'hidden' : '';
        if (open) $('filters-close').focus();
    }
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('filters').classList.contains('hidden') && innerWidth < 1024) openSheet(false); });

    // ---------- Données ----------
    async function init() {
        $('search').value = state.q;
        try {
            const url = document.querySelector('meta[name="rdc-data"]')?.content || '/data/breeds-index.json';
            const res = await fetch(url);
            breeds = (await res.json()).breeds;
        } catch (e) {
            $('empty').classList.remove('hidden');
            $('empty').innerHTML = `<p class="font-bold">${T`Impossible de charger les races.`}</p><p class="text-sm text-slate-600">${T`Vérifiez votre connexion puis rechargez la page.`}</p>`;
            return;
        }
        // Rang de popularité LOF
        [...breeds].filter(b => b.lof?.['2025']).sort((a, b) => b.lof['2025'] - a.lof['2025']).forEach((b, i) => { b.lofRank = i + 1; });
        compare = compare.filter(slug => breeds.some(b => b.slug === slug));
        const y = restoreList();
        render({ keepUrl: !location.search });
        if (y) requestAnimationFrame(() => scrollTo(0, y));
    }
    init();
})();
