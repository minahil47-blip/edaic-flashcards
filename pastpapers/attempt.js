/* ---------------------------------------------------------------------------
   Attempting a past paper.

   Adds a T/F pair to every statement, remembers what was chosen, and marks
   the choices green or red when the answers for that question are revealed.
   Works alongside each paper's own reveal script rather than replacing it:
   it watches for the class changes that script makes.
   --------------------------------------------------------------------------- */
(function () {
  'use strict';

  var KEY  = 'edaic-pp-attempt-v1';
  var page = location.pathname.split('/').pop() || 'paper';
  var body = document.body;

  var store = {};
  try { store = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { store = {}; }
  if (!store || typeof store !== 'object') store = {};
  var mine = store[page] || (store[page] = {});
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) {} }

  // --- build the controls --------------------------------------------------

  var items = [];
  var byQ   = {};

  [].slice.call(document.querySelectorAll('.ppl > li')).forEach(function (li) {
    var ans = li.querySelector('.ans');
    var q   = li.parentNode && li.parentNode.closest ? li.parentNode.closest('.ppq') : null;
    if (!ans || !q || !q.id) return;
    if (ans.parentNode !== li) return;            // only a statement's own badge

    // Papers that letter their statements key on the letter, so an answer
    // survives the list being edited. The 2024 recall has no letters, so fall
    // back to position — without this every statement in a question would
    // share one key and overwrite the last.
    var letter = ((li.querySelector('.ol') || {}).textContent || '').replace(/\s+/g, '');
    if (!letter) {
      var sibs = [].slice.call(li.parentNode.children);
      letter = 'n' + sibs.indexOf(li);
    }
    var id = q.id + '-' + letter;

    var truth = ans.classList.contains('t') ? 't'
              : ans.classList.contains('f') ? 'f'
              : 'amb';

    var box = document.createElement('span');
    box.className = 'att';
    box.innerHTML =
      '<button type="button" class="att-b" data-v="t" title="I think this is true">T</button>' +
      '<button type="button" class="att-b" data-v="f" title="I think this is false">F</button>';

    // Immediately before the statement, whatever else the paper puts in the row,
    // so the pair always sits in the same place relative to what it answers.
    var txt = li.querySelector('.txt');
    if (txt) li.insertBefore(box, txt);
    else li.appendChild(box);

    var rec = { li: li, q: q, id: id, truth: truth, box: box };
    items.push(rec);
    (byQ[q.id] || (byQ[q.id] = [])).push(rec);

    box.addEventListener('click', function (e) {
      var b = e.target.closest('.att-b');
      if (!b) return;
      e.preventDefault();
      e.stopPropagation();
      if (mine[id] === b.dataset.v) delete mine[id];   // tapping again clears it
      else mine[id] = b.dataset.v;
      save();
      paint();
    });
  });

  if (!items.length) return;

  // --- the toolbar additions ----------------------------------------------

  var bar = document.querySelector(".pp-toolbar") ||
            (document.getElementById('prog') || {}).parentNode;
  var total = null, clearBtn = null;

  if (bar) {
    clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'att-clear';
    clearBtn.textContent = 'Clear my answers';

    total = document.createElement('span');
    total.className = 'att-total';

    var prog = document.getElementById('prog');
    if (prog) { bar.insertBefore(clearBtn, prog); bar.insertBefore(total, prog); }
    else { bar.appendChild(clearBtn); bar.appendChild(total); }

    clearBtn.addEventListener('click', function () {
      var n = Object.keys(mine).length;
      if (!n) return;
      var msg = 'Clear your answers to all ' + n + ' statement' + (n === 1 ? '' : 's') +
                ' on this paper?\n\nThis cannot be undone. Your answers on the other ' +
                'papers, and your highlights, are not affected.';
      if (!confirm(msg)) return;
      Object.keys(mine).forEach(function (k) { delete mine[k]; });
      save();
      paint();
    });
  }

  // A per-question score, beside that question's reveal button.
  Object.keys(byQ).forEach(function (qid) {
    var q = document.getElementById(qid);
    var rv = q && q.querySelector('.rv');
    var s = document.createElement('span');
    s.className = 'att-score';
    if (rv && rv.parentNode) rv.parentNode.insertBefore(s, rv.nextSibling);
    else if (q) q.appendChild(s);
    byQ[qid].score = s;
  });

  // --- the score summary at the foot of the paper --------------------------

  var summary = document.createElement('section');
  summary.className = 'card att-summary';
  summary.id = 'attSummary';
  var lastQ = document.querySelectorAll('.ppq');
  lastQ = lastQ[lastQ.length - 1];
  var host = lastQ && lastQ.closest ? lastQ.closest('section') : null;
  if (host && host.parentNode) host.parentNode.insertBefore(summary, host.nextSibling);
  else document.querySelector('.wrap').appendChild(summary);

  // --- marking -------------------------------------------------------------

  // A question's answers are showing either because the whole paper is shown,
  // or because this one was revealed on its own.
  function revealed(q) {
    return !body.classList.contains('hide-ans') || q.classList.contains('shown');
  }

  function paint() {
    var attempted = 0, right = 0, markable = 0;

    items.forEach(function (it) {
      var chosen = mine[it.id];
      var btns = it.box.querySelectorAll('.att-b');
      [].slice.call(btns).forEach(function (b) {
        b.classList.remove('on', 'right', 'wrong', 'amb');
      });
      it.li.classList.remove('att-right', 'att-wrong', 'att-amb');
      if (!chosen) return;

      attempted++;
      var b = it.box.querySelector('[data-v="' + chosen + '"]');
      if (!b) return;
      b.classList.add('on');
      if (!revealed(it.q)) return;

      if (it.truth === 'amb') {
        // The key itself is doubtful, so neither answer can be called wrong.
        b.classList.add('amb');
        it.li.classList.add('att-amb');
      } else {
        markable++;
        if (chosen === it.truth) { right++; b.classList.add('right'); it.li.classList.add('att-right'); }
        else { b.classList.add('wrong'); it.li.classList.add('att-wrong'); }
      }
    });

    Object.keys(byQ).forEach(function (qid) {
      var list = byQ[qid], s = list.score;
      if (!s) return;
      var q = document.getElementById(qid);
      var done = list.filter(function (it) { return mine[it.id]; });
      var scorable = done.filter(function (it) { return it.truth !== 'amb'; });
      if (!q || !revealed(q) || !scorable.length) { s.className = 'att-score'; s.textContent = ''; return; }
      var ok = scorable.filter(function (it) { return mine[it.id] === it.truth; }).length;
      s.className = 'att-score on' + (ok === scorable.length ? ' perfect' : '');
      s.innerHTML = 'you scored <b>' + ok + ' / ' + scorable.length + '</b>';
    });

    if (total) {
      if (!attempted) total.innerHTML = '';
      else if (!markable) total.innerHTML = '<b>' + attempted + '</b> answered of ' + items.length;
      else total.innerHTML = '<b>' + right + ' / ' + markable + '</b> correct · ' +
                             attempted + ' answered of ' + items.length;
    }
    if (clearBtn) clearBtn.disabled = !attempted;

    drawSummary(attempted, right, markable);
  }

  function drawSummary(attempted, right, markable) {
    var waiting = attempted - markable -
                  items.filter(function (it) { return mine[it.id] && revealed(it.q) && it.truth === 'amb'; }).length;
    var doubtful = items.filter(function (it) { return mine[it.id] && revealed(it.q) && it.truth === 'amb'; }).length;

    if (!attempted) {
      summary.innerHTML =
        '<h2>Your score</h2>' +
        '<p class="att-empty">Mark each statement <b>T</b> or <b>F</b> as you work through the paper. ' +
        'Reveal a question to have your answers marked; your score for the whole paper builds up here.</p>';
      return;
    }

    var pct = markable ? Math.round((right / markable) * 100) : null;
    var band = pct === null ? '' : pct >= 70 ? ' good' : pct >= 50 ? ' fair' : ' poor';

    var lines = [];
    if (markable) lines.push('<li><b>' + markable + '</b> of your answers have been marked</li>');
    if (waiting > 0) lines.push('<li><b>' + waiting + '</b> answered, but not yet revealed — reveal those questions to be marked on them</li>');
    if (doubtful) lines.push('<li><b>' + doubtful + '</b> left out of the score, because the recalled key itself is doubtful</li>');
    lines.push('<li><b>' + (items.length - attempted) + '</b> of the ' + items.length + ' statements on this paper not yet answered</li>');

    // Questions worth going back to: marked, and half wrong or worse.
    var weak = [];
    Object.keys(byQ).forEach(function (qid) {
      var q = document.getElementById(qid);
      if (!q || !revealed(q)) return;
      var scorable = byQ[qid].filter(function (it) { return mine[it.id] && it.truth !== 'amb'; });
      if (!scorable.length) return;
      var ok = scorable.filter(function (it) { return mine[it.id] === it.truth; }).length;
      if (ok / scorable.length <= 0.5) {
        var n = (q.querySelector('.ppn') || {}).textContent || qid.replace('q', '');
        weak.push({ n: n.trim(), id: qid, ok: ok, of: scorable.length });
      }
    });

    var html =
      '<h2>Your score</h2>' +
      (markable
        ? '<p class="att-big' + band + '"><b>' + right + '</b> <span>/ ' + markable + ' marked</span>' +
          ' <em>' + pct + '%</em></p>'
        : '<p class="att-big"><span>nothing marked yet</span></p>') +
      '<ul class="att-lines">' + lines.join('') + '</ul>';

    if (weak.length) {
      html += '<div class="att-weak"><h3>Worth going back to</h3>' +
              '<p>Questions where you got half or fewer right.</p><div class="att-weak-ix">' +
              weak.map(function (w) {
                return '<a href="#' + w.id + '">' + w.n + ' <span>' + w.ok + '/' + w.of + '</span></a>';
              }).join('') + '</div></div>';
    }

    html += '<p class="att-note">EDAIC gives <b>+1 for each correct statement and takes nothing off for a wrong one</b>, ' +
            'so an unanswered statement scores exactly what a wrong one does. Always commit to an answer.</p>';

    summary.innerHTML = html;
  }

  // The paper's own script reveals by changing classes; follow it rather than
  // duplicating its buttons.
  var mo = new MutationObserver(paint);
  mo.observe(body, { attributes: true, attributeFilter: ['class'] });
  [].slice.call(document.querySelectorAll('.ppq')).forEach(function (q) {
    mo.observe(q, { attributes: true, attributeFilter: ['class'] });
  });

  paint();
})();
