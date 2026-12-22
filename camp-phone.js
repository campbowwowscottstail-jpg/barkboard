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
  function nameKey(dog, last) { return (String(dog) + '|' + String(last)).toLowerCase().replace(/\s+/g, ' ').trim(); }

  // Large / Small comes from the Size Group icon on each dog, the same one the Barkboard uses.
  function sizes(rows) {
    var ids = {}; rows.forEach(function (r) { ids[r.a_id] = 1; });
    var list = Object.keys(ids).map(Number); if (!list.length) return Promise.resolve({});
    return post('/dashboard/get_icons', 'animal_ids=' + encodeURIComponent(JSON.stringify(list)) + '&owner_ids=%5B%5D').then(function (t) {
      var animals = (JSON.parse(t).data || {}).animals || {}, out = {};
      Object.keys(animals).forEach(function (id) {
        (animals[id].icons || []).forEach(function (i) {
          if (String(i.color_label_template_group_id) !== '228' && !/size group/i.test(i.group_name || '')) return;
          var title = i.title || '';
          if (/small|tea/i.test(title)) out[id] = 'S'; else if (/large/i.test(title)) out[id] = 'L';
        });
      });
      return out;
    });
  }

  function count() { return { t: 0, L: 0, S: 0 }; }
  function add(c, size) { c.t++; if (size) c[size]++; }

  // Each dog once per day; boarding wins over day camp over interview. Checkout day counts.
  function dogs(rows, day, size) {
    var rank = { board: 3, day: 2, intv: 1 }, seen = {};
    rows.forEach(function (r) {
      var kind = /Boarding/i.test(r.type) ? 'board' : /Day Camp/i.test(r.type) ? 'day' : /Interview/i.test(r.type) ? 'intv' : '';
      if (!kind) return;
      var a = iso(stamp(r.start_date_sort || r.start_date)), b = iso(stamp(r.end_date_sort || r.end_date));
      if (day < a || day > b) return;
      var s = seen[r.a_id] || (seen[r.a_id] = { kind: kind, name: '', last: '', at: 0 });
      if (kind === 'intv') { s.name = r.a_first || s.name; s.last = r.o_last || s.last; s.at = stamp(r.start_date_sort || r.start_date); }
      if (rank[kind] > rank[s.kind]) s.kind = kind;
      if (r.check_in_stamp && !r.check_out_stamp) s.here = true;
      if (kind === 'board') { if (a === day) s.in = true; if (b === day) s.out = true; }
    });
    var n = { total: count(), board: count(), day: count(), intv: count(), here: count(), in: count(), out: count(), list: [] };
    Object.keys(seen).forEach(function (id) {
      var s = seen[id], z = size[id];
      add(n.total, z); add(n[s.kind], z);
      if (s.kind === 'intv') n.list.push({ name: s.name || 'Dog', last: s.last, size: z || '', at: s.at });
      ['here', 'in', 'out'].forEach(function (k) { if (s[k]) add(n[k], z); });
    });
    return n;
  }

  function services(camp, from, to, sizeByName) {
    var q = new URLSearchParams();
    q.set('date_from', mdy(from)); q.set('date_to', mdy(to)); q.append('locations[]', camp.id);
    q.set('service_type', 'addl_services'); q.set('type', 'scheduled'); q.set('checked_out', '1');
    return post('/reports/services_by_date', q).then(function (html) {
      var doc = new DOMParser().parseFromString(html, 'text/html');
      var table = [].filter.call(doc.querySelectorAll('table'), function (t) {
        return [].some.call(t.querySelectorAll('th'), function (h) { return h.textContent.trim() === 'Scheduled At'; });
      })[0];
      var out = {};
      out.times = {};
      [from, to].forEach(function (d) { out[d] = {}; ['Services', 'Baths', 'Enrichments', 'Treats', 'Nails', 'Other'].forEach(function (k) { out[d][k] = count(); }); });
      if (!table) return out;
      [].forEach.call(table.querySelectorAll('tbody tr'), function (tr) {
        var td = tr.querySelectorAll('td'); if (td.length < 12) return;
        var svc = td[1].textContent.replace(/\s+/g, ' ').trim();
        var m = td[11].textContent.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (!svc || !m) return;
        var day = m[3] + '-' + ('0' + m[1]).slice(-2) + '-' + ('0' + m[2]).slice(-2);
        if (!out[day]) return;
        if (/Interview/i.test(svc)) {
          var tm = td[11].textContent.match(/(\d{1,2}:\d{2})\s*([ap]m)/i), d0 = td[3].textContent.replace(/\s+/g, ' ').replace(/\s*\(.*$/, '').trim(), o0 = td[4].textContent.replace(/\s+/g, ' ').trim();
          if (tm) out.times[day + '|' + nameKey(d0, o0.indexOf(',') > -1 ? o0.split(',')[0] : o0.split(' ').pop())] = tm[1] + ' ' + tm[2].toUpperCase();
          return;
        }
        var cat = /^Bath/i.test(svc) ? 'Baths' : /Nail/i.test(svc) ? 'Nails' : /Enrichment \| Treat/i.test(svc) ? 'Treats' : /^Enrichment/i.test(svc) ? 'Enrichments' : 'Other';
        var dog = td[3].textContent.replace(/\s+/g, ' ').replace(/\s*\(.*$/, '').trim();
        var own = td[4].textContent.replace(/\s+/g, ' ').trim(), last = own.indexOf(',') > -1 ? own.split(',')[0] : own.split(' ').pop();
        var z = sizeByName[nameKey(dog, last)];
        add(out[day][cat], z); add(out[day].Services, z);
      });
      return out;
    });
  }

  var css = '<style>*{box-sizing:border-box}.w{font:16px/1.35 -apple-system,Arial,sans-serif;color:#2c2a2a;padding:0 10px 40px;max-width:560px;margin:0 auto}' +
    '.top{position:sticky;top:0;background:#f4f1ea;display:flex;gap:8px;align-items:center;padding:12px 0}.top b{flex:1;font-size:24px;color:#9E1B32}' +
    'button{font:600 16px -apple-system,Arial,sans-serif;background:#fff;color:#9E1B32;border:1px solid #9E1B32;border-radius:10px;min-height:42px;padding:6px 14px}' +
    'h2{font-size:20px;margin:16px 0 6px;color:#fff;background:#9E1B32;border-radius:10px;padding:8px 12px}' +
    'table{width:100%;border-collapse:collapse;background:#fff;border-radius:12px;overflow:hidden;font-variant-numeric:tabular-nums}' +
    'th,td{text-align:right;padding:5px 4px;border-top:1px solid #eee}th:first-child,td:first-child{text-align:left;padding-left:8px}' +
    'th{font-size:12px;color:#6b6767;text-transform:uppercase}th.day{text-align:center;color:#2c2a2a;font-size:13px}' +
    '.b{border-left:2px solid #ddd}.z{color:#6b6767;font-size:14px}.m td{font-weight:700;font-size:18px;border-top:0;background:#58595B;color:#fff;padding:8px 4px}.m td:first-child{padding-left:10px;text-transform:uppercase;letter-spacing:.04em;font-size:15px}.m td.z{color:#fff}.m td.a{background:#87B3D1}' +
    '.s{font-size:13px;color:#6b6767;margin:6px 2px}.warn{background:#fff3cd;border-radius:10px;padding:8px 10px;margin:0 0 6px;font-size:14px}' +
    '.e{background:#fff;border-radius:12px;padding:12px;color:#b42318}.top{order:-1}.foot{order:9}.warn{border-left:5px solid #e0a800}.tap{cursor:pointer}.tap td:first-child{color:#9E1B32;font-weight:600}.det td{text-align:left;background:#faf7f2;font-size:14px;padding:6px 10px}.det[hidden]{display:none}.il{margin:2px 0}.badge{float:right;font-size:12px;font-weight:700;background:#fff;color:#9E1B32;border-radius:8px;padding:2px 8px;margin-top:2px}.badge.old{color:#6b6767}.camp{display:block}.w{display:flex;flex-direction:column}' +
    'th.a,td.a{background:#87B3D1;color:#fff;font-weight:700;text-align:center;border-top-color:#a9c9e0}</style>';

  var LINES = [['Dogs booked', 'd', 'total', 'm'], ['Here now', 'd', 'here'], ['Boarding', 'd', 'board'], ['Daycare', 'd', 'day'], ['Interviews', 'd', 'intv'],
    ['Boarders in', 'd', 'in'], ['Boarders out', 'd', 'out'], ['Services', 's', 'Services', 'm'], ['Baths', 's', 'Baths'], ['Enrichments', 's', 'Enrichments'],
    ['Treats', 's', 'Treats'], ['Nails', 's', 'Nails'], ['Other', 's', 'Other']];

  function cells(c, split, blank) {
    if (!c || blank) return '<td class="b a">–</td><td class="z">–</td><td class="z">–</td>';
    return '<td class="b a"><b>' + c.t + '</b></td><td class="z">' + (split ? c.L : '–') + '</td><td class="z">' + (split ? c.S : '–') + '</td>';
  }
  function table(days, data, split, times) {
    var h = '<table><tr><th></th>' + days.map(function (d, i) { return '<th class="day b" colspan="3">' + (i ? 'Tmrw ' : 'Today ') + nice(d).replace(/^\w+, /, '') + '</th>'; }).join('') + '</tr>' +
      '<tr><th></th>' + days.map(function () { return '<th class="b a">All</th><th>Lg</th><th>Sm</th>'; }).join('') + '</tr>';
    LINES.forEach(function (l) {
      var isI = l[2] === 'intv';
      h += '<tr' + (l[3] ? ' class="m"' : isI ? ' class="tap"' : '') + '><td>' + l[0] + (isI ? ' ▸' : '') + '</td>' + days.map(function (day, i) {
        var group = (data[day] || {})[l[1]];
        return cells(group && group[l[2]], l[1] === 'd' || split, l[2] === 'here' && i > 0);
      }).join('') + '</tr>';
      if (l[2] === 'intv') h += interviewHtml(days, data, times);
    });
    return h + '</table>';
  }
  function esc(t) { return String(t == null ? '' : t).replace(/[<>&]/g, ''); }
  function interviewHtml(days, data, times) {
    var h = '';
    days.forEach(function (day, i) {
      var l = ((data[day] || {}).d || {}).list || [];
      h += '<div><b>' + (i ? 'Tomorrow' : 'Today') + '</b></div>';
      if (!l.length) h += '<div class="il z">No interviews</div>';
      l.map(function (x) {
        var t = (times && times[day + '|' + nameKey(x.name, x.last)]) || '';
        if (!t && x.at) { var c = clock(x.at).replace(/^\w+,? /, ''); if (!/^12:00 AM$/.test(c)) t = c; }
        return { t: t, x: x };
      }).sort(function (a, b) { return String(a.t).localeCompare(String(b.t)); }).forEach(function (o) {
        h += '<div class="il">' + (o.t ? esc(o.t) + ' · ' : '') + esc(o.x.name) + (o.x.last ? ' ' + esc(o.x.last) : '') + ' · ' + (o.x.size === 'L' ? 'Large' : o.x.size === 'S' ? 'Small' : 'size ?') + '</div>';
      });
    });
    return '<tr class="det" hidden><td colspan="7">' + h + '</td></tr>';
  }
  function wireTap(el) {
    [].forEach.call(el.querySelectorAll('.tap'), function (tr) {
      tr.onclick = function () {
        var d = tr.nextSibling, open = d.hasAttribute('hidden');
        if (open) d.removeAttribute('hidden'); else d.setAttribute('hidden', '');
        tr.firstChild.textContent = tr.firstChild.textContent.replace(/[▸▾]/, open ? '▾' : '▸');
      };
    });
  }

  // The last good pull for each camp is kept on this phone.
  function saved(camp) { try { return JSON.parse(localStorage.getItem('campglance:' + camp.id)) || null; } catch (e) { return null; } }
  function keep(camp, v) { try { localStorage.setItem('campglance:' + camp.id, JSON.stringify(v)); } catch (e) {} }
  function clock(ms) { return new Date(ms).toLocaleString('en-US', { timeZone: 'America/Phoenix', weekday: 'short', hour: 'numeric', minute: '2-digit' }); }

  function other(camp) { return CAMPS.filter(function (c) { return c !== camp; })[0]; }
  function mark(camp, live) {
    var sec = root.getElementById('s' + camp.id), b = root.getElementById('b' + camp.id);
    if (sec) sec.style.order = live ? 1 : 2;
    if (b) { b.textContent = live ? 'LIVE' : 'SAVED'; b.className = 'badge' + (live ? '' : ' old'); }
  }

  function show(camp, el, days) {
    reservations(camp, days[0], days[1]).then(function (rows) {
      return sizes(rows).then(function (size) {
        var byName = {}; rows.forEach(function (r) { if (size[r.a_id]) byName[nameKey(r.a_first || '', r.o_last || '')] = size[r.a_id]; });
        return services(camp, days[0], days[1], byName).then(function (sv) {
          var data = {}, note = '', times = sv.times || {};
          if (rows.length) {
            days.forEach(function (d) { data[d] = { d: dogs(rows, d, size), s: sv[d] }; });
            keep(camp, { at: Date.now(), data: data, times: times });
            var n = data[days[0]].d.total, unsized = n.t - n.L - n.S;
            if (unsized) note = '<div class="s">' + unsized + ' of today\'s dogs have no size tag.</div>';
            el.innerHTML = table(days, data, true, times) + note;
            wireTap(el); mark(camp, true);
            return;
          }
          // Gingr sends no dogs for a camp you are not switched to; services still come through.
          var old = saved(camp);
          days.forEach(function (d) { data[d] = { d: old && old.data[d] ? old.data[d].d : null, s: sv[d] }; });
          el.innerHTML = '<div class="warn"><b>Gingr is switched to ' + other(camp).name + ', not ' + camp.name + '.</b><br>' +
            (old ? 'Dog counts below are saved from ' + clock(old.at) + '.' : 'No dog counts saved yet.') +
            ' Switch Gingr to ' + camp.name + ' and tap Camp to update.</div>' + table(days, data, false, (old && old.times) || times);
          wireTap(el); mark(camp, false);
        });
      });
    }).catch(function (e) {
      el.innerHTML = '<div class="e">Could not load. ' + String(e.message).replace(/[<>&]/g, '') + '</div>';
    });
  }

  function load() {
    var days = [iso(Date.now()), iso(Date.now() + 864e5)];
    root.innerHTML = css + '<div class="w"><div class="top"><b>Camp glance</b><button id="f">Refresh</button><button id="x">Close</button></div>' +
      CAMPS.map(function (c) { return '<div class="camp" id="s' + c.id + '" style="order:1"><h2>' + c.name + '<span class="badge" id="b' + c.id + '"></span></h2><div id="c' + c.id + '">Loading…</div></div>'; }).join('') +
      '<p class="s foot">Pulled from Gingr at ' + clock(Date.now()) + '. A dog counts once per day.</p></div>';
    root.getElementById('f').onclick = load;
    root.getElementById('x').onclick = function () { box.remove(); };
    CAMPS.forEach(function (c) { show(c, root.getElementById('c' + c.id), days); });
  }
  load();
})();
