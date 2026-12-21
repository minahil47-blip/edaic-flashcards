// app.js — shared engine for all decks.
// Each deck file (decks/deckN.js) pushes an object into window.DECKS:
// { id, title, subtitle, emoji, colors:{front1,front2,back1,back2,backText,chips:[...]}, cards:[{cat,q,a}, ...] }

(function () {
  const DECKS = window.DECKS || [];
  if (!DECKS.length) {
    document.getElementById('app-root').innerHTML =
      '<p style="padding:40px;text-align:center;">No decks loaded yet.</p>';
    return;
  }

  let deckIndex = 0;
  let activeCat = "All";
  let filtered = [];
  let order = [];
  let idx = 0;
  // Card number to land on when the app reopens; read once at startup.
  let pendingIdx = 0;

  // ---- list runs ----------------------------------------------------------
  // Normally the app plays one deck. A LIST RUN plays a sequence drawn from
  // many decks — "Mix all decks", or the "Needs work" queue — so every card
  // has to carry its own deck with it, for colours, name and subtitle.
  // runMode is null during ordinary single-deck browsing.
  let runMode  = null;   // null | 'mix' | 'needs'
  let runSeed  = 0;      // mix runs are seeded, so one can be repeated exactly
  let runDecks = [];     // runDecks[i] is the deck filtered[i] came from
  let pendingRun = null; // a run restored from storage, started after load

  const el = (sel) => document.querySelector(sel);
  const sceneEl = el('.scene');
  const faceEls = document.querySelectorAll('.face');
  const deckTabsEl = el('#deckTabs');
  const deckSubtitleEl = el('#deckSubtitle');
  const chipsEl = el('#chips');
  const progressEl = el('#progress');
  const cardEl = el('#card');
  const qtextEl = el('#qtext');
  const atextEl = el('#atext');
  const tagFrontEl = el('#tagFront');
  const tagBackEl = el('#tagBack');
  const jumpInput = el('#jumpInput');
  const deckLabelEl = el('#deckLabel');

  // ---- picking up where you left off --------------------------------------
  // Cards sit in a FIXED order — there is no shuffle — so "Card 7 of 50" is
  // the same card on every device, and two people can revise together by
  // calling out card numbers. The deck, topic filter and card number are kept
  // in this browser so the app reopens on the same card.
  const POS_KEY = 'edaic-last-card-v1';

  function savePosition() {
    try {
      const state = runMode
        ? { run: runMode, seed: runSeed, idx: idx, at: Date.now() }
        : { deck: DECKS[deckIndex].id, cat: activeCat, idx: idx, at: Date.now() };
      localStorage.setItem(POS_KEY, JSON.stringify(state));
    } catch (e) { /* storage blocked */ }
  }

  function restorePosition() {
    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(POS_KEY) || 'null'); } catch (e) { return; }
    if (!saved) return;

    // A run is rebuilt rather than looked up: 'mix' regenerates from its seed,
    // 'needs' from whatever is in the queue now, which may have changed.
    if (saved.run === 'mix' || saved.run === 'needs') {
      pendingRun = { mode: saved.run, seed: saved.seed || 0, idx: Math.max(0, parseInt(saved.idx, 10) || 0) };
      return;
    }

    const i = DECKS.findIndex(d => d.id === saved.deck);
    if (i < 0) return;                       // that deck is no longer on the site
    deckIndex = i;
    const cats = DECKS[i].cards.map(c => c.cat);
    // Without a chip UI there is no way to clear a restored filter, so a
    // category saved by an earlier version must not be honoured.
    activeCat = chipsEl && saved.cat && (saved.cat === 'All' || cats.indexOf(saved.cat) >= 0) ? saved.cat : 'All';
    pendingIdx = Math.max(0, parseInt(saved.idx, 10) || 0);
  }

  function applyDeckColors(deck) {
    const c = deck.colors || {};
    const root = document.documentElement.style;
    root.setProperty('--front1', c.front1 || '#a63dff');
    root.setProperty('--front2', c.front2 || '#ff3d81');
    root.setProperty('--back1', c.back1 || '#3ddc97');
    root.setProperty('--back2', c.back2 || '#3dd6d6');
    root.setProperty('--back-text', c.backText || '#0c2b23');
  }

  function buildDeckTabs() {
    deckTabsEl.innerHTML = "";
    DECKS.forEach((deck, i) => {
      const b = document.createElement('button');
      b.className = 'deck-tab' + (i === deckIndex ? ' active' : '');
      b.dataset.deckId = deck.id;
      b.textContent = (deck.emoji ? deck.emoji + ' ' : '') + deck.title;
      b.onclick = () => { runMode = null; deckIndex = i; activeCat = "All"; loadDeck(); buildDeckTabs(); };
      deckTabsEl.appendChild(b);
    });
  }

  function buildChips(deck) {
    // The category filter was removed from the UI; keep the deck on "All" and
    // skip rendering if the container is absent. Restoring a #chips element is
    // all that is needed to bring the filter back.
    if (!chipsEl) return;
    const cats = ["All", ...Array.from(new Set(deck.cards.map(c => c.cat)))];
    const palette = (deck.colors && deck.colors.chips) || ["#3d8bff","#a63dff","#ff3d81","#ff9a3d","#ffd93d","#3ddc97","#3dd6d6","#ff6b6b","#c6ff3d"];
    chipsEl.innerHTML = "";
    cats.forEach((cat, i) => {
      const b = document.createElement('button');
      b.className = 'chip' + (cat === activeCat ? ' active' : '');
      b.textContent = cat;
      b.style.background = palette[i % palette.length];
      b.onclick = () => { activeCat = cat; applyFilter(); buildChips(deck); };
      chipsEl.appendChild(b);
    });
  }

  function applyFilter() {
    const deck = DECKS[deckIndex];
    filtered = activeCat === "All" ? deck.cards.slice() : deck.cards.filter(c => c.cat === activeCat);
    order = filtered.map((_, i) => i);   // fixed order: same card numbers on every device
    idx = Math.min(pendingIdx, Math.max(0, filtered.length - 1));
    pendingIdx = 0;
    showCard();
  }

  function showCard() {
    cardEl.classList.remove('flipped');
    if (!filtered.length) {
      qtextEl.textContent = "No cards in this category.";
      atextEl.textContent = "";
      progressEl.textContent = "";
      return;
    }
    const item = filtered[order[idx]];

    // In a run the deck changes from card to card, so the colours, the name
    // above the card and the subtitle all have to follow the card.
    if (runMode) {
      const d = runDecks[order[idx]];
      if (d) {
        applyDeckColors(d);
        if (deckLabelEl) deckLabelEl.textContent = (d.emoji ? d.emoji + ' ' : '') + d.title;
        if (deckSubtitleEl) deckSubtitleEl.textContent = d.subtitle || '';
      }
    }

    renderCard(item);
    tagFrontEl.textContent = item.cat;
    tagBackEl.textContent = item.cat;
    const noun = item.opts ? 'Question' : 'Card';
    progressEl.textContent = runMode
      ? `${runMode === 'mix' ? 'Mix #' + runSeed : 'Needs work'} · ${noun.toLowerCase()} ${idx + 1} of ${filtered.length}`
      : `${noun} ${idx + 1} of ${filtered.length}`;
    if (jumpInput) {
      jumpInput.max = filtered.length;
      jumpInput.placeholder = String(idx + 1);
      jumpInput.value = '';
    }
    savePosition();
  }

  // Two card shapes are supported:
  //   simple   { cat, q, a }
  //   grouped  { cat, stem, opts:[5 statements], ans:[5 "TRUE …"/"FALSE …"] }
  // Grouped cards render the EDAIC multiple-true/false layout: one stem with
  // five independently marked sub-statements.
  const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];

  function esc(s) {
    return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  }

  function listHTML(item, withAnswers) {
    const rows = item.opts.map((opt, i) => {
      const letter = `<span class="mcq-let">${LETTERS[i]}</span>`;
      if (!withAnswers) return `<li>${letter}<span>${esc(opt)}</span></li>`;
      const raw = item.ans[i] || '';
      const isTrue = /^TRUE/i.test(raw);
      const verdict = isTrue ? 'TRUE' : 'FALSE';
      const rest = raw.replace(/^(TRUE|FALSE)[.\s—-]*/i, '');
      return `<li>${letter}<span><span class="mcq-v ${isTrue ? 't' : 'f'}">${verdict}</span>` +
             `<span class="mcq-opt">${esc(opt)}</span>` +
             (rest ? `<span class="mcq-exp">${esc(rest)}</span>` : '') + `</span></li>`;
    }).join('');
    return `<div class="mcq-stem">${esc(item.stem)}</div><ul class="mcq-list">${rows}</ul>`;
  }

  function renderCard(item) {
    const grouped = Array.isArray(item.opts);
    sceneEl.classList.toggle('mcq', grouped);
    faceEls.forEach(f => f.classList.toggle('mcqface', grouped));
    if (grouped) {
      qtextEl.innerHTML = listHTML(item, false);
      atextEl.innerHTML = listHTML(item, true);
    } else {
      qtextEl.textContent = item.q;
      atextEl.textContent = item.a;
    }
    faceEls.forEach(f => { f.scrollTop = 0; });
  }

  function loadDeck() {
    runMode = null;
    const deck = DECKS[deckIndex];
    applyDeckColors(deck);
    deckSubtitleEl.textContent = deck.subtitle || "";
    buildChips(deck);
    applyFilter();
  }

  cardEl.addEventListener('click', () => cardEl.classList.toggle('flipped'));

  el('#nextBtn').onclick = () => {
    if (!filtered.length) return;
    idx = (idx + 1) % filtered.length;
    showCard();
  };
  el('#prevBtn').onclick = () => {
    if (!filtered.length) return;
    idx = (idx - 1 + filtered.length) % filtered.length;
    showCard();
  };
  // Jump straight to a card number — how two people on different devices land
  // on the same card.
  const jumpTo = () => {
    const n = parseInt(jumpInput.value, 10);
    if (!filtered.length || !n) return;
    idx = Math.min(Math.max(n, 1), filtered.length) - 1;
    showCard();
    jumpInput.blur();
  };
  el('#jumpBtn').onclick = jumpTo;
  jumpInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); jumpTo(); }
  });

  // keyboard support
  document.addEventListener('keydown', (e) => {
    // Ignore keystrokes aimed at a text field — otherwise Space would flip the
    // card instead of typing a space in the search box.
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.key === 'ArrowRight') el('#nextBtn').click();
    if (e.key === 'ArrowLeft') el('#prevBtn').click();
    if (e.key === ' ') { e.preventDefault(); cardEl.classList.toggle('flipped'); }
  });

  // Minimal public API, used only by the search box in index.html.
  // goTo(deckIndex, cardIndex) switches deck, clears the category filter and
  // lands on that exact card, unflipped. cardIndex is the index within
  // deck.cards, which with activeCat "All" is also the index within `filtered`.
  // Mulberry32: a tiny seeded generator, so "Mix #4821" deals the same cards
  // in the same order on every device. Card order is otherwise fixed site-wide
  // (two people revise together by calling out card numbers), and a seeded mix
  // keeps that possible while still interleaving decks.
  function rng(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Play an explicit list of cards. `list` is [{deck, card}] with real objects,
  // so a card that has since been edited or removed simply never appears.
  function runList(mode, list, seed, startIdx) {
    if (!list.length) return false;
    runMode = mode;
    runSeed = seed || 0;
    runDecks = list.map(x => x.deck);
    filtered = list.map(x => x.card);
    order = filtered.map((_, i) => i);
    idx = Math.min(Math.max(0, startIdx || 0), filtered.length - 1);
    activeCat = 'All';
    if (chipsEl) chipsEl.innerHTML = '';
    // No single deck is active any more, so clear the tab highlight — otherwise
    // the sidebar keeps claiming you are in whichever deck you last opened.
    document.querySelectorAll('.deck-tab.active').forEach(b => b.classList.remove('active'));
    showCard();
    return true;
  }

  function everyCard() {
    const out = [];
    DECKS.forEach(deck => deck.cards.forEach(card => out.push({ deck: deck, card: card })));
    return out;
  }

  window.EDAIC = {
    get decks() { return DECKS; },
    get runMode() { return runMode; },
    get runSeed() { return runSeed; },

    // A shuffled run across every deck. Pass a seed to replay an exact mix.
    startMix: function (seed, startIdx) {
      const s = seed || (Math.floor(Math.random() * 9000) + 1000);
      const all = everyCard();
      const rand = rng(s);
      for (let i = all.length - 1; i > 0; i--) {     // Fisher-Yates
        const j = Math.floor(rand() * (i + 1));
        const t = all[i]; all[i] = all[j]; all[j] = t;
      }
      return runList('mix', all, s, startIdx);
    },

    // The cards marked "Not yet". `keys` are "deckId:cardIndex" strings.
    startNeedsWork: function (keys, startIdx) {
      const list = [];
      keys.forEach(k => {
        const at = k.lastIndexOf(':');
        const deck = DECKS.find(d => d.id === k.slice(0, at));
        const card = deck && deck.cards[parseInt(k.slice(at + 1), 10)];
        if (card) list.push({ deck: deck, card: card });
      });
      return runList('needs', list, 0, startIdx);
    },

    // Identify the card on screen, so it can be put in or out of the queue.
    currentKey: function () {
      if (!filtered.length) return null;
      const pos = order[idx];
      const deck = runMode ? runDecks[pos] : DECKS[deckIndex];
      if (!deck) return null;
      const i = deck.cards.indexOf(filtered[pos]);
      return i < 0 ? null : deck.id + ':' + i;
    },

    currentDeckTitle: function () {
      const pos = filtered.length ? order[idx] : 0;
      const deck = runMode ? runDecks[pos] : DECKS[deckIndex];
      return deck ? (deck.emoji ? deck.emoji + ' ' : '') + deck.title : '';
    },

    // Take the card on screen out of the run in progress, so a sequence you
    // are working through shrinks as you clear it rather than keeping cards
    // you have already dealt with. Only applies to a run; a deck is untouched.
    dropCurrent: function () {
      if (!runMode || !filtered.length) return 0;
      const pos = order[idx];
      filtered.splice(pos, 1);
      runDecks.splice(pos, 1);
      order = filtered.map((_, i) => i);
      if (!filtered.length) return 0;
      // Stay at the same position: that is now the next card. Past the end,
      // wrap to the start rather than leaving idx out of range.
      if (idx > filtered.length - 1) idx = 0;
      showCard();
      return filtered.length;
    },

    // Leave a run and return to the deck that was open before it started,
    // rather than stranding the reader on a card the run no longer holds.
    exitRun: function () {
      if (!runMode) return;
      runMode = null;
      runSeed = 0;
      runDecks = [];
      activeCat = 'All';
      loadDeck();
      buildDeckTabs();
      showCard();
    },

    // Does this "deckId:cardIndex" key still point at a real card? Used to
    // drop keys left behind by a renamed deck or a card that has since gone.
    keyExists: function (k) {
      const at = k.lastIndexOf(':');
      const deck = DECKS.find(d => d.id === k.slice(0, at));
      return !!(deck && deck.cards[parseInt(k.slice(at + 1), 10)]);
    },

    cardCount: function () { return filtered.length; },
    cardNumber: function () { return filtered.length ? idx + 1 : 0; },
    goTo: function (di, cardIndex) {
      if (di < 0 || di >= DECKS.length) return;
      runMode = null;
      deckIndex = di;
      activeCat = "All";
      loadDeck();
      buildDeckTabs();
      var pos = order.indexOf(cardIndex);
      if (pos >= 0) { idx = pos; showCard(); }
    }
  };

  restorePosition();
  buildDeckTabs();
  loadDeck();

  // A run restored from storage starts once the decks are built. 'needs' is
  // handed its queue by study.js, which owns that list, so only 'mix' can be
  // revived here; study.js revives the other.
  if (pendingRun && pendingRun.mode === 'mix') {
    window.EDAIC.startMix(pendingRun.seed, pendingRun.idx);
    pendingRun = null;
  }
  window.EDAIC.pendingRun = pendingRun;
  document.dispatchEvent(new CustomEvent('edaic:ready'));
})();
