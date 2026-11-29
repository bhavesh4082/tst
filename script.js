(function () {
  'use strict';

  var TOTAL = 20;
  var KEY = 'parking-records-v1';
  var RATES = { 'Two-wheeler': 10, 'Car': 20, 'Truck / Bus': 40 };
  var VIEWS = ['home', 'dashboard', 'entry', 'exit', 'records'];

  var records = [];
  var nextId = 1;
  var pending = null;      // record being billed
  var pendingExit = 0;     // exit time frozen when the bill is shown
  var current = '';

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function normPlate(p) { return String(p).toUpperCase().replace(/[\s-]/g, ''); }
  function fmtTime(ts) {
    return new Date(ts).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true });
  }
  function fmtDur(ms) {
    var m = Math.max(1, Math.round(ms / 60000));
    var h = Math.floor(m / 60);
    m = m % 60;
    return h ? h + 'h ' + m + 'm' : m + 'm';
  }
  function money(n) { return '₹' + Number(n).toLocaleString('en-IN'); }
  function billableHours(ms) { return Math.max(1, Math.ceil(ms / 3600000)); }
  function calcFee(type, ms) { return RATES[type] * billableHours(ms); }
  function isToday(ts) { return new Date(ts).toDateString() === new Date().toDateString(); }

  function active() { return records.filter(function (r) { return r.exit === null; }); }
  function occupiedMap() {
    var map = {};
    active().forEach(function (r) { map[r.slot] = r; });
    return map;
  }
  function findActive(plate) {
    var k = normPlate(plate);
    return active().filter(function (r) { return normPlate(r.plate) === k; })[0];
  }

  /* ---------- storage ---------- */
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var d = JSON.parse(raw);
        if (d && Array.isArray(d.records)) {
          records = d.records;
          nextId = d.nextId || records.length + 1;
          return true;
        }
      }
    } catch (e) { /* storage unavailable */ }
    return false;
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ records: records, nextId: nextId })); } catch (e) { /* ignore */ }
  }
  function seed() {
    var now = Date.now(), min = 60000;
    function add(plate, type, owner, slot, entryAgo, exitAgo) {
      var entry = now - entryAgo * min;
      var exit = exitAgo === null ? null : now - exitAgo * min;
      records.push({
        id: nextId++, plate: plate, type: type, owner: owner, slot: slot,
        entry: entry, exit: exit,
        fee: exit === null ? null : calcFee(type, exit - entry),
        sample: true
      });
    }
    add('UP32 GH 1004', 'Car', 'Imran Khan', 3, 300, 120);
    add('RJ19 PQ 6671', 'Two-wheeler', 'Kavita Joshi', 6, 150, 70);
    add('MH12 AB 4521', 'Car', 'Ravi Kumar', 1, 185, null);
    add('RJ14 CD 9087', 'Two-wheeler', 'Meena Sharma', 2, 40, null);
    add('DL3C AF 7712', 'Car', 'Arjun Singh', 5, 95, null);
    add('GJ01 KT 2290', 'Truck / Bus', 'Patel Transport', 8, 320, null);
    add('RJ27 EF 5543', 'Two-wheeler', 'Sunil Verma', 9, 12, null);
    add('KA05 MN 3318', 'Car', 'Priya Nair', 14, 65, null);
    records[1].pay = 'Online'; records[4].pay = 'Online'; records[7].pay = 'Online';
    save();
  }

  /* ---------- payment QR ---------- */
  var PAY_QR = 'qr.png';
  function renderQR(el, caption) {
    el.innerHTML = '<div class="qr-tag">Scan to pay</div><div class="qr-box"><img src="' + PAY_QR +
      '" width="358" height="380" alt="UPI payment QR code for Bhavesh Mittal"></div><p class="qr-cap">' + esc(caption) + '</p>';
    el.classList.remove('hidden');
  }
  function hideEntryQR() { $('entry-qr').classList.add('hidden'); $('entry-qr').innerHTML = ''; }

  /* ---------- alerts ---------- */
  function showAlert(kind, msg) {
    var el = $('alert');
    el.className = 'alert-box ' + (kind === 'error' ? 'alert-error' : 'alert-success');
    el.textContent = msg;
  }
  function clearAlert() { $('alert').className = 'alert-box hidden'; $('alert').textContent = ''; }

  /* ---------- rendering ---------- */
  function renderDashboard() {
    var occ = occupiedMap();
    var used = Object.keys(occ).length;
    var collected = records.reduce(function (s, r) {
      return s + (r.exit !== null && isToday(r.exit) ? r.fee : 0);
    }, 0);
    $('stat-total').textContent = TOTAL;
    $('stat-available').textContent = TOTAL - used;
    $('stat-occupied').textContent = used;
    $('stat-collected').textContent = money(collected);
    $('sample-note').classList.toggle('hidden', !records.some(function (r) { return r.sample; }));

    var html = '';
    for (var i = 1; i <= TOTAL; i++) {
      var r = occ[i];
      if (r) {
        html += '<div class="slot-box slot-occupied" role="button" tabindex="0" data-plate="' + esc(r.plate) +
          '" aria-label="Slot P' + i + ' occupied by ' + esc(r.plate) + '. Open exit and billing">' +
          '<div class="slot-title">P' + i + '</div><div class="slot-status">Occupied</div>' +
          '<div class="slot-vehicle">' + esc(r.plate) + '</div></div>';
      } else {
        html += '<div class="slot-box slot-available" aria-label="Slot P' + i + ' available">' +
          '<div class="slot-title">P' + i + '</div><div class="slot-status">Available</div></div>';
      }
    }
    $('slots-grid').innerHTML = html;
  }

  function renderSlotSelect() {
    var occ = occupiedMap();
    var sel = $('slot');
    var keep = sel.value;
    var free = [];
    for (var i = 1; i <= TOTAL; i++) if (!occ[i]) free.push(i);
    var html = '<option value="auto">' + (free.length ? 'Auto-assign first free slot (P' + free[0] + ')' : 'No free slots') + '</option>';
    free.forEach(function (n) { html += '<option value="' + n + '">P' + n + '</option>'; });
    sel.innerHTML = html;
    if (keep && sel.querySelector('option[value="' + keep + '"]')) sel.value = keep;
  }

  function renderRecords() {
    var q = $('search').value.trim().toLowerCase();
    var qn = normPlate(q);
    var rows = records.slice().reverse().filter(function (r) {
      if (!q) return true;
      return normPlate(r.plate).toLowerCase().indexOf(qn.toLowerCase()) !== -1 ||
        r.owner.toLowerCase().indexOf(q) !== -1 ||
        ('p' + r.slot) === q || String(r.slot) === q;
    });
    if (!rows.length) {
      $('records-body').innerHTML = '<tr><td colspan="11" class="text-center">' +
        (records.length ? 'No records match your search.' : 'No records yet. Park a vehicle to get started.') + '</td></tr>';
      return;
    }
    $('records-body').innerHTML = rows.map(function (r) {
      var out = r.exit !== null;
      var dur = fmtDur((out ? r.exit : Date.now()) - r.entry);
      return '<tr><td>' + r.id + '</td><td>' + esc(r.plate) + '</td><td>' + esc(r.type) + '</td><td>' +
        esc(r.owner || '-') + '</td><td>P' + r.slot + '</td><td>' + fmtTime(r.entry) + '</td><td>' +
        (out ? fmtTime(r.exit) : '-') + '</td><td>' + dur + '</td><td class="num">' +
        (out ? money(r.fee) : '-') + '</td><td>' + esc(r.pay || 'Cash') + '</td><td><span class="' + (out ? 'st-out' : 'st-in') + '">' +
        (out ? 'Exited' : 'Parked') + '</span></td></tr>';
    }).join('');
  }

  function renderHome() {
    var occ = occupiedMap(), free = 0, html = '';
    for (var i = 1; i <= TOTAL; i++) {
      var busy = !!occ[i];
      if (!busy) free++;
      html += '<span class="strip-cell ' + (busy ? 'cell-busy' : 'cell-free') + '">P' + i + '</span>';
    }
    $('home-free').textContent = free;
    $('home-strip').innerHTML = html;
  }

  function renderAll() { renderHome(); renderDashboard(); renderSlotSelect(); renderRecords(); }

  /* ---------- navigation ---------- */
  function show(name) {
    if (VIEWS.indexOf(name) === -1) name = 'home';
    if (name === current) return;
    current = name;
    VIEWS.forEach(function (v) { $('view-' + v).classList.toggle('hidden', v !== name); });
    Array.prototype.forEach.call(document.querySelectorAll('.nav-btn'), function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === name);
    });
    clearAlert();
    if (name === 'records') renderRecords();
  }
  function go(name) {
    try { if (location.hash !== '#' + name) location.hash = name; } catch (e) { /* ignore */ }
    show(name);
  }

  /* ---------- entry ---------- */
  $('entry-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var plate = $('plate').value.trim().toUpperCase().replace(/\s+/g, ' ');
    var type = $('vtype').value;
    var owner = $('owner').value.trim();
    var pay = $('paymode').value;
    var slotVal = $('slot').value;

    if (!/^[A-Z0-9 -]{4,13}$/.test(plate)) {
      return showAlert('error', 'Enter a valid vehicle number, for example RJ14 AB 1234.');
    }
    if (findActive(plate)) {
      return showAlert('error', plate + ' is already parked. Check it out before registering it again.');
    }
    var occ = occupiedMap();
    var slot = 0;
    if (slotVal === 'auto') {
      for (var i = 1; i <= TOTAL; i++) { if (!occ[i]) { slot = i; break; } }
      if (!slot) return showAlert('error', 'The parking lot is full. Wait for a vehicle to leave.');
    } else {
      slot = parseInt(slotVal, 10);
      if (occ[slot]) return showAlert('error', 'Slot P' + slot + ' is already taken. Pick another slot.');
    }
    records.push({ id: nextId++, plate: plate, type: type, owner: owner, slot: slot, entry: Date.now(), exit: null, fee: null, pay: pay });
    save();
    $('entry-form').reset();
    hideEntryQR();
    renderAll();
    showAlert('success', plate + ' is parked in slot P' + slot + '. Payment mode: ' + pay + '.');
  });

  $('paymode').addEventListener('change', function () {
    if ($('paymode').value === 'Online') {
      renderQR($('entry-qr'), 'Scan with PhonePe, Google Pay or any UPI app. The amount depends on the hours parked and is shown on the bill at exit.');
    } else {
      hideEntryQR();
    }
  });

  /* ---------- exit and billing ---------- */
  function hideTicket() { pending = null; $('ticket').classList.add('hidden'); }

  function showTicket(r) {
    pending = r;
    pendingExit = Date.now();
    var ms = pendingExit - r.entry;
    var hrs = billableHours(ms);
    var rate = RATES[r.type];
    $('bill-body').innerHTML =
      '<tr><th>Vehicle number</th><td>' + esc(r.plate) + '</td></tr>' +
      '<tr><th>Vehicle type</th><td>' + esc(r.type) + '</td></tr>' +
      '<tr><th>Owner</th><td>' + esc(r.owner || '-') + '</td></tr>' +
      '<tr><th>Slot</th><td>P' + r.slot + '</td></tr>' +
      '<tr><th>Payment mode</th><td>' + esc(r.pay || 'Cash') + '</td></tr>' +
      '<tr><th>Entry time</th><td>' + fmtTime(r.entry) + '</td></tr>' +
      '<tr><th>Exit time</th><td>' + fmtTime(pendingExit) + '</td></tr>' +
      '<tr><th>Duration</th><td>' + fmtDur(ms) + '</td></tr>' +
      '<tr><th>Billed hours</th><td>' + hrs + ' h at ' + money(rate) + ' per hour</td></tr>' +
      '<tr class="total-row"><th>Total amount</th><td>' + money(rate * hrs) + '</td></tr>';
    if ((r.pay || 'Cash') === 'Online') {
      renderQR($('bill-qr'), 'Scan to pay ' + money(rate * hrs) + ' to Bhavesh Mittal. Ask the customer to enter this amount in their UPI app, then collect payment below.');
    } else {
      $('bill-qr').classList.add('hidden');
      $('bill-qr').innerHTML = '';
    }
    $('ticket').classList.remove('hidden');
  }

  function findAndBill() {
    clearAlert();
    hideTicket();
    var val = $('exit-plate').value;
    if (!val.trim()) return showAlert('error', 'Enter the vehicle number first.');
    var r = findActive(val);
    if (!r) return showAlert('error', 'No parked vehicle matches ' + val.trim().toUpperCase() + '. Check the number and try again.');
    showTicket(r);
  }

  $('exit-find').addEventListener('click', findAndBill);
  $('exit-plate').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); findAndBill(); } });
  $('exit-cancel').addEventListener('click', hideTicket);
  $('exit-confirm').addEventListener('click', function () {
    if (!pending) return;
    var r = pending;
    r.exit = pendingExit;
    r.fee = calcFee(r.type, r.exit - r.entry);
    save();
    hideTicket();
    $('exit-plate').value = '';
    renderAll();
    showAlert('success', 'Received ' + money(r.fee) + ' from ' + r.plate + '. Slot P' + r.slot + ' is free again.');
  });

  /* ---------- dashboard slot click ---------- */
  function openSlot(el) {
    var plate = el && el.getAttribute('data-plate');
    if (!plate) return;
    go('exit');
    $('exit-plate').value = plate;
    findAndBill();
  }
  $('slots-grid').addEventListener('click', function (e) {
    openSlot(e.target.closest ? e.target.closest('.slot-occupied') : null);
  });
  $('slots-grid').addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      var el = e.target.closest ? e.target.closest('.slot-occupied') : null;
      if (el) { e.preventDefault(); openSlot(el); }
    }
  });

  /* ---------- records ---------- */
  $('search').addEventListener('input', renderRecords);
  var armed = false, armTimer = 0;
  $('clear-all').addEventListener('click', function () {
    var btn = $('clear-all');
    if (!armed) {
      armed = true;
      btn.textContent = 'Click again to confirm';
      armTimer = setTimeout(function () { armed = false; btn.textContent = 'Clear all records'; }, 4000);
      return;
    }
    clearTimeout(armTimer);
    armed = false;
    btn.textContent = 'Clear all records';
    records = [];
    nextId = 1;
    hideTicket();
    save();
    renderAll();
    showAlert('success', 'All records cleared. All 20 slots are free.');
  });

  /* ---------- nav wiring and start ---------- */
  Array.prototype.forEach.call(document.querySelectorAll('.nav-btn'), function (b) {
    b.addEventListener('click', function () { go(b.getAttribute('data-view')); });
  });
  Array.prototype.forEach.call(document.querySelectorAll('[data-go]'), function (b) {
    b.addEventListener('click', function () { go(b.getAttribute('data-go')); });
  });
  window.addEventListener('hashchange', function () { show(location.hash.replace('#', '')); });

  if (!load()) seed();
  renderAll();
  show(location.hash.replace('#', '') || 'home');
})();
