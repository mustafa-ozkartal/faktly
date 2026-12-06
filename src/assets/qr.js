/*
 * Faktly QR encoder.
 *
 * Encodes text as a QR code in byte mode (UTF-8) with error correction
 * level M, which is what the EPC (GiroCode), Pix and UPI specifications
 * expect. Follows ISO/IEC 18004; written for this site, no dependencies.
 *
 *   var qr = FaktlyQR.encode('hello');   // { version, size, mask, modules[y][x] }
 *   FaktlyQR.encode('hello', {mask: 3}) // fixed mask, for tests
 *   FaktlyQR.toSvg(qr, 4);               // SVG markup with a 4-module border
 *   FaktlyQR.toCanvas(qr, canvas, 10, 4) // 10 px per module
 */
(function (global) {
  'use strict';

  // Error correction codewords per block and number of blocks, level M,
  // indexed by version (index 0 unused).
  var ECC_PER_BLOCK = [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22,
    24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
    28, 28, 28, 28, 28, 28, 28, 28];
  var NUM_BLOCKS = [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11,
    13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40,
    43, 45, 47, 49];
  var FORMAT_BITS_M = 0; // L=1, M=0, Q=3, H=2

  function rawModules(ver) {
    var result = (16 * ver + 128) * ver + 64;
    if (ver >= 2) {
      var align = Math.floor(ver / 7) + 2;
      result -= (25 * align - 10) * align - 55;
      if (ver >= 7) result -= 36;
    }
    return result;
  }

  function dataCodewords(ver) {
    return Math.floor(rawModules(ver) / 8) - ECC_PER_BLOCK[ver] * NUM_BLOCKS[ver];
  }

  // --- Reed-Solomon over GF(2^8) with the polynomial 0x11D ---------------

  function gfMul(x, y) {
    var z = 0;
    for (var i = 7; i >= 0; i--) {
      z = (z << 1) ^ ((z >>> 7) * 0x11D);
      z ^= ((y >>> i) & 1) * x;
    }
    return z;
  }

  function rsDivisor(degree) {
    var result = [];
    for (var i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    var root = 1;
    for (var k = 0; k < degree; k++) {
      for (var j = 0; j < result.length; j++) {
        result[j] = gfMul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = gfMul(root, 0x02);
    }
    return result;
  }

  function rsRemainder(data, divisor) {
    var result = divisor.map(function () { return 0; });
    for (var i = 0; i < data.length; i++) {
      var factor = data[i] ^ result.shift();
      result.push(0);
      for (var j = 0; j < divisor.length; j++) {
        result[j] ^= gfMul(divisor[j], factor);
      }
    }
    return result;
  }

  function addEcc(data, ver) {
    var numBlocks = NUM_BLOCKS[ver];
    var eccLen = ECC_PER_BLOCK[ver];
    var raw = Math.floor(rawModules(ver) / 8);
    var numShort = numBlocks - (raw % numBlocks);
    var shortLen = Math.floor(raw / numBlocks);
    var divisor = rsDivisor(eccLen);
    var blocks = [];
    for (var i = 0, k = 0; i < numBlocks; i++) {
      var dat = data.slice(k, k + shortLen - eccLen + (i < numShort ? 0 : 1));
      k += dat.length;
      var ecc = rsRemainder(dat, divisor);
      if (i < numShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var result = [];
    for (var n = 0; n < blocks[0].length; n++) {
      for (var b = 0; b < blocks.length; b++) {
        if (n !== shortLen - eccLen || b >= numShort) result.push(blocks[b][n]);
      }
    }
    return result;
  }

  // --- Matrix ---------------------------------------------------------------

  function alignmentPositions(ver, size) {
    if (ver === 1) return [];
    var count = Math.floor(ver / 7) + 2;
    var step = Math.floor((ver * 8 + count * 3 + 5) / (count * 4 - 4)) * 2;
    var result = [6];
    for (var pos = size - 7; result.length < count; pos -= step) {
      result.splice(1, 0, pos);
    }
    return result;
  }

  function bit(value, i) {
    return ((value >>> i) & 1) !== 0;
  }

  function Matrix(ver) {
    this.version = ver;
    this.size = ver * 4 + 17;
    this.modules = [];
    this.isFunction = [];
    for (var y = 0; y < this.size; y++) {
      this.modules.push(new Array(this.size).fill(false));
      this.isFunction.push(new Array(this.size).fill(false));
    }
  }

  Matrix.prototype.setFunction = function (x, y, dark) {
    this.modules[y][x] = dark;
    this.isFunction[y][x] = true;
  };

  Matrix.prototype.drawFunctionPatterns = function () {
    var size = this.size;
    for (var i = 0; i < size; i++) {
      this.setFunction(6, i, i % 2 === 0);
      this.setFunction(i, 6, i % 2 === 0);
    }
    this.drawFinder(3, 3);
    this.drawFinder(size - 4, 3);
    this.drawFinder(3, size - 4);
    var pos = alignmentPositions(this.version, size);
    var n = pos.length;
    for (var a = 0; a < n; a++) {
      for (var b = 0; b < n; b++) {
        var corner = (a === 0 && b === 0) || (a === 0 && b === n - 1) ||
          (a === n - 1 && b === 0);
        if (!corner) this.drawAlignment(pos[a], pos[b]);
      }
    }
    this.drawFormat(0); // reserved now, real bits once the mask is known
    this.drawVersion();
  };

  Matrix.prototype.drawFinder = function (cx, cy) {
    for (var dy = -4; dy <= 4; dy++) {
      for (var dx = -4; dx <= 4; dx++) {
        var dist = Math.max(Math.abs(dx), Math.abs(dy));
        var x = cx + dx;
        var y = cy + dy;
        if (x >= 0 && x < this.size && y >= 0 && y < this.size) {
          this.setFunction(x, y, dist !== 2 && dist !== 4);
        }
      }
    }
  };

  Matrix.prototype.drawAlignment = function (cx, cy) {
    for (var dy = -2; dy <= 2; dy++) {
      for (var dx = -2; dx <= 2; dx++) {
        this.setFunction(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  };

  Matrix.prototype.drawFormat = function (mask) {
    var data = (FORMAT_BITS_M << 3) | mask;
    var rem = data;
    for (var i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    var bits = ((data << 10) | rem) ^ 0x5412;
    var size = this.size;
    for (var a = 0; a <= 5; a++) this.setFunction(8, a, bit(bits, a));
    this.setFunction(8, 7, bit(bits, 6));
    this.setFunction(8, 8, bit(bits, 7));
    this.setFunction(7, 8, bit(bits, 8));
    for (var b = 9; b < 15; b++) this.setFunction(14 - b, 8, bit(bits, b));
    for (var c = 0; c < 8; c++) this.setFunction(size - 1 - c, 8, bit(bits, c));
    for (var d = 8; d < 15; d++) this.setFunction(8, size - 15 + d, bit(bits, d));
    this.setFunction(8, size - 8, true); // the dark module
  };

  Matrix.prototype.drawVersion = function () {
    if (this.version < 7) return;
    var rem = this.version;
    for (var i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
    var bits = (this.version << 12) | rem;
    for (var j = 0; j < 18; j++) {
      var dark = bit(bits, j);
      var a = this.size - 11 + (j % 3);
      var b = Math.floor(j / 3);
      this.setFunction(a, b, dark);
      this.setFunction(b, a, dark);
    }
  };

  Matrix.prototype.drawCodewords = function (codewords) {
    var size = this.size;
    var i = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) {
        for (var j = 0; j < 2; j++) {
          var x = right - j;
          var upward = ((right + 1) & 2) === 0;
          var y = upward ? size - 1 - vert : vert;
          if (!this.isFunction[y][x] && i < codewords.length * 8) {
            this.modules[y][x] = bit(codewords[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }
  };

  function maskHit(mask, x, y) {
    switch (mask) {
      case 0: return (x + y) % 2 === 0;
      case 1: return y % 2 === 0;
      case 2: return x % 3 === 0;
      case 3: return (x + y) % 3 === 0;
      case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
  }

  Matrix.prototype.applyMask = function (mask) {
    for (var y = 0; y < this.size; y++) {
      for (var x = 0; x < this.size; x++) {
        if (!this.isFunction[y][x] && maskHit(mask, x, y)) {
          this.modules[y][x] = !this.modules[y][x];
        }
      }
    }
  };

  var FINDER_A = [true, false, true, true, true, false, true, false, false, false, false];
  var FINDER_B = [false, false, false, false, true, false, true, true, true, false, true];

  Matrix.prototype.penalty = function () {
    var size = this.size;
    var m = this.modules;
    var score = 0;
    var dark = 0;

    function line(get) {
      // Runs of five or more equal modules.
      var s = 0;
      var run = 1;
      for (var i = 1; i < size; i++) {
        if (get(i) === get(i - 1)) {
          run++;
        } else {
          if (run >= 5) s += run - 2;
          run = 1;
        }
      }
      if (run >= 5) s += run - 2;
      // Patterns that look like a finder.
      for (var k = 0; k + 11 <= size; k++) {
        var a = true;
        var b = true;
        for (var t = 0; t < 11; t++) {
          var v = get(k + t);
          if (v !== FINDER_A[t]) a = false;
          if (v !== FINDER_B[t]) b = false;
          if (!a && !b) break;
        }
        if (a) s += 40;
        if (b) s += 40;
      }
      return s;
    }

    for (var y = 0; y < size; y++) {
      score += line(function (i) { return m[y][i]; });
    }
    for (var x = 0; x < size; x++) {
      score += line(function (i) { return m[i][x]; });
    }
    for (var r = 0; r < size - 1; r++) {
      for (var c = 0; c < size - 1; c++) {
        var v = m[r][c];
        if (v === m[r][c + 1] && v === m[r + 1][c] && v === m[r + 1][c + 1]) score += 3;
      }
    }
    for (var yy = 0; yy < size; yy++) {
      for (var xx = 0; xx < size; xx++) if (m[yy][xx]) dark++;
    }
    var total = size * size;
    score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return score;
  };

  // --- Public API -------------------------------------------------------------

  function utf8(text) {
    if (typeof TextEncoder !== 'undefined') {
      return Array.prototype.slice.call(new TextEncoder().encode(text));
    }
    var bytes = [];
    var s = unescape(encodeURIComponent(text));
    for (var i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
    return bytes;
  }

  function encode(text, options) {
    var forcedMask = options && options.mask != null ? options.mask : -1;
    var bytes = utf8(text);
    var ver = 1;
    for (; ver <= 40; ver++) {
      var countBits = ver <= 9 ? 8 : 16;
      if (bytes.length < (1 << countBits) &&
          4 + countBits + bytes.length * 8 <= dataCodewords(ver) * 8) {
        break;
      }
    }
    if (ver > 40) throw new Error('Text is too long for a QR code');

    var capacity = dataCodewords(ver) * 8;
    var bits = [];
    function put(value, length) {
      for (var i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
    }
    put(4, 4); // byte mode
    put(bytes.length, ver <= 9 ? 8 : 16);
    for (var i = 0; i < bytes.length; i++) put(bytes[i], 8);
    put(0, Math.min(4, capacity - bits.length));
    put(0, (8 - (bits.length % 8)) % 8);
    for (var pad = 0xEC; bits.length < capacity; pad ^= 0xEC ^ 0x11) put(pad, 8);

    var data = [];
    for (var j = 0; j < bits.length; j += 8) {
      var byte = 0;
      for (var k = 0; k < 8; k++) byte = (byte << 1) | bits[j + k];
      data.push(byte);
    }

    var matrix = new Matrix(ver);
    matrix.drawFunctionPatterns();
    matrix.drawCodewords(addEcc(data, ver));

    var best = 0;
    var bestScore = Infinity;
    for (var mask = 0; mask < 8; mask++) {
      if (forcedMask >= 0 && mask !== forcedMask) continue;
      matrix.applyMask(mask);
      matrix.drawFormat(mask);
      var score = matrix.penalty();
      if (score < bestScore) {
        best = mask;
        bestScore = score;
      }
      matrix.applyMask(mask); // undo
    }
    matrix.applyMask(best);
    matrix.drawFormat(best);

    return { version: ver, size: matrix.size, mask: best, modules: matrix.modules };
  }

  function toSvg(qr, border, dark, light) {
    border = border == null ? 4 : border;
    var full = qr.size + border * 2;
    var parts = [];
    for (var y = 0; y < qr.size; y++) {
      for (var x = 0; x < qr.size; x++) {
        if (qr.modules[y][x]) parts.push('M' + (x + border) + ',' + (y + border) + 'h1v1h-1z');
      }
    }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + full + ' ' + full +
      '" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="' +
      (light || '#ffffff') + '"/><path d="' + parts.join('') + '" fill="' +
      (dark || '#000000') + '"/></svg>';
  }

  function toCanvas(qr, canvas, scale, border) {
    border = border == null ? 4 : border;
    var full = (qr.size + border * 2) * scale;
    canvas.width = full;
    canvas.height = full;
    var ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, full, full);
    ctx.fillStyle = '#000000';
    for (var y = 0; y < qr.size; y++) {
      for (var x = 0; x < qr.size; x++) {
        if (qr.modules[y][x]) {
          ctx.fillRect((x + border) * scale, (y + border) * scale, scale, scale);
        }
      }
    }
    return canvas;
  }

  var api = { encode: encode, toSvg: toSvg, toCanvas: toCanvas };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.FaktlyQR = api;
})(this);
