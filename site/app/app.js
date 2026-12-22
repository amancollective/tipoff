/* Tipoff's dashboard: this week's feed, your companies, signals and settings. On GitHub Pages (or
   with #demo) it runs a demo: the same code, with a made-up watch list and pretend job boards,
   news and websites, kept in this tab. Nothing in it is real and nothing is sent. */
(function () {
  'use strict';
  var E = window.TipoffEngine;
  if (location.hash.indexOf('#demo') === 0) { try { sessionStorage.setItem('tipoff-demo', '1'); } catch (e) { /* private mode */ } history.replaceState(null, '', location.pathname + '#/'); }
  var DEMO = location.hostname.endsWith('github.io') || location.protocol === 'file:' || (function () { try { return sessionStorage.getItem('tipoff-demo') === '1'; } catch (e) { return false; } })();
  var S = null, D = null, CLOCK = null;
  var ui = { busy: false, q: '', kind: 'all', cstate: 'all' };
  var $ = function (id) { return document.getElementById(id); };
  function el(tag, attrs, kids) {
    var n = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') n.textContent = v; else if (k === 'class') n.className = v; else if (k.slice(0, 2) === 'on') n.addEventListener(k.slice(2), v);
      else if (k === 'value') n.value = v; else if (k === 'checked' || k === 'disabled' || k === 'selected') n[k] = Boolean(v); else n.setAttribute(k, v === true ? '' : v);
    });
    (kids || []).forEach(function (c) { if (c !== null && c !== undefined && c !== false) n.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c); });
    return n;
  }
  function toast(t) { var x = $('toast'); x.textContent = t; x.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(function () { x.hidden = true; }, 6500); }
  function head(title, acts, sub) { return el('div', { class: 'head' }, [el('div', {}, [el('h1', { text: title }), sub ? el('p', { class: 'meta', text: sub }) : null]), el('div', { class: 'acts' }, acts || [])]); }
  function field(label, input, hint) { return el('label', {}, [label, hint ? el('span', { class: 'hint', text: hint }) : null, input]); }
  function now() { return DEMO ? CLOCK.t : Date.now(); }
  function ago(iso) { var s = Math.round((now() - Date.parse(iso)) / 1000); if (s < 3600) return Math.max(1, Math.round(s / 60)) + ' min ago'; if (s < 86400) return Math.round(s / 3600) + ' h ago'; var d = Math.round(s / 86400); return d === 1 ? 'yesterday' : d + ' days ago'; }
  function niceDate(iso) { return iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: S.settings.tz }) : ''; }
  function copy(text) { navigator.clipboard.writeText(text).then(function () { toast('Copied.'); }, function () { toast('Your browser didn\'t allow copying. Select it instead.'); }); }
  function initials(n) { return String(n || '').split(/\s+/).map(function (w) { return w[0] || ''; }).slice(0, 2).join('').toUpperCase(); }
  function company(id) { return S.companies.find(function (c) { return c.id === id; }); }

  async function call(method, path, body) {
    var r;
    if (DEMO) {
      r = await E.core.dashboard(D, method, path, body || {});
      if (!r) r = { status: 404, data: { error: 'Not found.' } };
      r = JSON.parse(JSON.stringify(r));
    } else {
      var res = await fetch(path, { method: method, credentials: 'same-origin', headers: Object.assign({ 'X-Tipoff': '1' }, body !== undefined ? { 'Content-Type': 'application/json' } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
      var data = {};
      try { data = await res.json(); } catch (e) { /* not JSON */ }
      if (res.status === 401) { showLogin(); throw new Error(data.error || 'Please sign in.'); }
      r = { status: res.status, data: data };
    }
    if (r.status >= 400) throw new Error(r.data.error || 'Something went wrong. Try again.');
    return r.data;
  }
  async function act(method, path, body, done) {
    if (ui.busy) return null;
    ui.busy = true;
    try { var r = await call(method, path, body); S = await call('GET', '/api/state'); var msg = typeof done === 'function' ? done(r) : done; if (msg) toast(msg); return r; } catch (e) { toast(e.message); return null; } finally { ui.busy = false; render(); }
  }
  async function demoSetup() {
    CLOCK = { t: E.sim.DEMO_NOW };
    D = await E.core.Tipoff.create({ store: new E.store.Store({ now: function () { return CLOCK.t; } }), now: function () { return CLOCK.t; }, secret: 'demo-secret', demo: true });
    await E.sim.demoSetup(D, CLOCK);
    S = await D.state();
  }

  function route() { var h = location.hash.replace(/^#\/?/, ''); return (h || 'feed').split('/'); }
  function render() {
    if (!S) return;
    $('shell').hidden = false;
    $('demo-bar').hidden = !DEMO;
    var v = route();
    var nav = { company: 'companies' }[v[0]] || v[0];
    document.querySelectorAll('[data-nav]').forEach(function (a) { a.classList.toggle('on', a.getAttribute('data-nav') === nav); });
    var fresh = S.feed.filter(function (x) { return x.state === 'new'; }).length;
    $('n-feed').textContent = fresh ? String(fresh) : ''; $('n-feed').hidden = !fresh;
    var main = $('main');
    var keep = document.activeElement && main.contains(document.activeElement) ? document.activeElement.id : null;
    main.textContent = '';
    var page;
    if (v[0] === 'companies') page = companiesPage();
    else if (v[0] === 'company' && company(v[1])) page = companyPage(company(v[1]));
    else if (v[0] === 'signals') page = signalsPage();
    else if (v[0] === 'settings') page = settingsPage();
    else if (v[0] === 'logs') page = logsPage();
    else page = feedPage();
    main.appendChild(page);
    if (keep && $(keep)) $(keep).focus();
  }

  /* -------------------------------------------------------------------- feed */
  function kindTag(k) { return el('span', { class: 'kind ' + k, text: S.kinds[k] }); }
  function person(p) {
    return el('div', { class: 'person' }, [el('span', { class: 'av', text: initials(p.name) }), el('span', { class: 'pmain' }, [el('b', { text: p.name }), el('span', { class: 'meta', text: p.title || '' })]), el('span', { class: 'pmail' }, [el('a', { href: 'mailto:' + p.email, text: p.email }), p.verified ? el('span', { class: 'ok-text small', text: ' verified' }) : null])]);
  }
  function actions(x) {
    return el('div', { class: 'acts' }, [
      el('button', { class: 'btn small primary', type: 'button', text: x.state === 'sent' ? 'Send again' : 'Send to CRM', onclick: function () { act('POST', '/api/companies/' + x.id + '/send', {}, x.name + ' went to your CRM with its reasons and people.'); } }),
      x.state !== 'contacted' ? el('button', { class: 'btn small', type: 'button', text: 'Contacted', onclick: function () { act('POST', '/api/companies/' + x.id + '/state', { state: 'contacted' }, 'Marked as contacted.'); } }) : null,
      el('button', { class: 'btn small', type: 'button', text: 'Snooze 2 weeks', onclick: function () { act('POST', '/api/companies/' + x.id + '/state', { state: 'snoozed', days: 14 }, 'Snoozed. It comes back in two weeks, or sooner if something new happens.'); } }),
      el('button', { class: 'btn small', type: 'button', text: 'Not a fit', onclick: function () { act('POST', '/api/companies/' + x.id + '/state', { state: 'dismissed' }, 'Taken off the feed.'); } }),
    ]);
  }
  function feedCard(x) {
    var others = x.signals.filter(function (s) { return s.id !== x.why.id; });
    return el('article', { class: 'card lead' }, [
      el('div', { class: 'row' }, [el('div', {}, [el('h2', {}, [el('a', { href: '#/company/' + x.id, text: x.name })]), el('p', { class: 'meta', text: [x.industry, x.size ? x.size + ' staff' : '', x.domain].filter(Boolean).join(' · ') })]), el('span', { class: 'tags' }, [x.state !== 'new' ? el('span', { class: 'st', text: S.states[x.state] }) : null, el('span', { class: 'score', title: 'How strong and recent the signals are', text: String(x.score) })])]),
      el('div', { class: 'why' }, [el('div', { class: 'why-head' }, [kindTag(x.why.kind), el('b', { text: x.why.title })]), x.why.detail ? el('p', { text: x.why.detail }) : null, el('span', { class: 'meta' }, [x.why.source + ' · ' + niceDate(x.why.at) + ' ', x.why.url ? el('a', { href: x.why.url, target: '_blank', rel: 'noopener noreferrer', text: 'Source' }) : null])]),
      others.length ? el('ul', { class: 'more' }, others.map(function (s) { return el('li', {}, [kindTag(s.kind), ' ' + s.title + ' · ' + niceDate(s.at)]); })) : null,
      x.contacts.length ? el('div', { class: 'people' }, x.contacts.slice(0, 3).map(person)) : el('p', { class: 'meta' }, ['No people yet. ', el('button', { class: 'link', type: 'button', text: 'Find people', onclick: function () { act('POST', '/api/companies/' + x.id + '/people', {}, function (r) { return r.added ? 'Found ' + r.added + ' people.' : 'Hunter found nobody new in your departments.'; }); } })]),
      actions(x),
    ]);
  }
  function feedPage() {
    var csv = async function () { var r = await act('GET', '/api/feed.csv'); if (!r) return; var a = el('a', { href: URL.createObjectURL(new Blob(['\uFEFF' + r.csv], { type: 'text/csv' })), download: 'tipoff-' + S.today + '.csv' }); document.body.appendChild(a); a.click(); a.remove(); };
    return el('div', {}, [head('This week', [el('button', { class: 'btn', type: 'button', text: 'Check now', onclick: function () { act('POST', '/api/check', {}, function (r) { return r.found ? 'Found ' + r.found + ' new signal' + (r.found === 1 ? '' : 's') + '.' : 'Nothing new since the last check.'; }); } }), el('button', { class: 'btn', type: 'button', text: 'Download CSV', onclick: csv })], S.feed.length + ' companies in ' + S.settings.niche + ' with a reason to talk in the last ' + S.settings.freshDays + ' days, strongest first.'),
      S.feed.length ? el('div', {}, S.feed.map(feedCard)) : el('p', { class: 'card meta', text: 'No signals yet. Add companies and their job boards, and a news feed or two under Settings.' }),
    ]);
  }

  /* --------------------------------------------------------------- companies */
  function companiesPage() {
    var q = el('input', { id: 'co-search', type: 'search', placeholder: 'Find a company', value: ui.q, oninput: function () { ui.q = q.value; render(); } });
    var list = S.companies.filter(function (c) { return (ui.cstate === 'all' || c.state === ui.cstate) && (!ui.q || (c.name + ' ' + c.domain).toLowerCase().indexOf(ui.q.toLowerCase()) >= 0); });
    var f = { name: el('input', { id: 'nc-name' }), domain: el('input', { id: 'nc-domain', placeholder: 'northwind.com' }), gh: el('input', { id: 'nc-gh', placeholder: 'Board name' }), lv: el('input', { id: 'nc-lv', placeholder: 'Board name' }), ab: el('input', { id: 'nc-ab', placeholder: 'Board name' }) };
    var csv = el('textarea', { id: 'co-csv', rows: 3, placeholder: 'name,domain,industry,size,greenhouse,lever,ashby\nNorthwind,northwind.com,Fintech,84,northwind,,' });
    var file = el('input', { type: 'file', accept: '.csv,text/csv', onchange: function () { var x = file.files[0]; if (x) x.text().then(function (t) { csv.value = t; }); } });
    var tabs = [['all', 'All']].concat(Object.keys(S.states).map(function (k) { return [k, S.states[k]]; }));
    return el('div', {}, [head('Companies', [q], S.companies.length + ' companies on your list.'),
      el('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, tabs.map(function (t) { return el('button', { type: 'button', class: ui.cstate === t[0] ? 'on' : '', 'aria-pressed': ui.cstate === t[0] ? 'true' : 'false', text: t[1], onclick: function () { ui.cstate = t[0]; render(); } }); })),
      el('div', { class: 'card table-wrap' }, [list.length ? el('table', {}, [el('thead', {}, [el('tr', {}, ['Company', 'Watching', 'Signals', 'State'].map(function (x) { return el('th', { text: x }); }))]), el('tbody', {}, list.map(function (c) {
        var n = S.signals.filter(function (s) { return s.company === c.id; }).length;
        return el('tr', {}, [el('td', {}, [el('a', { href: '#/company/' + c.id, text: c.name }), el('span', { class: 'meta', text: c.domain ? ' ' + c.domain : '' })]), el('td', { class: 'meta', text: Object.keys(c.boards).map(function (b) { return S.boards[b]; }).concat(c.domain ? ['website'] : []).join(', ') || 'news only' }), el('td', { text: String(n) }), el('td', {}, [el('span', { class: 'st', text: S.states[c.state] })])]);
      }))]) : el('p', { class: 'meta', text: 'None here.' })]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/companies', { name: f.name.value, domain: f.domain.value, boards: { greenhouse: f.gh.value, lever: f.lv.value, ashby: f.ab.value } }, 'Added. Tipoff looks at it on the next check.'); } }, [el('h2', { text: 'Add a company' }), el('div', { class: 'two-col' }, [field('Name', f.name), field('Website', f.domain)]), el('div', { class: 'inline' }, [field('Greenhouse', f.gh), field('Lever', f.lv), field('Ashby', f.ab)]), el('p', { class: 'meta', text: 'The board name is in the address of the company\'s careers page: boards.greenhouse.io/northwind, jobs.lever.co/northwind or jobs.ashbyhq.com/northwind.' }), el('div', {}, [el('button', { class: 'btn primary', type: 'submit', text: 'Add company' })])]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Import companies' }), el('p', { class: 'meta', text: 'A CSV with name and domain, and industry, size, greenhouse, lever and ashby if you have them.' }), file, csv, el('div', {}, [el('button', { class: 'btn', type: 'button', text: 'Import', onclick: function () { act('POST', '/api/companies/import', { text: csv.value }, function (r) { return 'Added ' + r.added + (r.skipped ? ', skipped ' + r.skipped : '') + '.'; }); } })])]),
    ]);
  }
  function companyPage(c) {
    var sig = S.signals.filter(function (s) { return s.company === c.id; });
    var people = S.contacts.filter(function (p) { return p.company === c.id; });
    var f = { name: el('input', { id: 'c-name', value: c.name }), domain: el('input', { id: 'c-domain', value: c.domain }), industry: el('input', { id: 'c-ind', value: c.industry }), size: el('input', { id: 'c-size', value: c.size }), gh: el('input', { id: 'c-gh', value: c.boards.greenhouse || '' }), lv: el('input', { id: 'c-lv', value: c.boards.lever || '' }), ab: el('input', { id: 'c-ab', value: c.boards.ashby || '' }), notes: el('textarea', { id: 'c-notes', rows: 2, value: c.notes }) };
    var p = { name: el('input', { id: 'p-name' }), title: el('input', { id: 'p-title' }), email: el('input', { id: 'p-email', type: 'email' }) };
    var item = S.feed.find(function (x) { return x.id === c.id; });
    return el('div', {}, [head(c.name, [el('button', { class: 'btn', type: 'button', text: 'Check now', onclick: function () { act('POST', '/api/companies/' + c.id + '/check', {}, function (r) { return r.found ? 'Found ' + r.found + ' new.' : 'Nothing new.'; }); } })], [c.industry, c.size ? c.size + ' staff' : '', c.domain, S.states[c.state]].filter(Boolean).join(' · ')),
      item ? actions(item) : null,
      el('div', { class: 'card' }, [el('h2', { text: 'Signals' }), sig.length ? el('div', {}, sig.map(function (s) { return el('div', { class: 'sig' }, [el('div', { class: 'why-head' }, [kindTag(s.kind), el('b', { text: s.title })]), s.detail ? el('p', { text: s.detail }) : null, el('span', { class: 'meta' }, [s.source + ' · ' + niceDate(s.at) + ' ', s.url ? el('a', { href: s.url, target: '_blank', rel: 'noopener noreferrer', text: 'Source' }) : null])]); })) : el('p', { class: 'meta', text: 'Nothing yet.' }),
        el('p', { class: 'meta', text: 'Last looked: job boards ' + (c.checked.jobs ? ago(c.checked.jobs) : Object.keys(c.boards).length ? 'not yet' : 'none set') + ', website ' + (c.checked.site ? ago(c.checked.site) : 'not yet') + '.' + (c.tools && c.tools.length ? ' Its site uses ' + c.tools.join(', ') + '.' : '') + (c.errors ? ' The last ' + c.errors + ' looks had errors; see Logs.' : '') })]),
      el('div', { class: 'card' }, [el('div', { class: 'row' }, [el('h2', { text: 'People' }), el('button', { class: 'btn small', type: 'button', text: 'Find people with Hunter', onclick: function () { act('POST', '/api/companies/' + c.id + '/people', {}, function (r) { return 'Hunter found ' + r.found + ' in your departments; ' + r.added + ' new.'; }); } })]), people.length ? el('div', {}, people.map(function (x) { return el('div', { class: 'row' }, [person(x), el('button', { class: 'btn small', type: 'button', text: 'Remove', 'aria-label': 'Remove ' + x.name, onclick: function () { act('DELETE', '/api/contacts/' + x.id); } })]); })) : el('p', { class: 'meta', text: 'No people yet.' }),
        el('form', { class: 'inline', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/companies/' + c.id + '/contacts', { name: p.name.value, title: p.title.value, email: p.email.value }, 'Added.'); } }, [field('Name', p.name), field('Title', p.title), field('Email', p.email), el('button', { class: 'btn', type: 'submit', text: 'Add' })])]),
      el('form', { class: 'card stack wide', onsubmit: function (e) { e.preventDefault(); act('POST', '/api/companies/' + c.id, { name: f.name.value, domain: f.domain.value, industry: f.industry.value, size: f.size.value, boards: { greenhouse: f.gh.value, lever: f.lv.value, ashby: f.ab.value }, notes: f.notes.value }, 'Saved.'); } }, [el('h2', { text: 'Details' }), el('div', { class: 'two-col' }, [field('Name', f.name), field('Website', f.domain)]), el('div', { class: 'two-col' }, [field('Industry', f.industry), field('Staff', f.size)]), el('div', { class: 'inline' }, [field('Greenhouse', f.gh), field('Lever', f.lv), field('Ashby', f.ab)]), field('Notes', f.notes), el('div', { class: 'row left' }, [el('button', { class: 'btn', type: 'submit', text: 'Save' }), el('button', { class: 'btn small danger', type: 'button', text: 'Delete', onclick: function () { if (confirm('Delete ' + c.name + ' with its signals and people?')) act('DELETE', '/api/companies/' + c.id).then(function (r) { if (r) location.hash = '#/companies'; }); } })])]),
    ]);
  }

  function signalsPage() {
    var list = S.signals.filter(function (s) { return ui.kind === 'all' || s.kind === ui.kind; });
    var tabs = [['all', 'All']].concat(Object.keys(S.kinds).map(function (k) { return [k, S.kinds[k]]; }));
    return el('div', {}, [head('Signals', [], 'Everything Tipoff has found, newest first.'),
      el('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, tabs.map(function (t) { return el('button', { type: 'button', class: ui.kind === t[0] ? 'on' : '', 'aria-pressed': ui.kind === t[0] ? 'true' : 'false', text: t[1], onclick: function () { ui.kind = t[0]; render(); } }); })),
      el('div', { class: 'card table-wrap' }, [list.length ? el('table', {}, [el('tbody', {}, list.map(function (s) { var c = company(s.company); return el('tr', {}, [el('td', { class: 'nowrap meta', text: niceDate(s.at) }), el('td', {}, [c ? el('a', { href: '#/company/' + c.id, text: c.name }) : 'A deleted company']), el('td', {}, [kindTag(s.kind)]), el('td', { text: s.title }), el('td', { class: 'meta', text: s.source })]); }))]) : el('p', { class: 'meta', text: 'None here.' })]),
    ]);
  }

  /* ---------------------------------------------------------- settings, logs */
  function settingsPage() {
    var s = S.settings;
    var inp = function (id, v, extra) { return el('input', Object.assign({ id: id, value: v == null ? '' : String(v) }, extra || {})); };
    var area = function (id, v, rows) { return el('textarea', { id: id, rows: rows || 3, value: v }); };
    var f = { niche: inp('s-niche', s.niche), tz: inp('s-tz', s.tz), titles: area('s-titles', s.titles.join('\n')), deps: inp('s-deps', s.departments.join(', ')), words: area('s-words', s.jobWords.join('\n')), fresh: inp('s-fresh', s.freshDays, { type: 'number', class: 'w90' }), feeds: area('s-feeds', s.feeds.join('\n')), dnc: area('s-dnc', s.dnc.join('\n')), hunter: el('input', { id: 's-hunter', type: 'password', autocomplete: 'off', placeholder: s.hunter.key ? 'Saved. Paste a new one to change it.' : '' }), hook: inp('s-hook', s.webhook.url, { placeholder: 'https://hooks.zapier.com/...' }) };
    var w = {}; Object.keys(S.kinds).forEach(function (k) { w[k] = inp('s-w-' + k, s.weights[k], { type: 'number', class: 'w90', min: 0, max: 10 }); });
    var tools = {}; s.toolNames.forEach(function (n) { tools[n] = el('input', { type: 'checkbox', id: 's-t-' + n.replace(/\W/g, ''), checked: s.tools.indexOf(n) >= 0 }); });
    var submit = function (e) { e.preventDefault(); var b = { niche: f.niche.value, tz: f.tz.value, titles: f.titles.value, departments: f.deps.value, jobWords: f.words.value, freshDays: f.fresh.value, feeds: f.feeds.value, dnc: f.dnc.value, weights: {}, tools: s.toolNames.filter(function (n) { return tools[n].checked; }), webhook: { url: f.hook.value } }; Object.keys(w).forEach(function (k) { b.weights[k] = w[k].value; }); if (!DEMO && f.hunter.value) b.hunter = { key: f.hunter.value }; act('POST', '/api/settings', b, 'Saved.'); };
    var base = DEMO ? 'https://tipoff.example' : location.origin;
    return el('form', { onsubmit: submit }, [head('Settings', [el('button', { class: 'btn primary', type: 'submit', text: 'Save' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Your niche' }), el('div', { class: 'two-col' }, [field('Name it', f.niche, 'Shown at the top of the feed'), field('Time zone', f.tz)]), el('div', { class: 'two-col' }, [field('People to contact, best first', f.titles, 'Job titles, one per line'), field('Roles that mean they need you', f.words, 'Words in a job title, one per line')]), field('Hunter departments', f.deps, 'Such as finance, executive, sales, marketing, it, operations'), field('Keep signals for (days)', f.fresh)]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'How much each signal counts' }), el('div', { class: 'inline' }, Object.keys(S.kinds).map(function (k) { return field(S.kinds[k], w[k]); })), el('p', { class: 'meta', text: 'From 0 to 10. A signal counts half as much every two weeks.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Tools to watch on their websites' }), el('div', { class: 'checks' }, s.toolNames.map(function (n) { return el('label', { class: 'check' }, [tools[n], n]); })), el('p', { class: 'meta', text: 'Tipoff reads each company\'s home page once a week and tells you when one of these appears or goes. It sees only what the home page loads.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'News feeds' }), field('RSS or Atom feeds, one per line', f.feeds, 'Funding news, industry news, or a news search feed for your niche. Read every hour.'), el('p', { class: 'meta', text: 'An entry is a signal when it names a company on your list and talks about funding or a new leader.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'People (Hunter)' }), DEMO ? el('p', { class: 'note', text: 'In the demo, Hunter is pretend.' }) : null, field('Hunter API key', f.hunter, 'From hunter.io, under API. Each search uses your Hunter credits.')]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Send to your CRM' }), field('Webhook address', f.hook, 'Zapier, Make, n8n, or your CRM\'s own'), s.webhook.secret ? el('div', { class: 'linkbox' }, [el('span', { class: 'meta', text: 'Signing secret:' }), el('code', { text: s.webhook.secret }), el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { copy(s.webhook.secret); } })]) : null, el('p', { class: 'meta', text: 'Each send is a JSON POST with the company, the reasons and the people, signed in the X-Tipoff-Signature header as t=<time>,v1=<HMAC-SHA256 of "time.body">.' })]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Do not contact' }), field('Emails and domains, one per line', f.dnc, 'People who asked not to hear from you, and companies to leave out. Kept out of the feed, the CSV and every send.')]),
      el('div', { class: 'card stack wide' }, [el('h2', { text: 'Signals from your other tools' }), el('p', { class: 'meta', text: 'POST to ' + base + '/api/v1/signals with this key, with domain, kind (hiring, funding, leader, tool or other), title, and optionally detail, url, at and id.' }), el('div', { class: 'linkbox' }, [el('code', { text: s.apiKey }), el('button', { class: 'btn small', type: 'button', text: 'Copy', onclick: function () { copy(s.apiKey); } }), el('button', { class: 'btn small', type: 'button', text: 'Make a new key', onclick: function () { if (confirm('Make a new key? The old one stops working.')) act('POST', '/api/settings', { newApiKey: true }, 'New key made.'); } })])]),
    ]);
  }
  function logsPage() {
    return el('div', {}, [head('Logs'), el('div', { class: 'card table-wrap' }, [S.logs.length ? el('table', {}, [el('tbody', {}, S.logs.map(function (l) { return el('tr', {}, [el('td', { class: 'meta nowrap', text: ago(l.at) }), el('td', { class: l.level === 'warn' ? 'bad-text' : '', text: l.text })]); }))]) : el('p', { class: 'meta', text: 'Nothing yet.' })])]);
  }

  function showLogin() { $('shell').hidden = true; $('login').hidden = false; $('login-password').focus(); }
  $('login-form').addEventListener('submit', async function (e) {
    e.preventDefault();
    var res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Tipoff': '1' }, body: JSON.stringify({ password: $('login-password').value }) });
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) { $('login-error').textContent = data.error || 'That didn\'t work.'; return; }
    $('login').hidden = true;
    start();
  });
  window.addEventListener('hashchange', function () { render(); $('main').focus(); });
  async function start() {
    try { if (DEMO) await demoSetup(); else S = await call('GET', '/api/state'); render(); } catch (e) { if (!$('login').hidden) return; toast(e.message); }
  }
  start();
})();
