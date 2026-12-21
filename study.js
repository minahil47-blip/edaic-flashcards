// study.js — the revision layer on top of the card engine.
//
// Adds, all on the home page only:
//   · Mix all decks   — one shuffled run across every deck, seeded so a mix
//                       can be repeated or called out to a study partner
//   · Needs work      — cards marked "Not yet" collect into their own run
//   · Got it / Not yet — rating buttons on the answer side of every card
//   · Resume line     — says which card you are being returned to
//   · Start here      — three ways in, shown only on a first visit
//   · Side rail       — progress and run controls, on wide screens only
//
// app.js owns the cards; this file owns the lists and the surrounding UI.
// They meet at window.EDAIC (startMix, startNeedsWork, currentKey, …).

(function () {
  'use strict';

  var NEEDS_KEY   = 'edaic-needswork-v1';   // { "deckId:cardIndex": timestamp }
  var REVISED_KEY = 'edaic-revised-v1';     // written by revised.js
  var POS_KEY     = 'edaic-last-card-v1';   // written by app.js
  var SEEN_KEY    = 'edaic-seen-v1';        // set once the app has been used

  // ---- storage ------------------------------------------------------------
  // Every read is defensive: a private window, a full quota or a half-written
  // value must leave the app usable rather than blank.
  function read(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }
  function write(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (e) { return false; }
  }

  function needs() {
    var v = read(NEEDS_KEY, {});
    if (!v || typeof v !== 'object') return {};
    // Drop keys that no longer resolve to a card, or the count shown on the
    // button would stay above the number of cards the run can actually deal.
    if (API && API.keyExists) {
      var live = {}, dropped = false;
      Object.keys(v).forEach(function (k) {
        if (API.keyExists(k)) live[k] = v[k]; else dropped = true;
      });
      if (dropped) { write(NEEDS_KEY, live); return live; }
    }
    return v;
  }
  function needsKeys()  { return Object.keys(needs()); }
  function needsCount() { return needsKeys().length; }

  function revised() {
    var v = read(REVISED_KEY, {});
    return { n: (v && v.n) || {}, d: (v && v.d) || {} };
  }

  // ---- small helpers ------------------------------------------------------
  function elt(tag, cls, html) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  }
  function on(e, ev, fn) { if (e) e.addEventListener(ev, fn); }
  function $(sel) { return document.querySelector(sel); }

  var API = window.EDAIC;
  if (!API || !API.decks || !API.decks.length) return;   // no decks: nothing to do

  var totalCards = API.decks.reduce(function (n, d) { return n + d.cards.length; }, 0);
  var totalDecks = API.decks.length;
  var totalNotes = document.querySelectorAll('#sidebar a[href^="notes/"]').length;

  // =========================================================================
  // 1. Rating buttons on the answer side
  // =========================================================================
  // The card flips on click, so each button must stop its click reaching the
  // card — otherwise rating a card also flips it back to the question.
  var rateRow = null;

  function buildRating() {
    var back = $('.face.back');
    if (!back || back.querySelector('.rate')) return;

    rateRow = elt('div', 'rate',
      '<button type="button" class="rate-btn got" data-rate="got">Got it</button>' +
      '<button type="button" class="rate-btn not" data-rate="not">Not yet</button>');

    // Sits above the "tap to flip back" hint so it is reachable without
    // scrolling past the answer on a long MCQ card.
    var hint = back.querySelector('.hint');
    if (hint) back.insertBefore(rateRow, hint); else back.appendChild(rateRow);

    rateRow.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-rate]') : null;
      if (!b) return;
      e.stopPropagation();
      e.preventDefault();
      rate(b.dataset.rate);
    });
  }

  function rate(verdict) {
    var key = API.currentKey && API.currentKey();
    if (!key) return;

    var q = needs();
    if (verdict === 'not') q[key] = Date.now();
    else delete q[key];
    write(NEEDS_KEY, q);

    refresh();

    // Inside a Needs work run, clearing a card takes it out of the run there
    // and then, so the sequence shrinks as you work through it. "Not yet"
    // leaves the card in, since it still needs work and should come round
    // again. A mix is left alone: its order is what its seed reproduces.
    if (verdict === 'got' && API.runMode === 'needs' && API.dropCurrent) {
      var left = API.dropCurrent();
      refresh();
      if (!left) {
        // Nothing left in the run, so leave it rather than sitting on a card
        // that is no longer part of it.
        if (API.exitRun) API.exitRun();
        refresh();
        flash('Needs work is empty — back to your deck');
      } else {
        flash('Cleared · ' + left + (left === 1 ? ' card left' : ' cards left'));
      }
      return;
    }

    flash(verdict === 'not' ? 'Added to Needs work' : 'Cleared from Needs work');

    var next = $('#nextBtn');
    if (next) setTimeout(function () { next.click(); }, 160);
  }

  // A brief line under the card, rather than an alert that has to be dismissed.
  var flashEl = null, flashTimer = null;
  function flash(text) {
    if (!flashEl) {
      flashEl = elt('div', 'study-flash');
      var root = $('#app-root');
      if (root) root.appendChild(flashEl); else return;
    }
    flashEl.textContent = text;
    flashEl.classList.add('on');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { flashEl.classList.remove('on'); }, 1600);
  }

  // Mark the rating buttons to show where the card on screen already stands.
  function syncRating() {
    if (!rateRow) return;
    var key = API.currentKey && API.currentKey();
    var marked = key && needs()[key];
    var notBtn = rateRow.querySelector('[data-rate="not"]');
    if (notBtn) {
      notBtn.classList.toggle('is-on', !!marked);
      notBtn.textContent = marked ? 'In Needs work' : 'Not yet';
    }
  }

  // =========================================================================
  // 2. Sidebar: Mix all decks, and the Needs work queue
  // =========================================================================
  var mixBtn, needsBtn, newMixBtn;

  function buildSidebarActions() {
    var picker = $('#deckPicker');
    if (!picker || !picker.parentNode) return;

    var box = elt('div', 'study-actions');
    box.innerHTML =
      '<button type="button" class="study-btn mix" id="mixBtn">' +
        '<b>🔀 Mix all decks</b>' +
        '<span>' + totalCards.toLocaleString() + ' cards from all ' + totalDecks + ' decks, shuffled</span>' +
      '</button>' +
      '<button type="button" class="study-btn needs" id="needsBtn">' +
        '<b>⚠️ Needs work <span class="study-count" id="needsCount">0</span></b>' +
        '<span id="needsHint">Cards you marked “Not yet” collect here</span>' +
      '</button>';

    picker.parentNode.insertBefore(box, picker);

    mixBtn   = $('#mixBtn');
    needsBtn = $('#needsBtn');

    on(mixBtn, 'click', function () {
      // Clicking Mix while already mixing deals a fresh shuffle, which is the
      // obvious meaning of pressing it twice.
      API.startMix();
      closePickers();
      refresh();
    });

    on(needsBtn, 'click', function () {
      var keys = needsKeys();
      if (!keys.length) { flash('Nothing in Needs work yet'); return; }
      API.startNeedsWork(keys);
      closePickers();
      refresh();
    });
  }

  // The deck pickers are drawers; starting a run should close them the same
  // way choosing a deck does.
  function closePickers() {
    ['#deckPicker', '#mcqPicker'].forEach(function (sel) {
      var d = $(sel);
      if (d) d.open = false;
    });
    document.body.classList.remove('nav-open');
  }

  // =========================================================================
  // 3. Resume line, and Start here
  // =========================================================================
  function buildResume() {
    var progress = $('#progress');
    if (!progress || !progress.parentNode) return;

    var saved = read(POS_KEY, null);
    var startedMidway = saved && (parseInt(saved.idx, 10) || 0) > 0;
    if (!startedMidway) return;

    var line = elt('div', 'resume-line');
    line.innerHTML =
      '<span>↩ Picking up where you left off</span>' +
      '<button type="button" id="resumeReset">Start from the first card</button>';
    progress.parentNode.insertBefore(line, progress.nextSibling);

    on($('#resumeReset'), 'click', function () {
      var jump = $('#jumpInput'), go = $('#jumpBtn');
      if (jump && go) { jump.value = '1'; go.click(); }
      line.remove();
    });

    // It has done its job once you move: no reason to keep sitting there.
    ['#nextBtn', '#prevBtn'].forEach(function (sel) {
      on($(sel), 'click', function () { if (line.parentNode) line.remove(); });
    });
  }

  function firstVisit() {
    if (read(SEEN_KEY, null)) return false;
    var r = revised();
    if (Object.keys(r.n).length || Object.keys(r.d).length || needsCount()) return false;

    // app.js saves a position the moment it draws its first card, and it runs
    // before this file — so a saved position is NOT evidence the app has been
    // used. Only a position that has moved off card 1 of the opening deck is.
    var saved = read(POS_KEY, null);
    if (!saved) return true;
    if (saved.run) return false;
    var untouched = (parseInt(saved.idx, 10) || 0) === 0 &&
                    (!saved.deck || saved.deck === API.decks[0].id);
    return untouched;
  }

  // Three ways in, for someone who has just arrived in front of 46 decks and
  // 87 notes. Drawn from the syllabus map's own priority order.
  var START_DECKS = ['cvs-core', 'pharmacology', 'airway'];

  function buildStartHere() {
    if (!firstVisit()) return;
    var root = $('#app-root');
    if (!root || !root.parentNode) return;

    var picks = START_DECKS
      .map(function (id) { return API.decks.findIndex(function (d) { return d.id === id; }); })
      .filter(function (i) { return i >= 0; })
      .slice(0, 3);
    if (!picks.length) picks = [0];

    var box = elt('div', 'start-here');
    box.innerHTML =
      '<div class="sh-head"><b>New here?</b> Three ways to start.' +
        '<button type="button" class="sh-x" id="shClose" aria-label="Dismiss">×</button></div>' +
      '<div class="sh-row">' +
        picks.map(function (i) {
          var d = API.decks[i];
          return '<button type="button" class="sh-btn" data-deck="' + i + '">' +
                 (d.emoji ? d.emoji + ' ' : '') + d.title +
                 '<span>' + d.cards.length + ' cards</span></button>';
        }).join('') +
        '<button type="button" class="sh-btn alt" data-mix="1">🔀 Mix everything<span>all ' + totalDecks + ' decks</span></button>' +
      '</div>';

    root.parentNode.insertBefore(box, root);

    box.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      if (b.id === 'shClose') { dismissStart(box); return; }
      if (b.dataset.mix) { API.startMix(); refresh(); dismissStart(box); return; }
      if (b.dataset.deck != null) {
        API.goTo(parseInt(b.dataset.deck, 10), 0);
        refresh();
        dismissStart(box);
      }
    });
  }

  function dismissStart(box) {
    write(SEEN_KEY, Date.now());
    if (box && box.parentNode) box.remove();
  }

  // =========================================================================
  // 4. The side rail — wide screens only
  // =========================================================================
  var rail;

  function buildRail() {
    var main = $('#main');
    if (!main) return;
    rail = elt('aside', 'rail');
    rail.id = 'rail';
    rail.innerHTML =
      '<div class="rail-card" id="railNow"></div>' +
      '<div class="rail-card" id="railProgress"></div>';
    var foot = main.querySelector('footer');
    if (foot) main.insertBefore(rail, foot); else main.appendChild(rail);

    rail.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!b) return;
      if (b.dataset.act === 'mix')   { API.startMix(); refresh(); }
      if (b.dataset.act === 'needs') {
        var keys = needsKeys();
        if (keys.length) { API.startNeedsWork(keys); refresh(); }
      }
      if (b.dataset.act === 'clear-needs') {
        if (!needsCount()) return;
        if (window.confirm('Empty the Needs work queue?\n\nThis cannot be undone, and does not affect your revised ticks.')) {
          write(NEEDS_KEY, {});
          refresh();
          flash('Needs work emptied');
        }
      }
    });
  }

  function bar(done, total) {
    var pct = total ? Math.round((done / total) * 100) : 0;
    return '<div class="rail-bar"><i style="width:' + pct + '%"></i></div>';
  }

  function renderRail() {
    if (!rail) return;

    var mode = API.runMode;
    var now = $('#railNow');
    if (now) {
      now.innerHTML =
        '<h4>Now revising</h4>' +
        '<p class="rail-now">' +
          (mode === 'mix'   ? '🔀 Mix #' + API.runSeed :
           mode === 'needs' ? '⚠️ Needs work' :
                              (API.currentDeckTitle() || '—')) +
        '</p>' +
        '<p class="rail-sub">' +
          (API.cardCount() ? 'Card ' + API.cardNumber() + ' of ' + API.cardCount() : 'No cards') +
          (mode === 'mix' ? ' · the same mix number deals the same cards on any device' : '') +
        '</p>' +
        '<div class="rail-btns">' +
          '<button type="button" data-act="mix">' + (mode === 'mix' ? 'New mix' : '🔀 Mix all decks') + '</button>' +
          '<button type="button" data-act="needs"' + (needsCount() ? '' : ' disabled') + '>⚠️ Needs work · ' + needsCount() + '</button>' +
        '</div>';
    }

    var r = revised();
    var nDone = Object.keys(r.n).length, dDone = Object.keys(r.d).length;
    var prog = $('#railProgress');
    if (prog) {
      prog.innerHTML =
        '<h4>Your progress</h4>' +
        '<p class="rail-stat"><span>Notes revised</span><b>' + nDone + ' / ' + totalNotes + '</b></p>' + bar(nDone, totalNotes) +
        '<p class="rail-stat"><span>Decks revised</span><b>' + dDone + ' / ' + totalDecks + '</b></p>' + bar(dDone, totalDecks) +
        '<p class="rail-stat"><span>Needs work</span><b>' + needsCount() + ' card' + (needsCount() === 1 ? '' : 's') + '</b></p>' +
        (needsCount() ? '<button type="button" class="rail-clear" data-act="clear-needs">Empty the queue</button>' : '') +
        '<p class="rail-foot">Saved on this device only.</p>';
    }
  }

  // =========================================================================
  // 5. Keeping everything in step
  // =========================================================================
  function refresh() {
    var n = needsCount();
    var c = $('#needsCount');
    if (c) c.textContent = n;
    if (needsBtn) needsBtn.classList.toggle('is-empty', !n);
    var hint = $('#needsHint');
    if (hint) hint.textContent = n
      ? n + ' card' + (n === 1 ? '' : 's') + ' to come back to'
      : 'Cards you marked “Not yet” collect here';
    if (mixBtn) mixBtn.classList.toggle('is-on', API.runMode === 'mix');
    if (needsBtn) needsBtn.classList.toggle('is-on', API.runMode === 'needs');
    syncRating();
    renderRail();
  }

  // The engine has no change event, so watch the one element it always
  // rewrites. Cheaper and more reliable than polling.
  function watchCard() {
    var p = $('#progress');
    if (!p || !window.MutationObserver) return;
    new MutationObserver(function () { syncRating(); renderRail(); })
      .observe(p, { childList: true, characterData: true, subtree: true });
  }

  // =========================================================================
  // 6. Offline bar — out of the way, and only when it has something to say
  // =========================================================================
  // It was the first thing under the title, which is the most valuable space
  // on the page, to report that caching is working. Move it to the foot of the
  // sidebar and keep it hidden while everything is fine — unless it is
  // offering the install button, which is worth seeing.
  function tidyOffline() {
    var bar = $('#offlineBar');
    var sidebar = $('#sidebar');
    if (!bar || !sidebar) return;
    sidebar.appendChild(bar);
    bar.classList.add('tidy');

    function apply() {
      var install = $('#installBtn');
      var canInstall = install && !install.hidden;
      var quiet = bar.classList.contains('ok');   // "saved for offline" — no news
      bar.classList.toggle('muted', quiet && !canInstall);
    }
    new MutationObserver(apply).observe(bar, { attributes: true, childList: true, subtree: true });
    apply();
  }

  // =========================================================================
  function init() {
    buildRating();
    buildSidebarActions();
    buildRail();
    buildResume();
    buildStartHere();
    tidyOffline();
    watchCard();

    // A "Needs work" run that was in progress when the app closed: app.js
    // cannot rebuild it, because this file owns the queue.
    var pending = API.pendingRun;
    if (pending && pending.mode === 'needs') {
      var keys = needsKeys();
      if (keys.length) API.startNeedsWork(keys, pending.idx);
    }

    refresh();

    // Revised ticks and the queue can both change in another tab.
    window.addEventListener('storage', refresh);
    document.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('.rp-tick, [data-rp]')) {
        setTimeout(refresh, 0);
      }
    }, true);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
