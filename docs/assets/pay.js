/*
 * Payment QR payloads, the same ones the Faktly app prints on invoices
 * (lib/services/pay_qr.dart in the app). Keep both in step.
 *
 *   FaktlyPay.epc({ name, iban, bic, amount, reference })  // GiroCode / EPC QR
 *   FaktlyPay.pix({ key, name, city, amount, reference })  // Pix BR Code
 *   FaktlyPay.upi({ id, name, amount, reference })         // UPI
 *
 * Each returns the text to encode, or null when the input cannot make a
 * valid code.
 */
(function (global) {
  'use strict';

  function utf8Length(text) {
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text).length;
    return unescape(encodeURIComponent(text)).length;
  }

  function clip(text, max) {
    var clean = String(text || '').replace(/[\r\n]+/g, ' ').trim();
    return clean.length <= max ? clean : clean.slice(0, max).trimEnd();
  }

  // --- IBAN / BIC -----------------------------------------------------------

  function normalizeIban(input) {
    return String(input || '').replace(/[\s\-.]/g, '').toUpperCase();
  }

  function prettyIban(input) {
    return normalizeIban(input).replace(/(.{4})(?=.)/g, '$1 ');
  }

  function isValidIban(input) {
    var iban = normalizeIban(input);
    if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
    var moved = iban.slice(4) + iban.slice(0, 4);
    var remainder = 0;
    for (var i = 0; i < moved.length; i++) {
      var unit = moved.charCodeAt(i);
      var value = unit >= 65 ? unit - 55 : unit - 48;
      remainder = value > 9 ? (remainder * 100 + value) % 97 : (remainder * 10 + value) % 97;
    }
    return remainder === 1;
  }

  function isValidBic(input) {
    return /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(String(input || '').trim().toUpperCase());
  }

  // --- Amounts ----------------------------------------------------------------

  /**
   * Reads "1234.5", "1.234,50", "1,234.50" or "12,5" the way people type
   * them. A single separator followed by one or two digits is the decimal
   * point; otherwise separators group thousands. Returns null when empty,
   * NaN when it cannot be read.
   */
  function parseAmount(input) {
    var text = String(input || '').replace(/[\s '€$₹R]/g, '');
    if (text === '') return null;
    if (!/^\d[\d.,]*$/.test(text) && !/^[.,]\d+$/.test(text)) return NaN;
    var lastDot = text.lastIndexOf('.');
    var lastComma = text.lastIndexOf(',');
    var decimal = null;
    if (lastDot >= 0 && lastComma >= 0) {
      decimal = lastDot > lastComma ? '.' : ',';
    } else if (lastDot >= 0 || lastComma >= 0) {
      var sep = lastDot >= 0 ? '.' : ',';
      var count = text.split(sep).length - 1;
      var after = text.length - text.lastIndexOf(sep) - 1;
      if (count === 1 && after >= 1 && after <= 2) decimal = sep;
    }
    var intPart = text;
    var fracPart = '';
    if (decimal) {
      var at = text.lastIndexOf(decimal);
      intPart = text.slice(0, at);
      fracPart = text.slice(at + 1);
    }
    intPart = intPart.replace(/[.,]/g, '');
    if (!/^\d*$/.test(fracPart)) return NaN;
    var value = Number((intPart || '0') + '.' + (fracPart || '0'));
    return isFinite(value) ? Math.round(value * 100) / 100 : NaN;
  }

  // --- SEPA credit transfer (EPC069-12, GiroCode) ----------------------------

  function epc(opts) {
    var iban = normalizeIban(opts.iban);
    var name = clip(opts.name, 70);
    if (name === '' || !isValidIban(iban)) return null;
    var bic = String(opts.bic || '').trim().toUpperCase();
    var amountLine = '';
    if (opts.amount != null) {
      if (!(opts.amount >= 0.01 && opts.amount <= 999999999.99)) return null;
      amountLine = 'EUR' + opts.amount.toFixed(2);
    }
    var lines = [
      'BCD',
      '002',
      '1', // UTF-8
      'SCT',
      isValidBic(bic) ? bic : '',
      name,
      iban,
      amountLine,
      '', // purpose
      '', // structured reference
      clip(opts.reference, 140)
    ];
    while (lines.length && lines[lines.length - 1] === '') lines.pop();
    var payload = lines.join('\n');
    return utf8Length(payload) <= 331 ? payload : null;
  }

  // --- Pix (Brazil), static BR Code -----------------------------------------

  function tlv(id, value) {
    return id + (value.length < 10 ? '0' : '') + value.length + value;
  }

  function crc16(text) {
    var bytes = typeof TextEncoder !== 'undefined'
      ? new TextEncoder().encode(text)
      : unescape(encodeURIComponent(text)).split('').map(function (c) { return c.charCodeAt(0); });
    var crc = 0xFFFF;
    for (var i = 0; i < bytes.length; i++) {
      crc ^= bytes[i] << 8;
      for (var b = 0; b < 8; b++) {
        crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) : (crc << 1);
        crc &= 0xFFFF;
      }
    }
    return ('0000' + crc.toString(16).toUpperCase()).slice(-4);
  }

  var ACCENTS_FROM = 'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ';
  var ACCENTS_TO = 'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN';

  function ascii(text) {
    var out = '';
    var s = String(text || '');
    for (var i = 0; i < s.length; i++) {
      var at = ACCENTS_FROM.indexOf(s[i]);
      out += at >= 0 ? ACCENTS_TO[at] : s[i];
    }
    return out.replace(/[^\x20-\x7E]/g, '');
  }

  /** CPF/CNPJ typed with dots and dashes, phone numbers with spaces. */
  function normalizePixKey(input) {
    var key = String(input || '').trim();
    if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(key) || /^\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}$/.test(key)) {
      return key.replace(/\D/g, '');
    }
    if (/^\+[\d\s()\-]+$/.test(key)) return key.replace(/[\s()\-]/g, '');
    return key;
  }

  function pix(opts) {
    var key = normalizePixKey(opts.key);
    var name = clip(ascii(opts.name), 25);
    var city = clip(ascii(opts.city), 15);
    if (key === '' || key.length > 77 || name === '') return null;
    var txid = String(opts.reference || '').replace(/[^A-Za-z0-9]/g, '');
    var body = tlv('00', '01') +
      tlv('26', tlv('00', 'br.gov.bcb.pix') + tlv('01', key)) +
      tlv('52', '0000') +
      tlv('53', '986');
    if (opts.amount != null) {
      if (!(opts.amount >= 0.01 && opts.amount <= 9999999999.99)) return null;
      body += tlv('54', opts.amount.toFixed(2));
    }
    body += tlv('58', 'BR') +
      tlv('59', name) +
      tlv('60', city === '' ? 'BRASIL' : city) +
      tlv('62', tlv('05', txid === '' ? '***' : txid.slice(0, 25))) +
      '6304';
    return body + crc16(body);
  }

  // --- UPI (India) ------------------------------------------------------------

  function encodeComponent(value) {
    return encodeURIComponent(value).replace(/[!'()*]/g, function (c) {
      return '%' + c.charCodeAt(0).toString(16).toUpperCase();
    });
  }

  function upi(opts) {
    var vpa = String(opts.id || '').trim();
    if (!/^[A-Za-z0-9.\-_]{2,}@[A-Za-z0-9.\-]{2,}$/.test(vpa)) return null;
    var query = [['pa', vpa]];
    var name = clip(opts.name, 50);
    if (name !== '') query.push(['pn', name]);
    if (opts.amount != null) {
      if (!(opts.amount >= 0.01 && opts.amount <= 999999999.99)) return null;
      query.push(['am', opts.amount.toFixed(2)]);
    }
    query.push(['cu', 'INR']);
    var note = clip(opts.reference, 50);
    if (note !== '') query.push(['tn', note]);
    return 'upi://pay?' + query.map(function (kv) {
      return kv[0] + '=' + encodeComponent(kv[1]);
    }).join('&');
  }

  var api = {
    normalizeIban: normalizeIban,
    prettyIban: prettyIban,
    isValidIban: isValidIban,
    isValidBic: isValidBic,
    parseAmount: parseAmount,
    normalizePixKey: normalizePixKey,
    crc16: crc16,
    epc: epc,
    pix: pix,
    upi: upi
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.FaktlyPay = api;
})(this);
