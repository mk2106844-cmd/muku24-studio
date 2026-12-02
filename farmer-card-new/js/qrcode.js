/**
 * AgriQR - Self-contained ISO/IEC 18004 QR Code Generator (Vanilla JS)
 * Supports Byte mode (UTF-8), Versions 1-15 (auto-selected; V1-10 M/L + V11-15 L overflow),
 * GF(256) Reed-Solomon error correction, all 8 data masks with ISO penalty scoring,
 * format & version BCH(15,5)/(18,6) info, finder/alignment/timing patterns.
 *
 * Exposes window.AgriQR = { generateMatrix(text, options), drawToCanvas(canvas, text, options) }
 */
(function (root) {
  'use strict';

  // GF(256) tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
  var GF_EXP = new Uint8Array(512);
  var GF_LOG = new Uint8Array(256);
  (function initGF() {
    var x = 1;
    for (var i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) {
        x ^= 0x11d;
      }
    }
    for (var j = 255; j < 512; j++) {
      GF_EXP[j] = GF_EXP[j - 255];
    }
  })();

  function gfMul(a, b) {
    if (a === 0 || b === 0) return 0;
    return GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(ecLen) {
    var poly = [1];
    for (var i = 0; i < ecLen; i++) {
      var next = new Array(poly.length + 1);
      for (var k = 0; k < next.length; k++) next[k] = 0;
      var factor = GF_EXP[i];
      for (var j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsComputeEC(data, ecLen) {
    var gen = rsGeneratorPoly(ecLen);
    var res = new Uint8Array(data.length + ecLen);
    res.set(data, 0);
    for (var i = 0; i < data.length; i++) {
      var coef = res[i];
      if (coef !== 0) {
        for (var j = 1; j < gen.length; j++) {
          res[i + j] ^= gfMul(gen[j], coef);
        }
      }
    }
    return res.slice(data.length);
  }

  // Alignment pattern center coordinates for Versions 1..15
  var ALIGNMENT_POSITIONS = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50],
    11: [6, 30, 54],
    12: [6, 32, 58],
    13: [6, 34, 62],
    14: [6, 26, 46, 66],
    15: [6, 26, 48, 70]
  };

  // Error Correction specs for Versions 1..15, Levels L & M
  // Format: [ecPerBlock, [[numBlocks, dataCodewords], ...]]
  var EC_TABLE = {
    L: {
      1:  [7,  [[1, 19]]],
      2:  [10, [[1, 34]]],
      3:  [15, [[1, 55]]],
      4:  [20, [[1, 80]]],
      5:  [26, [[1, 108]]],
      6:  [18, [[2, 68]]],
      7:  [20, [[2, 78]]],
      8:  [24, [[2, 97]]],
      9:  [30, [[2, 116]]],
      10: [18, [[2, 68], [2, 69]]],
      11: [20, [[4, 81]]],
      12: [24, [[2, 92], [2, 93]]],
      13: [26, [[4, 107]]],
      14: [30, [[3, 115], [1, 116]]],
      15: [22, [[5, 87], [1, 88]]]
    },
    M: {
      1:  [10, [[1, 16]]],
      2:  [16, [[1, 28]]],
      3:  [26, [[1, 44]]],
      4:  [18, [[2, 32]]],
      5:  [24, [[2, 43]]],
      6:  [16, [[4, 27]]],
      7:  [18, [[4, 31]]],
      8:  [22, [[2, 38], [2, 39]]],
      9:  [22, [[3, 36], [2, 37]]],
      10: [26, [[4, 43], [1, 44]]],
      11: [30, [[1, 50], [4, 51]]],
      12: [22, [[6, 36], [2, 37]]],
      13: [22, [[8, 37], [1, 38]]],
      14: [24, [[4, 40], [5, 41]]],
      15: [24, [[5, 41], [5, 42]]]
    }
  };

  // Format info EC level bits (ISO/IEC 18004 Table 25)
  var EC_FORMAT_BITS = {
    L: 1, // 01
    M: 0  // 00
  };

  function encodeUtf8(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str);
    }
    var bytes = [];
    for (var i = 0; i < str.length; i++) {
      var c = str.charCodeAt(i);
      if (c < 0x80) {
        bytes.push(c);
      } else if (c < 0x800) {
        bytes.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
      } else if (c >= 0xd800 && c <= 0xdbff && i + 1 < str.length) {
        var c2 = str.charCodeAt(++i);
        var cp = 0x10000 + (((c & 0x3ff) << 10) | (c2 & 0x3ff));
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 0x3f),
          0x80 | ((cp >> 6) & 0x3f),
          0x80 | (cp & 0x3f)
        );
      } else {
        bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
      }
    }
    return new Uint8Array(bytes);
  }

  function totalDataCodewords(version, ecLevel) {
    var groups = EC_TABLE[ecLevel][version][1];
    var sum = 0;
    for (var i = 0; i < groups.length; i++) {
      sum += groups[i][0] * groups[i][1];
    }
    return sum;
  }

  function charCountBitsForByteMode(version) {
    return version <= 9 ? 8 : 16;
  }

  function selectVersionAndEC(byteLen, requestedEc) {
    if (requestedEc === 'L' || requestedEc === 'M') {
      for (var v = 1; v <= 15; v++) {
        var capBits = totalDataCodewords(v, requestedEc) * 8;
        var neededBits = 4 + charCountBitsForByteMode(v) + byteLen * 8;
        if (neededBits <= capBits) {
          return { version: v, ecLevel: requestedEc };
        }
      }
      throw new Error('Payload too large for QR code (max ~520 bytes at Level L)');
    }

    // Default auto-selection: prefer M for Versions 1..10, fallback to L for larger payloads
    for (var vm = 1; vm <= 10; vm++) {
      var capM = totalDataCodewords(vm, 'M') * 8;
      if (4 + charCountBitsForByteMode(vm) + byteLen * 8 <= capM) {
        return { version: vm, ecLevel: 'M' };
      }
    }
    for (var vl = 10; vl <= 15; vl++) {
      var capL = totalDataCodewords(vl, 'L') * 8;
      if (4 + charCountBitsForByteMode(vl) + byteLen * 8 <= capL) {
        return { version: vl, ecLevel: 'L' };
      }
    }
    throw new Error('Payload too large for QR code (bytes: ' + byteLen + ')');
  }

  function buildDataCodewords(bytes, version, ecLevel) {
    var totalDCW = totalDataCodewords(version, ecLevel);
    var totalBits = totalDCW * 8;
    var bitBuf = [];

    function pushBits(val, len) {
      for (var i = len - 1; i >= 0; i--) {
        bitBuf.push((val >>> i) & 1);
      }
    }

    // Mode indicator: Byte = 0100
    pushBits(4, 4);
    // Character count indicator
    pushBits(bytes.length, charCountBitsForByteMode(version));
    // Data bytes
    for (var i = 0; i < bytes.length; i++) {
      pushBits(bytes[i], 8);
    }
    // Terminator (up to 4 zero bits)
    var termLen = Math.min(4, totalBits - bitBuf.length);
    pushBits(0, termLen);
    // Pad to byte boundary
    while (bitBuf.length % 8 !== 0) {
      bitBuf.push(0);
    }

    var codewords = new Uint8Array(totalDCW);
    var idx = 0;
    for (var b = 0; b < bitBuf.length; b += 8) {
      var byteVal = 0;
      for (var k = 0; k < 8; k++) {
        byteVal = (byteVal << 1) | bitBuf[b + k];
      }
      codewords[idx++] = byteVal;
    }

    // Pad codewords alternating 0xEC, 0x11
    var padIdx = 0;
    while (idx < totalDCW) {
      codewords[idx++] = padIdx % 2 === 0 ? 0xec : 0x11;
      padIdx++;
    }
    return codewords;
  }

  function interleaveBlocks(dataCodewords, version, ecLevel) {
    var spec = EC_TABLE[ecLevel][version];
    var ecLen = spec[0];
    var groups = spec[1];

    var dataBlocks = [];
    var ecBlocks = [];
    var offset = 0;
    var maxDataLen = 0;

    for (var g = 0; g < groups.length; g++) {
      var count = groups[g][0];
      var len = groups[g][1];
      if (len > maxDataLen) maxDataLen = len;
      for (var c = 0; c < count; c++) {
        var blk = dataCodewords.slice(offset, offset + len);
        offset += len;
        dataBlocks.push(blk);
        ecBlocks.push(rsComputeEC(blk, ecLen));
      }
    }

    var result = [];
    for (var i = 0; i < maxDataLen; i++) {
      for (var b = 0; b < dataBlocks.length; b++) {
        if (i < dataBlocks[b].length) {
          result.push(dataBlocks[b][i]);
        }
      }
    }
    for (var j = 0; j < ecLen; j++) {
      for (var b2 = 0; b2 < ecBlocks.length; b2++) {
        result.push(ecBlocks[b2][j]);
      }
    }

    var bits = [];
    for (var r = 0; r < result.length; r++) {
      var val = result[r];
      for (var bit = 7; bit >= 0; bit--) {
        bits.push((val >>> bit) & 1);
      }
    }
    return bits;
  }

  function createEmptyGrid(size) {
    var grid = new Array(size);
    var isFunc = new Array(size);
    for (var r = 0; r < size; r++) {
      grid[r] = new Uint8Array(size);
      isFunc[r] = new Uint8Array(size);
    }
    return { grid: grid, isFunc: isFunc, size: size };
  }

  function setFuncModule(state, r, c, dark) {
    if (r >= 0 && r < state.size && c >= 0 && c < state.size) {
      state.grid[r][c] = dark ? 1 : 0;
      state.isFunc[r][c] = 1;
    }
  }

  function drawFinderPattern(state, topRow, leftCol) {
    // 7x7 finder + 1-module white separator border (9x9 area clipped to grid)
    for (var dr = -1; dr <= 7; dr++) {
      for (var dc = -1; dc <= 7; dc++) {
        var r = topRow + dr;
        var c = leftCol + dc;
        if (r < 0 || r >= state.size || c < 0 || c >= state.size) continue;
        var dark =
          dr >= 0 &&
          dr <= 6 &&
          dc >= 0 &&
          dc <= 6 &&
          (dr === 0 || dr === 6 || dc === 0 || dc === 6 || (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4));
        setFuncModule(state, r, c, dark);
      }
    }
  }

  function drawAlignmentPattern(state, centerR, centerC) {
    for (var dr = -2; dr <= 2; dr++) {
      for (var dc = -2; dc <= 2; dc++) {
        var dist = Math.max(Math.abs(dr), Math.abs(dc));
        setFuncModule(state, centerR + dr, centerC + dc, dist !== 1);
      }
    }
  }

  function drawFunctionPatterns(state, version) {
    var size = state.size;

    // 3 Finder patterns + separators
    drawFinderPattern(state, 0, 0);
    drawFinderPattern(state, 0, size - 7);
    drawFinderPattern(state, size - 7, 0);

    // Timing patterns (row 6 and col 6)
    for (var i = 8; i < size - 8; i++) {
      var dark = i % 2 === 0;
      setFuncModule(state, 6, i, dark);
      setFuncModule(state, i, 6, dark);
    }

    // Alignment patterns
    var pos = ALIGNMENT_POSITIONS[version];
    var n = pos.length;
    for (var a = 0; a < n; a++) {
      for (var b = 0; b < n; b++) {
        // Skip the 3 corners occupied by finder patterns
        if ((a === 0 && b === 0) || (a === 0 && b === n - 1) || (a === n - 1 && b === 0)) {
          continue;
        }
        drawAlignmentPattern(state, pos[a], pos[b]);
      }
    }

    // Reserve Format Information modules (filled later per mask)
    for (var f = 0; f <= 8; f++) {
      if (f !== 6) {
        setFuncModule(state, 8, f, false);
        setFuncModule(state, f, 8, false);
      }
    }
    for (var f2 = 0; f2 < 8; f2++) {
      setFuncModule(state, 8, size - 1 - f2, false);
      if (f2 < 7) {
        setFuncModule(state, size - 1 - f2, 8, false);
      }
    }
    // Fixed dark module
    setFuncModule(state, size - 8, 8, true);

    // Version Information (Versions >= 7)
    if (version >= 7) {
      var rem = version;
      for (var v = 0; v < 12; v++) {
        rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
      }
      var verBits = (version << 12) | rem;
      for (var idx = 0; idx < 18; idx++) {
        var bit = ((verBits >>> idx) & 1) === 1;
        var aPos = Math.floor(idx / 3);
        var bPos = size - 11 + (idx % 3);
        setFuncModule(state, aPos, bPos, bit);
        setFuncModule(state, bPos, aPos, bit);
      }
    }
  }

  function placeCodewords(state, dataBits) {
    var size = state.size;
    var bitIdx = 0;
    var upward = true;

    for (var rightCol = size - 1; rightCol >= 1; rightCol -= 2) {
      if (rightCol === 6) rightCol = 5; // Skip vertical timing pattern column
      for (var step = 0; step < size; step++) {
        var r = upward ? size - 1 - step : step;
        for (var dx = 0; dx < 2; dx++) {
          var c = rightCol - dx;
          if (!state.isFunc[r][c]) {
            state.grid[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx] : 0;
            bitIdx++;
          }
        }
      }
      upward = !upward;
    }
  }

  function applyMask(grid, isFunc, maskId) {
    var size = grid.length;
    var out = new Array(size);
    for (var r = 0; r < size; r++) {
      var row = new Uint8Array(grid[r]);
      for (var c = 0; c < size; c++) {
        if (isFunc[r][c]) continue;
        var invert = false;
        switch (maskId) {
          case 0: invert = (r + c) % 2 === 0; break;
          case 1: invert = r % 2 === 0; break;
          case 2: invert = c % 3 === 0; break;
          case 3: invert = (r + c) % 3 === 0; break;
          case 4: invert = (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0; break;
          case 5: invert = ((r * c) % 2) + ((r * c) % 3) === 0; break;
          case 6: invert = (((r * c) % 2) + ((r * c) % 3)) % 2 === 0; break;
          case 7: invert = (((r + c) % 2) + ((r * c) % 3)) % 2 === 0; break;
        }
        if (invert) row[c] ^= 1;
      }
      out[r] = row;
    }
    return out;
  }

  function writeFormatInfo(grid, ecLevel, maskId) {
    var size = grid.length;
    var data = (EC_FORMAT_BITS[ecLevel] << 3) | maskId;
    var rem = data;
    for (var i = 0; i < 10; i++) {
      rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    }
    var bits = ((data << 10) | rem) ^ 0x5412;

    // Top-left copy (LSB at (0,8) up to MSB at (8,0))
    for (var b = 0; b <= 5; b++) {
      grid[b][8] = (bits >>> b) & 1;
    }
    grid[7][8] = (bits >>> 6) & 1;
    grid[8][8] = (bits >>> 7) & 1;
    grid[8][7] = (bits >>> 8) & 1;
    for (var b2 = 9; b2 < 15; b2++) {
      grid[8][14 - b2] = (bits >>> b2) & 1;
    }

    // Top-right & bottom-left copies
    for (var k = 0; k < 8; k++) {
      grid[8][size - 1 - k] = (bits >>> k) & 1;
    }
    for (var k2 = 8; k2 < 15; k2++) {
      grid[size - 15 + k2][8] = (bits >>> k2) & 1;
    }
    grid[size - 8][8] = 1;
  }

  function computePenalty(grid) {
    var size = grid.length;
    var penalty = 0;
    var r, c;

    // Rule 1: 5+ consecutive same-color modules in rows and columns
    for (r = 0; r < size; r++) {
      var runColorR = grid[r][0];
      var runLenR = 1;
      var runColorC = grid[0][r];
      var runLenC = 1;
      for (c = 1; c < size; c++) {
        if (grid[r][c] === runColorR) {
          runLenR++;
          if (runLenR === 5) penalty += 3;
          else if (runLenR > 5) penalty += 1;
        } else {
          runColorR = grid[r][c];
          runLenR = 1;
        }

        if (grid[c][r] === runColorC) {
          runLenC++;
          if (runLenC === 5) penalty += 3;
          else if (runLenC > 5) penalty += 1;
        } else {
          runColorC = grid[c][r];
          runLenC = 1;
        }
      }
    }

    // Rule 2: 2x2 blocks of same color
    for (r = 0; r < size - 1; r++) {
      for (c = 0; c < size - 1; c++) {
        var v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) {
          penalty += 3;
        }
      }
    }

    // Rule 3: Finder-like 1:1:3:1:1 pattern with 4 light modules on either side
    function matchesFinderPattern(arr) {
      // 10111010000 or 00001011101
      var a = arr[0] === 1 && arr[1] === 0 && arr[2] === 1 && arr[3] === 1 && arr[4] === 1 &&
              arr[5] === 0 && arr[6] === 1 && arr[7] === 0 && arr[8] === 0 && arr[9] === 0 && arr[10] === 0;
      var b = arr[0] === 0 && arr[1] === 0 && arr[2] === 0 && arr[3] === 0 && arr[4] === 1 &&
              arr[5] === 0 && arr[6] === 1 && arr[7] === 1 && arr[8] === 1 && arr[9] === 0 && arr[10] === 1;
      return a || b;
    }

    var window11 = new Uint8Array(11);
    for (r = 0; r < size; r++) {
      for (c = 0; c <= size - 11; c++) {
        for (var k = 0; k < 11; k++) window11[k] = grid[r][c + k];
        if (matchesFinderPattern(window11)) penalty += 40;
        for (var k2 = 0; k2 < 11; k2++) window11[k2] = grid[c + k2][r];
        if (matchesFinderPattern(window11)) penalty += 40;
      }
    }

    // Rule 4: Proportion of dark modules
    var darkCount = 0;
    for (r = 0; r < size; r++) {
      for (c = 0; c < size; c++) {
        if (grid[r][c]) darkCount++;
      }
    }
    var percent = (darkCount * 100) / (size * size);
    var prev5 = Math.floor(percent / 5) * 5;
    var next5 = prev5 + 5;
    var dev = Math.min(Math.abs(prev5 - 50), Math.abs(next5 - 50)) / 5;
    penalty += dev * 10;

    return penalty;
  }

  /**
   * Generates a 2D QR Code matrix (0 = light, 1 = dark) for the given string.
   * @param {string} text
   * @param {{ ecLevel?: 'L'|'M' }} [options]
   * @returns {number[][]} Square 2D array of 0/1 modules
   */
  function generateMatrix(text, options) {
    var input = text == null ? '' : String(text);
    if (input.length === 0) input = ' ';

    var bytes = encodeUtf8(input);
    var requestedEc = options && options.ecLevel ? String(options.ecLevel).toUpperCase() : null;
    var sel = selectVersionAndEC(bytes.length, requestedEc);

    var dataCW = buildDataCodewords(bytes, sel.version, sel.ecLevel);
    var bits = interleaveBlocks(dataCW, sel.version, sel.ecLevel);

    var size = 17 + 4 * sel.version;
    var state = createEmptyGrid(size);
    drawFunctionPatterns(state, sel.version);
    placeCodewords(state, bits);

    var bestMask = 0;
    var bestPenalty = Infinity;
    var bestGrid = null;

    for (var m = 0; m < 8; m++) {
      var candidate = applyMask(state.grid, state.isFunc, m);
      writeFormatInfo(candidate, sel.ecLevel, m);
      var p = computePenalty(candidate);
      if (p < bestPenalty) {
        bestPenalty = p;
        bestMask = m;
        bestGrid = candidate;
      }
    }

    // Convert Uint8Array rows to standard JS number[][] for clean interoperability
    var matrix = new Array(size);
    for (var r = 0; r < size; r++) {
      matrix[r] = Array.prototype.slice.call(bestGrid[r]);
    }
    return matrix;
  }

  /**
   * Renders a QR Code for `text` onto the provided HTMLCanvasElement.
   * @param {HTMLCanvasElement} canvas
   * @param {string} text
   * @param {{ size?: number, margin?: number, darkColor?: string, lightColor?: string, ecLevel?: 'L'|'M' }} [options]
   * @returns {number[][]|null}
   */
  function drawToCanvas(canvas, text, options) {
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    var opts = options || {};
    var matrix = generateMatrix(text, opts);
    var n = matrix.length;

    var margin = typeof opts.margin === 'number' ? Math.max(0, opts.margin) : 2;
    var darkColor = opts.darkColor || '#0f172a';
    var lightColor = opts.lightColor || '#ffffff';

    var targetSize = typeof opts.size === 'number' && opts.size > 0
      ? opts.size
      : Math.min(canvas.width || 160, canvas.height || 160);

    if (typeof opts.size === 'number' && opts.size > 0) {
      canvas.width = targetSize;
      canvas.height = targetSize;
    }

    var w = canvas.width;
    var h = canvas.height;
    var ctx = canvas.getContext('2d');

    ctx.fillStyle = lightColor;
    ctx.fillRect(0, 0, w, h);

    var totalModules = n + margin * 2;
    var drawDim = Math.min(w, h);
    var offsetX = (w - drawDim) / 2;
    var offsetY = (h - drawDim) / 2;
    var modSize = drawDim / totalModules;

    ctx.fillStyle = darkColor;
    for (var r = 0; r < n; r++) {
      var y0 = Math.floor(offsetY + (r + margin) * modSize);
      var y1 = Math.floor(offsetY + (r + margin + 1) * modSize);
      var mh = Math.max(1, y1 - y0);
      for (var c = 0; c < n; c++) {
        if (matrix[r][c]) {
          var x0 = Math.floor(offsetX + (c + margin) * modSize);
          var x1 = Math.floor(offsetX + (c + margin + 1) * modSize);
          var mw = Math.max(1, x1 - x0);
          ctx.fillRect(x0, y0, mw, mh);
        }
      }
    }

    return matrix;
  }

  var AgriQR = {
    generateMatrix: generateMatrix,
    drawToCanvas: drawToCanvas
  };

  if (root) {
    root.AgriQR = AgriQR;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AgriQR;
  }
})(typeof window !== 'undefined' ? window : globalThis);
