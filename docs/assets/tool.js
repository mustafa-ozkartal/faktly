/*
 * The payment QR tools: reads the form, builds the payload with FaktlyPay,
 * draws it with FaktlyQR. Everything stays in the browser.
 */
(function () {
  'use strict';

  var configNode = document.getElementById('tool-config');
  if (!configNode) return;
  var config = JSON.parse(configNode.textContent);
  var t = config.strings;
  var form = document.getElementById('tool-form');
  var box = document.getElementById('qr-box');
  var summary = document.getElementById('qr-summary');
  var buttons = {
    png: document.getElementById('dl-png'),
    svg: document.getElementById('dl-svg'),
    print: document.getElementById('print')
  };
  var touched = {};
  var current = null; // { qr, payload }

  var money;
  try {
    money = new Intl.NumberFormat(config.locale, { style: 'currency', currency: config.currency });
  } catch (e) {
    money = { format: function (v) { return v.toFixed(2) + ' ' + config.currency; } };
  }

  function value(name) {
    var input = form.elements[name];
    return input ? input.value : '';
  }

  function hint(name, kind, text) {
    var input = form.elements[name];
    var node = document.getElementById('hint-' + name);
    if (!input || !node) return;
    node.textContent = text || node.getAttribute('data-default') || '';
    node.className = 'hint' + (kind ? ' ' + kind : '');
    if (kind === 'error') input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  /** Validates the amount field; returns a number, null (empty) or false. */
  function readAmount(max) {
    var raw = value('amount');
    var amount = FaktlyPay.parseAmount(raw);
    if (amount === null) {
      hint('amount');
      return null;
    }
    if (isNaN(amount)) {
      hint('amount', 'error', t.amount_invalid);
      return false;
    }
    if (amount < 0.01 || amount > max) {
      hint('amount', 'error', t.amount_range);
      return false;
    }
    hint('amount', 'ok', '= ' + money.format(amount));
    return amount;
  }

  var builders = {
    epc: function () {
      var rows = [];
      var name = value('name').trim();
      var iban = FaktlyPay.normalizeIban(value('iban'));
      var bic = value('bic').trim();

      if (!iban) hint('iban');
      else if (FaktlyPay.isValidIban(iban)) hint('iban', 'ok', '✓ ' + FaktlyPay.prettyIban(iban));
      else if (touched.iban || iban.length >= 15) hint('iban', 'error', t.iban_invalid);
      else hint('iban');

      var bicOk = FaktlyPay.isValidBic(bic);
      if (bic && !bicOk) hint('bic', 'warn', t.bic_ignored);
      else hint('bic');

      if (!name && touched.name) hint('name', 'error', t.name_required);
      else hint('name');

      var amount = readAmount(999999999.99);
      if (amount === false) return null;
      var payload = FaktlyPay.epc({
        name: name, iban: iban, bic: bic, amount: amount, reference: value('reference')
      });
      if (!payload) return null;
      var lines = payload.split('\n');
      rows.push([t.label_name, lines[5]]);
      rows.push(['IBAN', FaktlyPay.prettyIban(iban)]);
      if (lines[4]) rows.push(['BIC', lines[4]]);
      if (amount != null) rows.push([t.label_amount, money.format(amount)]);
      if (lines[10]) rows.push([t.label_reference, lines[10]]);
      return { payload: payload, rows: rows };
    },

    pix: function () {
      var key = FaktlyPay.normalizePixKey(value('key'));
      var name = value('name').trim();
      if (!key && touched.key) hint('key', 'error', t.key_required);
      else hint('key');
      if (!name && touched.name) hint('name', 'error', t.name_required);
      else hint('name');
      var amount = readAmount(9999999999.99);
      if (amount === false) return null;
      var payload = FaktlyPay.pix({
        key: key, name: name, city: value('city'), amount: amount, reference: value('reference')
      });
      if (!payload) return null;
      var field = function (id) {
        var i = 0;
        while (i < payload.length) {
          var len = Number(payload.substr(i + 2, 2));
          if (payload.substr(i, 2) === id) return payload.substr(i + 4, len);
          i += 4 + len;
        }
        return '';
      };
      var txid = field('62').slice(4);
      var rows = [[t.label_key, key], [t.label_name, field('59')], [t.label_city, field('60')]];
      if (amount != null) rows.push([t.label_amount, money.format(amount)]);
      if (txid && txid !== '***') rows.push([t.label_reference, txid]);
      return { payload: payload, rows: rows };
    },

    upi: function () {
      var id = value('id').trim();
      if (id && (touched.id || id.indexOf('@') > 0) &&
          !/^[A-Za-z0-9.\-_]{2,}@[A-Za-z0-9.\-]{2,}$/.test(id)) {
        hint('id', 'error', t.upi_invalid);
      } else {
        hint('id');
      }
      var amount = readAmount(999999999.99);
      if (amount === false) return null;
      var payload = FaktlyPay.upi({
        id: id, name: value('name'), amount: amount, reference: value('reference')
      });
      if (!payload) return null;
      var rows = [[t.label_id, id]];
      if (value('name').trim()) rows.push([t.label_name, value('name').trim()]);
      if (amount != null) rows.push([t.label_amount, money.format(amount)]);
      if (value('reference').trim()) rows.push([t.label_reference, value('reference').trim()]);
      return { payload: payload, rows: rows };
    }
  };

  function setEnabled(on) {
    Object.keys(buttons).forEach(function (k) {
      if (!buttons[k]) return;
      if (on) buttons[k].removeAttribute('aria-disabled');
      else buttons[k].setAttribute('aria-disabled', 'true');
    });
  }

  function update() {
    var result = builders[config.kind]();
    summary.textContent = '';
    if (!result) {
      current = null;
      box.className = 'qr-box';
      box.innerHTML = '';
      var empty = document.createElement('p');
      empty.className = 'qr-empty';
      empty.textContent = t.qr_empty;
      box.appendChild(empty);
      setEnabled(false);
      return;
    }
    var qr;
    try {
      qr = FaktlyQR.encode(result.payload);
    } catch (e) {
      current = null;
      box.className = 'qr-box';
      box.textContent = t.too_long;
      setEnabled(false);
      return;
    }
    current = { qr: qr, payload: result.payload };
    box.className = 'qr-box ready';
    box.innerHTML = FaktlyQR.toSvg(qr, 2); // our own markup, no user text
    box.firstChild.setAttribute('role', 'img');
    box.firstChild.setAttribute('aria-label', t.qr_alt);
    result.rows.forEach(function (row) {
      var dt = document.createElement('dt');
      dt.textContent = row[0];
      var dd = document.createElement('dd');
      dd.textContent = row[1];
      summary.appendChild(dt);
      summary.appendChild(dd);
    });
    setEnabled(true);
  }

  function save(blob, name) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      URL.revokeObjectURL(url);
      a.remove();
    }, 1000);
  }

  buttons.png.addEventListener('click', function (e) {
    e.preventDefault();
    if (!current) return;
    var canvas = document.createElement('canvas');
    var scale = Math.max(8, Math.ceil(1200 / (current.qr.size + 8)));
    FaktlyQR.toCanvas(current.qr, canvas, scale, 4);
    canvas.toBlob(function (blob) { save(blob, config.filename + '.png'); }, 'image/png');
  });

  buttons.svg.addEventListener('click', function (e) {
    e.preventDefault();
    if (!current) return;
    save(new Blob([FaktlyQR.toSvg(current.qr, 4)], { type: 'image/svg+xml' }), config.filename + '.svg');
  });

  buttons.print.addEventListener('click', function (e) {
    e.preventDefault();
    if (current) window.print();
  });

  // A field shows its error once the user has typed in it and left it.
  var typed = {};
  form.addEventListener('input', function (e) {
    if (e.target.name) typed[e.target.name] = true;
    update();
  });
  form.addEventListener('submit', function (e) { e.preventDefault(); });
  Array.prototype.forEach.call(form.elements, function (input) {
    input.addEventListener('blur', function () {
      if (input.name && typed[input.name]) touched[input.name] = true;
      update();
    });
  });
  update();
})();
