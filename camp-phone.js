/* Camp glance: read-only phone summary of today and tomorrow for both camps.
   Runs on top of a signed-in Gingr page. Never changes anything in Gingr. */
(function () {
  if (location.hostname.indexOf('gingrapp.com') < 0) { alert('Open Gingr first, then tap this bookmark.'); return; }
  var CAMPS = [
    { id: '271', name: 'Phoenix', types: ['106', '103', '105', '104', '101', '102'] },
    { id: '712', name: 'Scottsdale Central', types: ['1448', '1449', '1447', '1446', '1452', '2869'] }
  ];
  var old = document.getElementById('camp-glance'); if (old) old.remove();
  var box = document.createElement('div'); box.id = 'camp-glance';
  box.style.cssText = 'position:fixed;inset:0;z-index:2147483600;overflow:auto;-webkit-overflow-scrolling:touch;background:#f4f1ea;';
  document.body.appendChild(box);
  var root = box.attachShadow({ mode: 'open' }); // keeps Gingr's styles out

  var fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Phoenix', year: 'numeric', month: '2-digit', day: '2-digit' });
  function iso(ms) { return fmt.format(new Date(ms)); }
  function mdy(d) { var p = d.split('-'); return p[1] + '/' + p[2] + '/' + p[0]; }
  function nice(d) { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }); }
  function post(url, body) {
    return fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' }, body: body })
      .then(function (r) { if (!r.ok || /auth\/login/.test(r.url)) throw new Error('Gingr did not answer. Check that you are signed in.'); return r.text(); });
  }

  function reservations(camp, from, to) {
    var q = new URLSearchParams();
    q.set('date_from', mdy(from)); q.set('date_to', mdy(to)); q.set('location_id', camp.id); q.set('csv', 'false');
    camp.types.forEach(function (t) { q.append('type_ids[]', t); });
    return post('/reports/reservations_by_date_range_data', q).then(function (text) {
      var j; try { j = JSON.parse(text); } catch (e) { throw new Error('Sign in to Gingr, then tap Refresh.'); }
      return (j.results || []).filter(function (r) { return !r.cancel_stamp && !r.wait_list_stamp; });
    });
  }

  function stamp(v) { v = +v; return v > 1e12 ? v : v * 1000; }
  // Each dog once per day; boarding wins over day camp over interview. Checkout day counts.
  function dogs(rows, day) {
    var rank = { board: 3, day: 2, intv: 1 }, seen = {};
    rows.forEach(function (r) {
      var kind = /Boarding/i.test(r.type) ? 'board' : /Day Camp/i.test(r.type) ? 'day' : /Interview/i.test(r.type) ? 'intv' : '';
      if (!kind) return;
      var a = iso(stamp(r.start_date_sort || r.start_date)), b = iso(stamp(r.end_date_sort || r.end_date));
      if (day < a || day > b) return;
      var s = seen[r.a_id] || (seen[r.a_id] = { kind: kind, here: false, in: false, out: false });
      if (rank[kind] > rank[s.kind]) s.kind = kind;
      if (r.check_in_stamp && !r.check_out_stamp) s.here = true;
      if (kind === 'board') { if (a === day) s.in = true; if (b === day) s.out = true; }
    });
    var n = { total: 0, board: 0, day: 0, intv: 0, here: 0, in: 0, out: 0 };
    Object.keys(seen).forEach(function (k) {
      var s = seen[k]; n.total++; n[s.kind]++;
      if (s.here) n.here++; if (s.in) n.in++; if (s.out) n.out++;
    });
    return n;
  }

  function services(camp, from, to) {
    var q = new URLSearchParams();
    q.set('date_from', mdy(from)); q.set('date_to', mdy(to)); q.append('locations[]', camp.id);
    q.set('service_type', 'addl_services'); q.set('type', 'scheduled'); q.set('checked_out', '1');
    return post('/reports/services_by_date', q).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var table = [].filter.call(doc.querySelectorAll('table'), function (t) {
        return [].some.call(t.querySelectorAll('th'), function (h) { return h.textContent.trim() === 'Scheduled At'; });
      })[0];
      var out = {};
      [from, to].forEach(function (d) { out[d] = { Baths: 0, Enrichments: 0, Treats: 0, Nails: 0, Other: 0 }; });
      if (!table) return out;
      [].forEach.call(table.querySelectorAll('tbody tr'), function (tr) {
        var td = tr.querySelectorAll('td'); if (td.length < 12) return;
        var svc = td[1].textContent.replace(/\s+/g, ' ').trim();
        var m = td[11].textContent.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (!svc || !m) return;
        var day = m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2);
        if (!out[day] || /Interview/i.test(svc)) return;
        var cat = /^Bath/i.test(svc) ? 'Baths' : /Nail/i.test(svc) ? 'Nails' : /Enrichment \| Treat/i.test(svc) ? 'Treats' : /^Enrichment/i.test(svc) ? 'Enrichments' : 'Other';
        out[day][cat]++;
      });
      return out;
    });
  }

  var css = '<style>*{box-sizing:border-box}.w{font:17px/1.35 -apple-system,Arial,sans-serif;color:#2c2a2a;padding:0 12px 40px;max-width:560px;margin:0 auto}' +
    '.top{position:sticky;top:0;background:#f4f1ea;display:flex;gap:8px;align-items:center;padding:12px 0}.top b{flex:1;font-size:24px;color:#9E1B32}' +
    'button{font:600 16px -apple-system,Arial,sans-serif;background:#fff;color:#9E1B32;border:1px solid #9E1B32;border-radius:10px;min-height:42px;padding:6px 14px}' +
    'h2{font-size:20px;margin:16px 0 6px;color:#fff;background:#9E1B32;border-radius:10px;padding:8px 12px}' +
    '.g{display:grid;grid-template-columns:1fr 1fr;gap:8px}.c{background:#fff;border-radius:12px;padding:10px;min-width:0}' +
    '.d{font-size:13px;font-weight:700;color:#6b6767;text-transform:uppercase}.n{font-size:46px;font-weight:700;line-height:1.1}.s{font-size:13px;color:#6b6767}' +
    '.r{display:flex;justify-content:space-between;border-top:1px solid #eee;padding:3px 0;font-size:15px}.h{font-weight:700;border-top:2px solid #ddd;margin-top:6px}' +
    '.e{background:#fff;border-radius:12px;padding:12px;color:#b42318}</style>';

  function row(label, v, cls) { return '<div class="r' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span><b>' + v + '</b></div>'; }
  function card(label, day, d, s, isToday) {
    var total = s.Baths + s.Enrichments + s.Treats + s.Nails + s.Other;
    return '<div class="c"><div class="d">' + label + ' · ' + nice(day) + '</div><div class="n">' + d.total + '</div>' +
      '<div class="s">dogs booked' + (isToday ? ' · ' + d.here + ' here now' : '') + '</div>' +
      row('Boarding', d.board) + row('Daycare', d.day) + row('Interviews', d.intv) +
      row('Boarders in', d.in) + row('Boarders out', d.out) +
      row('Services', total, 'h') + row('Baths', s.Baths) + row('Enrichments', s.Enrichments) + row('Treats', s.Treats) +
      (s.Nails ? row('Nails', s.Nails) : '') + (s.Other ? row('Other', s.Other) : '') + '</div>';
  }

  function load() {
    var today = iso(Date.now()), tomorrow = iso(Date.now() + 864e5);
    root.innerHTML = css + '<div class="w"><div class="top"><b>Camp glance</b><button id="f">Refresh</button><button id="x">Close</button></div>' +
      CAMPS.map(function (c) { return '<h2>' + c.name + '</h2><div id="c' + c.id + '">Loading…</div>'; }).join('') +
      '<p class="s">Live from Gingr at ' + new Date().toLocaleTimeString('en-US', { timeZone: 'America/Phoenix', hour: 'numeric', minute: '2-digit' }) + '. A dog counts once per day.</p></div>';
    root.getElementById('f').onclick = load;
    root.getElementById('x').onclick = function () { box.remove(); };
    CAMPS.forEach(function (c) {
      var el = root.getElementById('c' + c.id);
      Promise.all([reservations(c, today, tomorrow), services(c, today, tomorrow)]).then(function (a) {
        el.className = 'g';
        el.innerHTML = card('Today', today, dogs(a[0], today), a[1][today], true) + card('Tmrw', tomorrow, dogs(a[0], tomorrow), a[1][tomorrow], false);
      }).catch(function (e) {
        el.innerHTML = '<div class="e">Could not load. ' + String(e.message).replace(/[<>&]/g, '') + '</div>';
      });
    });
  }
  load();
})();
