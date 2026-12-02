/**
 * AgriPdfReader - 100% Offline Client-Side PDF Parser & Image Extractor
 * for AgriStack Farmer Registration Form PDFs.
 *
 * Extracts:
 *  - Farmer Photo (DCTDecode JPEG / FlateDecode RGB Image XObject)
 *  - Farmer ID, Farmer Name (English), Identifier/Father Name (English),
 *    Gender, Date of Birth, Mobile Number, Address (English)
 *  - Land Ownership Details table rows (State, Sub Dist, Village, Survey No, S/S, Area)
 *
 * Exposes window.AgriPdfReader = {
 *   parsePdfBuffer(arrayBuffer),
 *   parsePdfFile(file),
 *   extractFieldsFromPages(pagesTextItems)
 * }
 */
(function (root) {
  'use strict';

  /* ========================================================================
     1. Minimal RFC 1951 Inflate Fallback + Browser DecompressionStream
     ======================================================================== */

  function inflateRawSync(src) {
    var pos = 0;
    var bitBuf = 0;
    var bitCount = 0;
    var out = [];

    function readBits(n) {
      while (bitCount < n) {
        if (pos >= src.length) throw new Error('Unexpected end of deflate stream');
        bitBuf |= src[pos++] << bitCount;
        bitCount += 8;
      }
      var val = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n;
      bitCount -= n;
      return val;
    }

    function alignByte() {
      bitBuf = 0;
      bitCount = 0;
    }

    function buildTree(lengths) {
      var maxBits = 0;
      for (var i = 0; i < lengths.length; i++) {
        if (lengths[i] > maxBits) maxBits = lengths[i];
      }
      if (maxBits === 0) return { maxBits: 0, table: {} };
      var blCount = new Array(maxBits + 1).fill(0);
      for (var j = 0; j < lengths.length; j++) {
        if (lengths[j] > 0) blCount[lengths[j]]++;
      }
      var nextCode = new Array(maxBits + 1).fill(0);
      var code = 0;
      for (var bits = 1; bits <= maxBits; bits++) {
        code = (code + blCount[bits - 1]) << 1;
        nextCode[bits] = code;
      }
      var table = {};
      for (var sym = 0; sym < lengths.length; sym++) {
        var len = lengths[sym];
        if (len !== 0) {
          table[len + ':' + nextCode[len]] = sym;
          nextCode[len]++;
        }
      }
      return { maxBits: maxBits, table: table };
    }

    function decodeSymbol(tree) {
      var code = 0;
      for (var len = 1; len <= tree.maxBits; len++) {
        code = (code << 1) | readBits(1);
        var key = len + ':' + code;
        if (Object.prototype.hasOwnProperty.call(tree.table, key)) {
          return tree.table[key];
        }
      }
      throw new Error('Invalid Huffman symbol in deflate stream');
    }

    var LEN_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
    var LEN_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
    var DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
    var DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
    var CL_ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

    var fixedLit = null;
    var fixedDist = null;
    function getFixedTrees() {
      if (!fixedLit) {
        var ll = new Array(288);
        for (var i = 0; i <= 143; i++) ll[i] = 8;
        for (var j = 144; j <= 255; j++) ll[j] = 9;
        for (var k = 256; k <= 279; k++) ll[k] = 7;
        for (var m = 280; m <= 287; m++) ll[m] = 8;
        fixedLit = buildTree(ll);
        fixedDist = buildTree(new Array(32).fill(5));
      }
      return [fixedLit, fixedDist];
    }

    var bfinal = 0;
    do {
      bfinal = readBits(1);
      var btype = readBits(2);
      if (btype === 0) {
        alignByte();
        var len = src[pos] | (src[pos + 1] << 8);
        pos += 4;
        for (var u = 0; u < len; u++) out.push(src[pos++]);
      } else if (btype === 1 || btype === 2) {
        var litTree, distTree;
        if (btype === 1) {
          var ft = getFixedTrees();
          litTree = ft[0];
          distTree = ft[1];
        } else {
          var hlit = readBits(5) + 257;
          var hdist = readBits(5) + 1;
          var hclen = readBits(4) + 4;
          var clLengths = new Array(19).fill(0);
          for (var c = 0; c < hclen; c++) clLengths[CL_ORDER[c]] = readBits(3);
          var clTree = buildTree(clLengths);
          var allLens = [];
          while (allLens.length < hlit + hdist) {
            var sym = decodeSymbol(clTree);
            if (sym < 16) {
              allLens.push(sym);
            } else if (sym === 16) {
              var rep = readBits(2) + 3;
              var prev = allLens[allLens.length - 1] || 0;
              for (var r1 = 0; r1 < rep; r1++) allLens.push(prev);
            } else if (sym === 17) {
              var rep0 = readBits(3) + 3;
              for (var r2 = 0; r2 < rep0; r2++) allLens.push(0);
            } else {
              var rep1 = readBits(7) + 11;
              for (var r3 = 0; r3 < rep1; r3++) allLens.push(0);
            }
          }
          litTree = buildTree(allLens.slice(0, hlit));
          distTree = buildTree(allLens.slice(hlit));
        }

        while (true) {
          var symbol = decodeSymbol(litTree);
          if (symbol < 256) {
            out.push(symbol);
          } else if (symbol === 256) {
            break;
          } else {
            var lIdx = symbol - 257;
            var matchLen = LEN_BASE[lIdx] + readBits(LEN_EXTRA[lIdx]);
            var dSym = decodeSymbol(distTree);
            var dist = DIST_BASE[dSym] + readBits(DIST_EXTRA[dSym]);
            for (var p = 0; p < matchLen; p++) {
              out.push(out[out.length - dist]);
            }
          }
        }
      } else {
        throw new Error('Invalid deflate block type');
      }
    } while (!bfinal);

    return new Uint8Array(out);
  }

  function inflateZlibSync(bytes) {
    if (!bytes || bytes.length < 2) return bytes;
    var cmf = bytes[0];
    var flg = bytes[1];
    if ((cmf & 0x0f) === 8 && ((cmf * 256 + flg) % 31 === 0)) {
      var offset = (flg & 0x20) ? 6 : 2;
      return inflateRawSync(bytes.subarray(offset));
    }
    return inflateRawSync(bytes);
  }

  function decompressStream(bytes, format) {
    return new Promise(function (resolve, reject) {
      if (typeof DecompressionStream !== 'function') {
        reject(new Error('No DecompressionStream'));
        return;
      }
      try {
        var ds = new DecompressionStream(format);
        var writer = ds.writable.getWriter();
        writer.write(bytes).catch(function () {});
        writer.close().catch(function () {});
        new Response(ds.readable).arrayBuffer().then(function (buf) {
          resolve(new Uint8Array(buf));
        }, reject);
      } catch (err) {
        reject(err);
      }
    });
  }

  function inflateBytes(bytes) {
    if (!bytes || bytes.length === 0) return Promise.resolve(new Uint8Array(0));
    return decompressStream(bytes, 'deflate')
      .catch(function () { return decompressStream(bytes, 'deflate-raw'); })
      .catch(function () { return inflateZlibSync(bytes); });
  }

  /* ========================================================================
     2. Low-level PDF Object & Stream Scanner
     ======================================================================== */

  function bytesToLatin1(bytes, start, end) {
    var s = start || 0;
    var e = end == null ? bytes.length : end;
    var chunks = [];
    for (var i = s; i < e; i += 8192) {
      var slice = bytes.subarray(i, Math.min(i + 8192, e));
      chunks.push(String.fromCharCode.apply(null, slice));
    }
    return chunks.join('');
  }

  function parseDictHeader(str) {
    var info = {};
    var typeM = /\/Type\s*\/([A-Za-z0-9]+)/.exec(str);
    if (typeM) info.type = typeM[1];
    var subM = /\/Subtype\s*\/([A-Za-z0-9]+)/.exec(str);
    if (subM) info.subtype = subM[1];
    var wM = /\/Width\s+(\d+)/.exec(str);
    if (wM) info.width = parseInt(wM[1], 10);
    var hM = /\/Height\s+(\d+)/.exec(str);
    if (hM) info.height = parseInt(hM[1], 10);
    var bpcM = /\/BitsPerComponent\s+(\d+)/.exec(str);
    if (bpcM) info.bpc = parseInt(bpcM[1], 10);
    var lenM = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(str);
    if (lenM) info.length = parseInt(lenM[1], 10);
    var predM = /\/Predictor\s+(\d+)/.exec(str);
    if (predM) info.predictor = parseInt(predM[1], 10);
    var colsM = /\/Columns\s+(\d+)/.exec(str);
    if (colsM) info.columns = parseInt(colsM[1], 10);
    var csM = /\/ColorSpace\s*\/([A-Za-z0-9]+)/.exec(str);
    if (csM) info.colorSpace = csM[1];

    var filters = [];
    var fArrM = /\/Filter\s*\[([^\]]+)\]/.exec(str);
    if (fArrM) {
      var reF = /\/([A-Za-z0-9]+)/g;
      var fm;
      while ((fm = reF.exec(fArrM[1])) !== null) filters.push(fm[1]);
    } else {
      var fSingleM = /\/Filter\s*\/([A-Za-z0-9]+)/.exec(str);
      if (fSingleM) filters.push(fSingleM[1]);
    }
    info.filters = filters;

    // References useful for Pages / Fonts / ToUnicode / XObjects
    var refs = [];
    var refRe = /(\d+)\s+(\d+)\s+R/g;
    var rm;
    while ((rm = refRe.exec(str)) !== null) {
      refs.push(rm[1] + ' ' + rm[2]);
    }
    info.refs = refs;

    var contentsRefs = [];
    var cArrM = /\/Contents\s*\[([^\]]+)\]/.exec(str);
    if (cArrM) {
      var cr = /(\d+)\s+(\d+)\s+R/g;
      var crm;
      while ((crm = cr.exec(cArrM[1])) !== null) contentsRefs.push(crm[1] + ' ' + crm[2]);
    } else {
      var cSingleM = /\/Contents\s+(\d+)\s+(\d+)\s+R/.exec(str);
      if (cSingleM) contentsRefs.push(cSingleM[1] + ' ' + cSingleM[2]);
    }
    info.contentsRefs = contentsRefs;

    var toUniM = /\/ToUnicode\s+(\d+)\s+(\d+)\s+R/.exec(str);
    if (toUniM) info.toUnicodeRef = toUniM[1] + ' ' + toUniM[2];

    // Font resource mapping on page or Resources dict: /F1 12 0 R
    var fontRefs = {};
    var fontBlockM = /\/Font\s*<<([\s\S]*?)>>/.exec(str);
    if (fontBlockM) {
      var fEntryRe = /\/([A-Za-z0-9_.-]+)\s+(\d+)\s+(\d+)\s+R/g;
      var fem;
      while ((fem = fEntryRe.exec(fontBlockM[1])) !== null) {
        fontRefs[fem[1]] = fem[2] + ' ' + fem[3];
      }
    }
    info.fontRefs = fontRefs;

    var xobjRefs = [];
    var xobjBlockM = /\/XObject\s*<<([\s\S]*?)>>/.exec(str);
    if (xobjBlockM) {
      var xEntryRe = /\/([A-Za-z0-9_.-]+)\s+(\d+)\s+(\d+)\s+R/g;
      var xem;
      while ((xem = xEntryRe.exec(xobjBlockM[1])) !== null) {
        xobjRefs.push(xem[2] + ' ' + xem[3]);
      }
    }
    info.xobjRefs = xobjRefs;

    var resRefM = /\/Resources\s+(\d+)\s+(\d+)\s+R/.exec(str);
    if (resRefM) info.resourcesRef = resRefM[1] + ' ' + resRefM[2];

    var descM = /\/DescendantFonts\s*\[\s*(\d+)\s+(\d+)\s+R/.exec(str);
    if (descM) info.descendantRef = descM[1] + ' ' + descM[2];

    var firstM = /\/First\s+(\d+)/.exec(str);
    if (firstM) info.firstOffset = parseInt(firstM[1], 10);
    var nM = /\/N\s+(\d+)/.exec(str);
    if (nM) info.objCount = parseInt(nM[1], 10);

    return info;
  }

  function parsePdfObjects(bytes) {
    var latin = bytesToLatin1(bytes);
    var objects = Object.create(null);
    var objOrder = [];
    var objRe = /(?:^|[\r\n])\s*(\d+)\s+(\d+)\s+obj\b/g;
    var match;
    var positions = [];

    while ((match = objRe.exec(latin)) !== null) {
      positions.push({
        id: match[1] + ' ' + match[2],
        start: match.index + match[0].length
      });
    }

    for (var i = 0; i < positions.length; i++) {
      var pos = positions[i];
      var limit = i + 1 < positions.length ? positions[i + 1].start : latin.length;
      var slice = latin.slice(pos.start, limit);
      var endObjIdx = slice.indexOf('endobj');
      var body = endObjIdx !== -1 ? slice.slice(0, endObjIdx) : slice;

      var streamKwIdx = -1;
      var stRe = /\bstream(?:\r\n|\n|\r)/g;
      var stm = stRe.exec(body);
      var dictStr = body;
      var streamBytes = null;

      if (stm) {
        dictStr = body.slice(0, stm.index);
        streamKwIdx = pos.start + stm.index + stm[0].length;
        var dictInfo = parseDictHeader(dictStr);
        var streamEndIdx = -1;
        if (dictInfo.length != null && streamKwIdx + dictInfo.length <= bytes.length) {
          streamEndIdx = streamKwIdx + dictInfo.length;
        } else {
          var endStreamPos = latin.indexOf('endstream', streamKwIdx);
          if (endStreamPos !== -1) {
            streamEndIdx = endStreamPos;
            while (streamEndIdx > streamKwIdx && (bytes[streamEndIdx - 1] === 10 || bytes[streamEndIdx - 1] === 13)) {
              streamEndIdx--;
            }
          }
        }
        if (streamEndIdx !== -1 && streamEndIdx >= streamKwIdx) {
          streamBytes = bytes.subarray(streamKwIdx, streamEndIdx);
        }
      }

      var header = parseDictHeader(dictStr);
      objects[pos.id] = {
        id: pos.id,
        dictStr: dictStr,
        header: header,
        streamBytes: streamBytes
      };
      objOrder.push(pos.id);
    }

    return { objects: objects, objOrder: objOrder };
  }

  function decodeStreamObject(obj) {
    if (!obj || !obj.streamBytes) return Promise.resolve(new Uint8Array(0));
    var filters = (obj.header && obj.header.filters) || [];
    if (filters.indexOf('FlateDecode') !== -1) {
      return inflateBytes(obj.streamBytes);
    }
    return Promise.resolve(obj.streamBytes);
  }

  /* ========================================================================
     3. ToUnicode CMap & PDF String Decoders
     ======================================================================== */

  function hexToUnicodeString(hex) {
    var clean = hex.replace(/[^0-9a-fA-F]/g, '');
    if (clean.length % 2 === 1) clean = '0' + clean;
    if (clean.length === 2) {
      return String.fromCharCode(parseInt(clean, 16));
    }
    var out = '';
    for (var i = 0; i < clean.length; i += 4) {
      var chunk = clean.slice(i, i + 4);
      if (chunk.length < 4) chunk = chunk.padEnd(4, '0');
      var code = parseInt(chunk, 16);
      if (code > 0) out += String.fromCharCode(code);
    }
    return out;
  }

  function parseCMap(cmapText) {
    var map = Object.create(null);
    var keyLens = {};

    // beginbfchar ... endbfchar
    var bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
    var m1;
    while ((m1 = bfcharRe.exec(cmapText)) !== null) {
      var pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
      var pm;
      while ((pm = pairRe.exec(m1[1])) !== null) {
        var k = pm[1].toUpperCase();
        keyLens[k.length] = true;
        map[k] = hexToUnicodeString(pm[2]);
      }
    }

    // beginbfrange ... endbfrange
    var bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
    var m2;
    while ((m2 = bfrangeRe.exec(cmapText)) !== null) {
      var lines = m2[1].split(/\r?\n/);
      for (var i = 0; i < lines.length; i++) {
        var line = lines[i].trim();
        if (!line) continue;
        var rArr = /^<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*\[([^\]]+)\]/.exec(line);
        if (rArr) {
          var s1 = parseInt(rArr[1], 16);
          var e1 = parseInt(rArr[2], 16);
          var kl1 = rArr[1].length;
          keyLens[kl1] = true;
          var vals = rArr[3].match(/<([0-9a-fA-F]+)>/g) || [];
          for (var c1 = s1, vi = 0; c1 <= e1 && vi < vals.length; c1++, vi++) {
            var hexKey1 = c1.toString(16).toUpperCase().padStart(kl1, '0');
            map[hexKey1] = hexToUnicodeString(vals[vi].slice(1, -1));
          }
          continue;
        }
        var rSingle = /^<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/.exec(line);
        if (rSingle) {
          var s2 = parseInt(rSingle[1], 16);
          var e2 = parseInt(rSingle[2], 16);
          var dst = parseInt(rSingle[3], 16);
          var kl2 = rSingle[1].length;
          keyLens[kl2] = true;
          var count = Math.min(e2 - s2, 512);
          for (var c2 = 0; c2 <= count; c2++) {
            var hexKey2 = (s2 + c2).toString(16).toUpperCase().padStart(kl2, '0');
            map[hexKey2] = String.fromCharCode(dst + c2);
          }
        }
      }
    }

    var lens = Object.keys(keyLens).map(function (x) { return parseInt(x, 10); }).sort(function (a, b) { return b - a; });
    return { map: map, keyLen: lens[0] || 4 };
  }

  function decodeLiteralPdfString(raw, cmap) {
    // Parse escape sequences inside (...)
    var bytes = [];
    for (var i = 0; i < raw.length; i++) {
      var ch = raw[i];
      if (ch === '\\' && i + 1 < raw.length) {
        var nxt = raw[++i];
        if (nxt === 'n') bytes.push(10);
        else if (nxt === 'r') bytes.push(13);
        else if (nxt === 't') bytes.push(9);
        else if (nxt === 'b') bytes.push(8);
        else if (nxt === 'f') bytes.push(12);
        else if (nxt === '(' || nxt === ')' || nxt === '\\') bytes.push(nxt.charCodeAt(0));
        else if (/[0-7]/.test(nxt)) {
          var oct = nxt;
          if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
          if (i + 1 < raw.length && /[0-7]/.test(raw[i + 1])) oct += raw[++i];
          bytes.push(parseInt(oct, 8) & 0xff);
        } else {
          bytes.push(nxt.charCodeAt(0));
        }
      } else {
        bytes.push(ch.charCodeAt(0) & 0xff);
      }
    }

    if (cmap && cmap.map) {
      var step = cmap.keyLen === 2 ? 1 : 2;
      if (bytes.length % step === 0) {
        var mapped = '';
        var hits = 0;
        for (var j = 0; j < bytes.length; j += step) {
          var hex = step === 1
            ? bytes[j].toString(16).toUpperCase().padStart(2, '0')
            : (bytes[j].toString(16).padStart(2, '0') + bytes[j + 1].toString(16).padStart(2, '0')).toUpperCase();
          if (Object.prototype.hasOwnProperty.call(cmap.map, hex)) {
            mapped += cmap.map[hex];
            hits++;
          } else {
            mapped += String.fromCharCode(bytes[j]);
          }
        }
        if (hits > 0) return mapped;
      }
    }

    var out = '';
    for (var k = 0; k < bytes.length; k++) {
      out += String.fromCharCode(bytes[k]);
    }
    return out;
  }

  function decodeHexPdfString(hexRaw, cmap) {
    var hex = hexRaw.replace(/[^0-9a-fA-F]/g, '').toUpperCase();
    if (!hex) return '';
    if (cmap && cmap.map) {
      var kLen = cmap.keyLen || 4;
      if (hex.length % kLen === 0) {
        var out = '';
        var hits = 0;
        for (var i = 0; i < hex.length; i += kLen) {
          var key = hex.slice(i, i + kLen);
          if (Object.prototype.hasOwnProperty.call(cmap.map, key)) {
            out += cmap.map[key];
            hits++;
          } else {
            var code = parseInt(key, 16);
            if (code >= 32) out += String.fromCharCode(code);
          }
        }
        if (hits > 0) return out;
      }
    }
    // Fallback: if looks like ASCII pairs
    if (hex.length % 2 === 0) {
      var ascii = '';
      var printable = 0;
      for (var j = 0; j < hex.length; j += 2) {
        var b = parseInt(hex.slice(j, j + 2), 16);
        if (b >= 32 && b <= 126) printable++;
        ascii += String.fromCharCode(b);
      }
      if (printable >= ascii.length * 0.7) return ascii;
    }
    return hexToUnicodeString(hex);
  }

  /* ========================================================================
     4. PDF Content Stream Text + Coordinate Extractor
     ======================================================================== */

  function mulMat(a, b) {
    return [
      a[0] * b[0] + a[1] * b[2],
      a[0] * b[1] + a[1] * b[3],
      a[2] * b[0] + a[3] * b[2],
      a[2] * b[1] + a[3] * b[3],
      a[4] * b[0] + a[5] * b[2] + b[4],
      a[4] * b[1] + a[5] * b[3] + b[5]
    ];
  }

  function tokenizeContentStream(streamStr) {
    var tokens = [];
    var i = 0;
    var n = streamStr.length;

    while (i < n) {
      var ch = streamStr[i];
      if (ch <= ' ') { i++; continue; }
      if (ch === '%') {
        while (i < n && streamStr[i] !== '\n' && streamStr[i] !== '\r') i++;
        continue;
      }
      if (ch === '(') {
        i++;
        var depth = 1;
        var start = i;
        while (i < n && depth > 0) {
          if (streamStr[i] === '\\') { i += 2; continue; }
          if (streamStr[i] === '(') depth++;
          else if (streamStr[i] === ')') {
            depth--;
            if (depth === 0) break;
          }
          i++;
        }
        tokens.push({ type: 'str', val: streamStr.slice(start, i) });
        i++;
        continue;
      }
      if (ch === '<' && streamStr[i + 1] !== '<') {
        i++;
        var hStart = i;
        while (i < n && streamStr[i] !== '>') i++;
        tokens.push({ type: 'hex', val: streamStr.slice(hStart, i) });
        i++;
        continue;
      }
      if (ch === '<' && streamStr[i + 1] === '<') {
        i += 2;
        tokens.push({ type: 'op', val: '<<' });
        continue;
      }
      if (ch === '>' && streamStr[i + 1] === '>') {
        i += 2;
        tokens.push({ type: 'op', val: '>>' });
        continue;
      }
      if (ch === '[' || ch === ']') {
        tokens.push({ type: ch, val: ch });
        i++;
        continue;
      }
      if (ch === '/') {
        i++;
        var nStart = i;
        while (i < n && streamStr[i] > ' ' && '()<>[]{}/%'.indexOf(streamStr[i]) === -1) i++;
        tokens.push({ type: 'name', val: streamStr.slice(nStart, i) });
        continue;
      }
      var wStart = i;
      while (i < n && streamStr[i] > ' ' && '()<>[]{}/%'.indexOf(streamStr[i]) === -1) i++;
      var word = streamStr.slice(wStart, i);
      if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
        tokens.push({ type: 'num', val: parseFloat(word) });
      } else {
        tokens.push({ type: 'op', val: word });
      }
    }
    return tokens;
  }

  function extractTextItemsFromStream(streamStr, fontCmaps, pageNum) {
    var tokens = tokenizeContentStream(streamStr);
    var items = [];
    var stack = [];
    var ctmStack = [];
    var ctm = [1, 0, 0, 1, 0, 0];
    var tm = [1, 0, 0, 1, 0, 0];
    var tlm = [1, 0, 0, 1, 0, 0];
    var tl = 0;
    var activeFont = null;

    function pushText(str) {
      var cleaned = str.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
      if (!cleaned || !cleaned.trim()) return;
      var combined = mulMat(tm, ctm);
      items.push({
        page: pageNum,
        x: Math.round(combined[4] * 10) / 10,
        y: Math.round(combined[5] * 10) / 10,
        text: cleaned
      });
    }

    function readTokenText(tok) {
      var cmap = activeFont ? fontCmaps[activeFont] : null;
      if (tok.type === 'str') return decodeLiteralPdfString(tok.val, cmap);
      if (tok.type === 'hex') return decodeHexPdfString(tok.val, cmap);
      return '';
    }

    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (tok.type === '[') {
        var arr = [];
        i++;
        while (i < tokens.length && tokens[i].type !== ']') {
          arr.push(tokens[i]);
          i++;
        }
        stack.push({ type: 'arr', val: arr });
        continue;
      }
      if (tok.type !== 'op') {
        stack.push(tok);
        continue;
      }

      var op = tok.val;
      if (op === 'q') {
        ctmStack.push(ctm.slice());
      } else if (op === 'Q') {
        if (ctmStack.length) ctm = ctmStack.pop();
      } else if (op === 'cm' && stack.length >= 6) {
        var cmArgs = stack.slice(-6).map(function (t) { return t.val; });
        ctm = mulMat(cmArgs, ctm);
      } else if (op === 'BT') {
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
      } else if (op === 'Tf' && stack.length >= 2) {
        var fTok = stack[stack.length - 2];
        if (fTok && fTok.type === 'name') activeFont = fTok.val;
      } else if (op === 'TL' && stack.length >= 1) {
        tl = Number(stack[stack.length - 1].val) || 0;
      } else if ((op === 'Td' || op === 'TD') && stack.length >= 2) {
        var tx = Number(stack[stack.length - 2].val) || 0;
        var ty = Number(stack[stack.length - 1].val) || 0;
        if (op === 'TD') tl = -ty;
        tlm = mulMat([1, 0, 0, 1, tx, ty], tlm);
        tm = tlm.slice();
      } else if (op === 'Tm' && stack.length >= 6) {
        var mArgs = stack.slice(-6).map(function (t) { return Number(t.val) || 0; });
        tm = mArgs;
        tlm = mArgs.slice();
      } else if (op === 'T*') {
        tlm = mulMat([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm.slice();
      } else if (op === 'Tj' && stack.length >= 1) {
        pushText(readTokenText(stack[stack.length - 1]));
      } else if (op === "'" && stack.length >= 1) {
        tlm = mulMat([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm.slice();
        pushText(readTokenText(stack[stack.length - 1]));
      } else if (op === '"' && stack.length >= 3) {
        tlm = mulMat([1, 0, 0, 1, 0, -tl], tlm);
        tm = tlm.slice();
        pushText(readTokenText(stack[stack.length - 1]));
      } else if (op === 'TJ' && stack.length >= 1) {
        var arrTok = stack[stack.length - 1];
        if (arrTok && arrTok.type === 'arr') {
          var combinedTxt = '';
          for (var ai = 0; ai < arrTok.val.length; ai++) {
            var item = arrTok.val[ai];
            if (item.type === 'str' || item.type === 'hex') {
              combinedTxt += readTokenText(item);
            } else if (item.type === 'num' && item.val < -180 && combinedTxt && combinedTxt[combinedTxt.length - 1] !== ' ') {
              combinedTxt += ' ';
            }
          }
          pushText(combinedTxt);
        }
      }
      stack.length = 0;
    }

    return items;
  }

  /* ========================================================================
     5. Embedded Farmer Photograph Extractor (JPEG & FlateDecode RGB)
     ======================================================================== */

  function uint8ToBase64(bytes) {
    var binary = '';
    var chunk = 8192;
    for (var i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    if (typeof btoa === 'function') return btoa(binary);
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    return '';
  }

  function decodePngPredictorRows(raw, width, channels) {
    var bpp = channels;
    var rowLen = width * bpp;
    var stride = rowLen + 1;
    if (raw.length < stride) return raw;
    var out = new Uint8Array(width * Math.floor(raw.length / stride) * bpp);
    var rows = Math.floor(raw.length / stride);
    for (var y = 0; y < rows; y++) {
      var filter = raw[y * stride];
      var srcOff = y * stride + 1;
      var dstOff = y * rowLen;
      for (var x = 0; x < rowLen; x++) {
        var cur = raw[srcOff + x];
        var left = x >= bpp ? out[dstOff + x - bpp] : 0;
        var up = y > 0 ? out[dstOff - rowLen + x] : 0;
        var upLeft = (y > 0 && x >= bpp) ? out[dstOff - rowLen + x - bpp] : 0;
        var val = cur;
        if (filter === 1) val = (cur + left) & 0xff;
        else if (filter === 2) val = (cur + up) & 0xff;
        else if (filter === 3) val = (cur + ((left + up) >> 1)) & 0xff;
        else if (filter === 4) {
          var p = left + up - upLeft;
          var pa = Math.abs(p - left);
          var pb = Math.abs(p - up);
          var pc = Math.abs(p - upLeft);
          var pr = (pa <= pb && pa <= pc) ? left : (pb <= pc ? up : upLeft);
          val = (cur + pr) & 0xff;
        }
        out[dstOff + x] = val;
      }
    }
    return out;
  }

  function imageObjectToDataUrl(obj) {
    if (!obj || !obj.streamBytes || !obj.header) return Promise.resolve('');
    var h = obj.header;
    var filters = h.filters || [];

    if (filters.indexOf('DCTDecode') !== -1) {
      return Promise.resolve('data:image/jpeg;base64,' + uint8ToBase64(obj.streamBytes));
    }

    if (filters.indexOf('FlateDecode') !== -1 && h.width && h.height && typeof document !== 'undefined') {
      return inflateBytes(obj.streamBytes).then(function (raw) {
        var channels = h.colorSpace === 'DeviceGray' ? 1 : 3;
        var expectedNoPred = h.width * h.height * channels;
        var pixels = raw;
        if (raw.length === (h.width * channels + 1) * h.height || (h.predictor && h.predictor >= 10)) {
          pixels = decodePngPredictorRows(raw, h.width, channels);
        }
        if (pixels.length < expectedNoPred) return '';

        var canvas = document.createElement('canvas');
        canvas.width = h.width;
        canvas.height = h.height;
        var ctx = canvas.getContext('2d');
        var imgData = ctx.createImageData(h.width, h.height);
        var d = imgData.data;
        var total = h.width * h.height;

        for (var i = 0; i < total; i++) {
          var di = i * 4;
          if (channels === 1) {
            var g = pixels[i];
            d[di] = g; d[di + 1] = g; d[di + 2] = g; d[di + 3] = 255;
          } else {
            var si = i * 3;
            d[di] = pixels[si];
            d[di + 1] = pixels[si + 1];
            d[di + 2] = pixels[si + 2];
            d[di + 3] = 255;
          }
        }
        ctx.putImageData(imgData, 0, 0);
        return canvas.toDataURL('image/png');
      }).catch(function () { return ''; });
    }

    return Promise.resolve('');
  }

  function scoreImageCandidate(obj, isPageOne) {
    var h = (obj && obj.header) || {};
    var w = h.width || 0;
    var ht = h.height || 0;
    if (w < 40 || ht < 40) return -1;
    // Full-page rasterized PDFs (e.g. html2canvas / scanned pages) are NOT standalone passport photos
    if (w >= 650 && ht >= 850) return -1;
    if (w >= 950 && ht >= 650) return -1;
    var ratio = w / ht;
    var score = isPageOne ? 500 : 100;
    if (ratio >= 0.55 && ratio <= 1.15) score += 300;
    else if (ratio > 2.4) score -= 300;
    if ((h.filters || []).indexOf('DCTDecode') !== -1) score += 120;
    if (h.colorSpace !== 'DeviceGray') score += 60;
    score += Math.min(200, Math.floor((w * ht) / 500));
    return score;
  }

  /* ========================================================================
     6. AgriStack Farmer Registration Form Layout & Field Extractor
     ======================================================================== */

  function cleanText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function normalizeAddress(raw) {
    var s = cleanText(raw);
    s = s.replace(/^(?:[-,\s])+/, '').replace(/(?:[-,\s])+$/, '');
    s = s.replace(/\s*,\s*(?:-\s*,\s*)+/g, ', ').replace(/\s*,\s*,+/g, ', ').replace(/,\s*$/, '');
    return cleanText(s);
  }

  function dmyToIso(raw) {
    var m = /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/.exec(String(raw || ''));
    if (!m) return '';
    var d = m[1].padStart(2, '0');
    var mo = m[2].padStart(2, '0');
    var y = m[3];
    return y + '-' + mo + '-' + d;
  }

  function groupPageItemsIntoLines(items) {
    var sorted = items.slice().sort(function (a, b) {
      if (Math.abs(b.y - a.y) > 4.5) return b.y - a.y;
      return a.x - b.x;
    });

    var lines = [];
    for (var i = 0; i < sorted.length; i++) {
      var it = sorted[i];
      var last = lines[lines.length - 1];
      if (last && Math.abs(last.y - it.y) <= 4.5) {
        last.items.push(it);
      } else {
        lines.push({ page: it.page, y: it.y, items: [it] });
      }
    }

    for (var j = 0; j < lines.length; j++) {
      lines[j].items.sort(function (a, b) { return a.x - b.x; });
      lines[j].text = cleanText(lines[j].items.map(function (x) { return x.text; }).join(' '));
    }
    return lines;
  }

  function joinWrappedCellTokens(tokens) {
    if (!tokens || tokens.length === 0) return '';
    // Group by line Y first
    var sorted = tokens.slice().sort(function (a, b) {
      if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
      return a.x - b.x;
    });
    var rows = [];
    for (var i = 0; i < sorted.length; i++) {
      var t = sorted[i];
      var prev = rows[rows.length - 1];
      if (prev && Math.abs(prev.y - t.y) <= 3.5) {
        prev.parts.push(t.text);
      } else {
        rows.push({ y: t.y, parts: [t.text] });
      }
    }

    var result = '';
    for (var r = 0; r < rows.length; r++) {
      var lineTxt = cleanText(rows[r].parts.join(' '));
      if (!lineTxt) continue;
      if (!result) {
        result = lineTxt;
      } else {
        var lastChar = result[result.length - 1];
        var firstChar = lineTxt[0];
        // Join wrapped digits (e.g. 172\n765...) or mid-word lowercase wrap (Shrawas\nti, Chitaipu\nr) without space
        if ((/\d/.test(lastChar) && /^\d+$/.test(lineTxt)) ||
            (/[a-z]/.test(lastChar) && /^[a-z]+$/.test(lineTxt) && lineTxt.length <= 4)) {
          result += lineTxt;
        } else {
          result += ' ' + lineTxt;
        }
      }
    }
    return cleanText(result);
  }

  function extractFieldsFromPages(pagesTextItems) {
    var allItems = [];
    for (var p = 0; p < pagesTextItems.length; p++) {
      var pItems = pagesTextItems[p] || [];
      for (var k = 0; k < pItems.length; k++) allItems.push(pItems[k]);
    }

    var fields = {};
    var lands = [];

    // Process page-by-page lines for coordinate-aware label/value matching
    var pageLinesList = pagesTextItems.map(groupPageItemsIntoLines);
    var flatLines = [];
    for (var pl = 0; pl < pageLinesList.length; pl++) {
      for (var li = 0; li < pageLinesList[pl].length; li++) {
        flatLines.push(pageLinesList[pl][li]);
      }
    }

    // 1. Farmer ID (specifically exclude Farmer enrollment number)
    for (var i = 0; i < flatLines.length; i++) {
      var txt = flatLines[i].text;
      var fidInline = /Farmer\s*ID\s*:\s*([A-Za-z0-9_-]{6,22})/i.exec(txt);
      if (fidInline) {
        fields.farmerId = fidInline[1];
        break;
      }
      if (/^Farmer\s*ID\s*:?$/i.test(txt) && i + 1 < flatLines.length) {
        var nextId = cleanText(flatLines[i + 1].text);
        if (/^[A-Za-z0-9_-]{6,22}$/.test(nextId) && nextId.indexOf('_') === -1) {
          fields.farmerId = nextId;
          break;
        }
      }
    }

    // Helper: find token matching label regex, then find value either to its right on same line or directly below in same column box
    function findToken(re) {
      for (var pIdx = 0; pIdx < pagesTextItems.length; pIdx++) {
        var lines = pageLinesList[pIdx];
        for (var lIdx = 0; lIdx < lines.length; lIdx++) {
          var line = lines[lIdx];
          if (re.test(line.text)) {
            // Find the start token matching the first word of label
            return { pageIdx: pIdx, lineIdx: lIdx, line: line };
          }
        }
      }
      return null;
    }

    // 2. Farmer Name as per Aadhaar in English (left-side box)
    var nameMatch = findToken(/Farmer\s*Name\s*as\s*per\s*Aadhaar\s*in\s*English/i);
    if (nameMatch) {
      var nLine = nameMatch.line;
      var nItems = pagesTextItems[nameMatch.pageIdx];
      // Find leftmost X of "Farmer Name as per Aadhaar"
      var labelMinX = nLine.items[0].x;
      // Right boundary is "Farmer's Name in Local Language" if on same line
      var localStart = nLine.items.find(function (t) { return /Local|Language|Farmer's/i.test(t.text) && t.x > labelMinX + 80; });
      var maxX = localStart ? localStart.x - 10 : labelMinX + 260;

      var belowName = nItems.filter(function (t) {
        return t.y < nLine.y - 3 && t.y > nLine.y - 34 && t.x >= labelMinX - 15 && t.x < maxX && !/Gender|Caste|Date/i.test(t.text);
      });
      if (belowName.length > 0) {
        fields.name = joinWrappedCellTokens(belowName);
      }
    }
    if (!fields.name) {
      for (var ni = 0; ni < flatLines.length; ni++) {
        var nm = /Farmer\s*Name(?:\s*as\s*per\s*Aadhaar\s*in\s*English)?\s*[:\-]?\s*([A-Za-z][A-Za-z\s.]{1,45})$/i.exec(flatLines[ni].text);
        if (nm && !/Local\s*Language/i.test(nm[1])) { fields.name = cleanText(nm[1]); break; }
      }
    }

    // 3. Gender & Date of Birth
    for (var gi = 0; gi < flatLines.length; gi++) {
      var gt = flatLines[gi].text;
      if (!fields.gender) {
        var gm = /\bGender\s*[:\-]?\s*(Male|Female|Other|Transgender)\b/i.exec(gt);
        if (gm) fields.gender = gm[1].charAt(0).toUpperCase() + gm[1].slice(1).toLowerCase();
      }
      if (!fields.dob) {
        var dm = /\bDate\s*of\s*Birth\s*[:\-]?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/i.exec(gt);
        if (dm) fields.dob = dmyToIso(dm[1]);
      }
    }

    // 4. Identifier Name In English (Father/Guardian name, left-side box)
    var idMatch = findToken(/Identifier\s*Name\s*In\s*English/i);
    if (idMatch) {
      var idLine = idMatch.line;
      var idItems = pagesTextItems[idMatch.pageIdx];
      var idLabelX = idLine.items[0].x;
      var idLocal = idLine.items.find(function (t) { return /Local|Language/i.test(t.text) && t.x > idLabelX + 80; });
      var idMaxX = idLocal ? idLocal.x - 10 : idLabelX + 260;

      // Same line after "Identifier Name In English" (notice in Page 1 screenshot, "Birja" is right next to "Identifier Name In English"!)
      var inlineIdent = /Identifier\s*Name\s*In\s*English\s*[:\-]?\s*([A-Za-z][A-Za-z\s.]{1,45}?)(?=\s+Identifier\s*Name\s*in\s*Local|\s*$)/i.exec(idLine.text);
      if (inlineIdent && cleanText(inlineIdent[1])) {
        fields.father = cleanText(inlineIdent[1]);
      } else {
        var belowId = idItems.filter(function (t) {
          return t.y < idLine.y - 3 && t.y > idLine.y - 34 && t.x >= idLabelX - 15 && t.x < idMaxX && !/Contact|Details/i.test(t.text);
        });
        if (belowId.length > 0) {
          fields.father = joinWrappedCellTokens(belowId);
        }
      }
    }

    // 5. Mobile Number
    for (var mi = 0; mi < flatLines.length; mi++) {
      var mm = /\bMobile\s*Number\s*[:\-]?\s*(?:\+?91[\s\-]?)?([6-9]\d{9})\b/i.exec(flatLines[mi].text);
      if (mm) {
        fields.mobile = mm[1];
        break;
      }
    }

    // 6. Address In English (left-side box)
    var addrMatch = findToken(/Address\s*In\s*English/i);
    if (addrMatch) {
      var aLine = addrMatch.line;
      var inlineAddr = /Address\s*In\s*English\s*[:\-]?\s*(.+?)(?=\s+Address\s*In\s*Local|\s*$)/i.exec(aLine.text);
      if (inlineAddr && cleanText(inlineAddr[1])) {
        fields.address = normalizeAddress(inlineAddr[1]);
      } else {
        var aItems = pagesTextItems[addrMatch.pageIdx];
        var aLabelX = aLine.items[0].x;
        var aLocal = aLine.items.find(function (t) { return /Local|Language/i.test(t.text) && t.x > aLabelX + 80; });
        var aMaxX = aLocal ? aLocal.x - 10 : aLabelX + 260;
        var belowAddr = aItems.filter(function (t) {
          return t.y < aLine.y - 3 && t.y > aLine.y - 34 && t.x >= aLabelX - 15 && t.x < aMaxX && !/Farmer\s*type|Occupations/i.test(t.text);
        });
        if (belowAddr.length > 0) {
          fields.address = normalizeAddress(joinWrappedCellTokens(belowAddr));
        }
      }
    }

    // 7. Aadhaar if explicitly present anywhere
    for (var ai = 0; ai < flatLines.length; ai++) {
      var am = /\bAadhaa?r\s*(?:No\.?|Number)?\s*[:\-]?\s*(\d{4}[\s\-]?\d{4}[\s\-]?\d{4})\b/i.exec(flatLines[ai].text);
      if (am) {
        fields.aadhaar = am[1].replace(/\D+/g, '');
        break;
      }
    }

    // 8. Land Ownership Details Table (Coordinate-column reconstruction across Page 2 & Page 3+)
    var headerPageIdx = -1;
    var headerY = -1;
    var colDefs = [];

    for (var pIdx2 = 0; pIdx2 < pagesTextItems.length; pIdx2++) {
      var pItems2 = pagesTextItems[pIdx2];
      // Look for header band containing "State/UT" or "State" + "District" + "Village"
      var stateTok = pItems2.find(function (t) { return /^State(?:\/UT)?$/i.test(cleanText(t.text)); });
      var distTok = pItems2.find(function (t) { return /^District$/i.test(cleanText(t.text)); });
      var villTok = pItems2.find(function (t) { return /^Village$/i.test(cleanText(t.text)); });
      if (stateTok && distTok && villTok && Math.abs(stateTok.y - villTok.y) < 35) {
        headerPageIdx = pIdx2;
        headerY = Math.max(stateTok.y, distTok.y, villTok.y);
        // Gather all header tokens within Y band of header
        var hTokens = pItems2.filter(function (t) { return t.y <= headerY + 18 && t.y >= headerY - 38; });
        // Cluster header tokens by X into column centers
        hTokens.sort(function (a, b) { return a.x - b.x; });
        var xClusters = [];
        for (var hi = 0; hi < hTokens.length; hi++) {
          var ht = hTokens[hi];
          var prevC = xClusters[xClusters.length - 1];
          if (prevC && Math.abs(ht.x - prevC.x) < 28) {
            prevC.texts.push(ht.text);
          } else {
            xClusters.push({ x: ht.x, texts: [ht.text] });
          }
        }
        for (var ci = 0; ci < xClusters.length; ci++) {
          var label = cleanText(xClusters[ci].texts.join(' ')).toLowerCase();
          var key = '';
          if (/state/.test(label)) key = 'state';
          else if (/sub\s*dist|tehsil|taluka/.test(label)) key = 'subDist';
          else if (/district/.test(label)) key = 'district';
          else if (/village/.test(label)) key = 'village';
          else if (/s\/s|sub\s*survey/.test(label)) key = 'ss';
          else if (/s\s*no\.?|survey|khasra|gata/.test(label)) key = 'surveyNo';
          else if (/area|extent|rakba/.test(label)) key = 'area';
          else key = 'other_' + ci;
          colDefs.push({ key: key, x: xClusters[ci].x });
        }
        break;
      }
    }

    if (headerPageIdx !== -1 && colDefs.length >= 4) {
      // Compute X boundaries between columns
      colDefs.sort(function (a, b) { return a.x - b.x; });
      for (var cIdx = 0; cIdx < colDefs.length; cIdx++) {
        colDefs[cIdx].minX = cIdx === 0 ? -9999 : (colDefs[cIdx - 1].x + colDefs[cIdx].x) / 2 - 4;
        colDefs[cIdx].maxX = cIdx === colDefs.length - 1 ? 9999 : (colDefs[cIdx].x + colDefs[cIdx + 1].x) / 2 - 4;
      }

      var stateCol = colDefs.find(function (c) { return c.key === 'state'; });
      var rowTokensByPage = [];

      for (var rp = headerPageIdx; rp < pagesTextItems.length; rp++) {
        var itemsRp = pagesTextItems[rp];
        var minYBound = rp === headerPageIdx ? headerY - 40 : 99999;
        var bodyItems = itemsRp.filter(function (t) { return t.y < minYBound; });
        if (bodyItems.length === 0) continue;

        // Detect row starts using items falling inside the State column (e.g. "UTTAR" or "UTTAR PRADESH")
        var anchors = bodyItems.filter(function (t) {
          return stateCol && t.x >= stateCol.minX && t.x < stateCol.maxX && /^[A-Z]/.test(cleanText(t.text));
        }).sort(function (a, b) { return b.y - a.y; });

        // Merge wrapped lines of "UTTAR" + "PRADESH" into one row anchor (within ~18pt below top line)
        var rowTops = [];
        for (var ai2 = 0; ai2 < anchors.length; ai2++) {
          var anc = anchors[ai2];
          var prevTop = rowTops[rowTops.length - 1];
          if (prevTop && prevTop.y - anc.y < 22) continue;
          rowTops.push({ y: anc.y });
        }

        for (var rti = 0; rti < rowTops.length; rti++) {
          var topY = rowTops[rti].y + 8;
          var botY = rti + 1 < rowTops.length ? rowTops[rti + 1].y + 8 : -9999;
          var sliceTokens = bodyItems.filter(function (t) { return t.y <= topY && t.y > botY; });
          if (sliceTokens.length > 0) rowTokensByPage.push(sliceTokens);
        }
      }

      for (var rbi = 0; rbi < rowTokensByPage.length && lands.length < 5; rbi++) {
        var rTokens = rowTokensByPage[rbi];
        var rowObj = { state: '', subDist: '', village: '', surveyNo: '', ss: '', area: '' };
        for (var c2 = 0; c2 < colDefs.length; c2++) {
          var col = colDefs[c2];
          if (!Object.prototype.hasOwnProperty.call(rowObj, col.key)) continue;
          var cellToks = rTokens.filter(function (t) { return t.x >= col.minX && t.x < col.maxX; });
          rowObj[col.key] = joinWrappedCellTokens(cellToks);
        }
        if (rowObj.state || rowObj.village || rowObj.surveyNo) {
          lands.push(rowObj);
        }
      }
    }

    return {
      fields: fields,
      lands: lands
    };
  }

  /* ========================================================================
     7. Public Entrypoints
     ======================================================================== */

  function unpackObjectStreams(objects, objOrder) {
    var objStmPromises = [];
    for (var i = 0; i < objOrder.length; i++) {
      (function (stmObj) {
        if (!stmObj || !stmObj.header || stmObj.header.type !== 'ObjStm' || !stmObj.streamBytes) return;
        objStmPromises.push(
          decodeStreamObject(stmObj).then(function (rawBytes) {
            var text = bytesToLatin1(rawBytes);
            var first = stmObj.header.firstOffset || 0;
            var count = stmObj.header.objCount || 0;
            var headerTokens = text.slice(0, first).trim().split(/\s+/);
            var pairs = [];
            for (var p = 0; p + 1 < headerTokens.length && pairs.length < count; p += 2) {
              pairs.push({
                num: headerTokens[p],
                off: first + parseInt(headerTokens[p + 1], 10)
              });
            }
            for (var k = 0; k < pairs.length; k++) {
              var start = pairs[k].off;
              var end = k + 1 < pairs.length ? pairs[k + 1].off : text.length;
              var dictBody = text.slice(start, end).trim();
              var oid = pairs[k].num + ' 0';
              if (!objects[oid]) {
                objects[oid] = {
                  id: oid,
                  dictStr: dictBody,
                  header: parseDictHeader(dictBody),
                  streamBytes: null
                };
                objOrder.push(oid);
              }
            }
          }).catch(function () {})
        );
      })(objects[objOrder[i]]);
    }
    return Promise.all(objStmPromises);
  }

  function parsePdfBuffer(arrayBuffer) {
    var bytes = new Uint8Array(arrayBuffer);
    var parsed = parsePdfObjects(bytes);
    var objects = parsed.objects;
    var objOrder = parsed.objOrder;

    return unpackObjectStreams(objects, objOrder).then(function () {
      return parseUnpackedPdf(objects, objOrder);
    });
  }

  function parseUnpackedPdf(objects, objOrder) {

    // Identify Page objects in document order
    var pageIds = [];
    for (var i = 0; i < objOrder.length; i++) {
      var o = objects[objOrder[i]];
      if (o && o.header && o.header.type === 'Page') {
        pageIds.push(o.id);
      }
    }

    // Fallback if /Type /Page wasn't inline (treat objects with /Contents as pages)
    if (pageIds.length === 0) {
      for (var j = 0; j < objOrder.length; j++) {
        var o2 = objects[objOrder[j]];
        if (o2 && o2.header && o2.header.contentsRefs && o2.header.contentsRefs.length > 0) {
          pageIds.push(o2.id);
        }
      }
    }

    // Build ToUnicode CMap lookup across all Font objects
    var cmapsByObjId = Object.create(null);
    var cmapPromises = [];

    for (var fi = 0; fi < objOrder.length; fi++) {
      (function (fontObj) {
        if (!fontObj || !fontObj.header) return;
        var uniRef = fontObj.header.toUnicodeRef;
        if (!uniRef && fontObj.header.descendantRef && objects[fontObj.header.descendantRef]) {
          uniRef = objects[fontObj.header.descendantRef].header.toUnicodeRef;
        }
        if (uniRef && objects[uniRef]) {
          cmapPromises.push(
            decodeStreamObject(objects[uniRef]).then(function (uBytes) {
              var text = bytesToLatin1(uBytes);
              cmapsByObjId[fontObj.id] = parseCMap(text);
            }).catch(function () {})
          );
        }
      })(objects[objOrder[fi]]);
    }

    return Promise.all(cmapPromises).then(function () {
      // Extract text items per page
      var pagePromises = pageIds.map(function (pid, pIdx) {
        var pageObj = objects[pid];
        if (!pageObj) return Promise.resolve([]);

        var fontCmaps = Object.create(null);
        var resDicts = [pageObj.header];
        if (pageObj.header.resourcesRef && objects[pageObj.header.resourcesRef]) {
          resDicts.push(objects[pageObj.header.resourcesRef].header);
        }
        for (var rdi = 0; rdi < resDicts.length; rdi++) {
          var fMap = (resDicts[rdi] && resDicts[rdi].fontRefs) || {};
          for (var fname in fMap) {
            if (Object.prototype.hasOwnProperty.call(fMap, fname) && cmapsByObjId[fMap[fname]]) {
              fontCmaps[fname] = cmapsByObjId[fMap[fname]];
            }
          }
        }

        var contentIds = (pageObj.header && pageObj.header.contentsRefs) || [];
        return Promise.all(contentIds.map(function (cid) {
          return decodeStreamObject(objects[cid]).then(function (cBytes) {
            return bytesToLatin1(cBytes);
          });
        })).then(function (streams) {
          var combinedStream = streams.join('\n');
          return extractTextItemsFromStream(combinedStream, fontCmaps, pIdx + 1);
        });
      });

      // Find best farmer photograph XObject (preferring Page 1 XObjects)
      var pageOneXObjs = Object.create(null);
      if (pageIds.length > 0 && objects[pageIds[0]]) {
        var p1 = objects[pageIds[0]];
        var p1X = (p1.header && p1.header.xobjRefs) || [];
        if (p1.header.resourcesRef && objects[p1.header.resourcesRef]) {
          p1X = p1X.concat(objects[p1.header.resourcesRef].header.xobjRefs || []);
        }
        for (var xi = 0; xi < p1X.length; xi++) pageOneXObjs[p1X[xi]] = true;
      }

      var bestImgObj = null;
      var bestScore = -1;
      var pageImageRefs = [];

      // Collect page-level XObject images in page order for OCR fallback on rasterized PDFs
      for (var pi = 0; pi < pageIds.length; pi++) {
        var pg = objects[pageIds[pi]];
        if (!pg || !pg.header) continue;
        var pgX = (pg.header.xobjRefs || []).slice();
        if (pg.header.resourcesRef && objects[pg.header.resourcesRef]) {
          pgX = pgX.concat(objects[pg.header.resourcesRef].header.xobjRefs || []);
        }
        for (var pxi = 0; pxi < pgX.length; pxi++) {
          var imgObj = objects[pgX[pxi]];
          if (imgObj && imgObj.header && imgObj.header.subtype === 'Image') {
            var iw = imgObj.header.width || 0;
            var ih = imgObj.header.height || 0;
            if (iw >= 300 && ih >= 300) {
              pageImageRefs.push({ pageIdx: pi, obj: imgObj, width: iw, height: ih });
            }
          }
        }
      }

      // Fallback if page XObject refs weren't directly matched: scan all large Image XObjects in object order
      if (pageImageRefs.length === 0) {
        var idxCounter = 0;
        for (var ai3 = 0; ai3 < objOrder.length; ai3++) {
          var anyImg = objects[objOrder[ai3]];
          if (anyImg && anyImg.header && anyImg.header.subtype === 'Image') {
            var aw = anyImg.header.width || 0;
            var ah = anyImg.header.height || 0;
            if (aw >= 600 && ah >= 500) {
              pageImageRefs.push({ pageIdx: idxCounter++, obj: anyImg, width: aw, height: ah });
            }
          }
        }
      }

      for (var ii = 0; ii < objOrder.length; ii++) {
        var cand = objects[objOrder[ii]];
        if (cand && cand.header && cand.header.subtype === 'Image') {
          var sc = scoreImageCandidate(cand, Boolean(pageOneXObjs[cand.id]));
          if (sc > bestScore) {
            bestScore = sc;
            bestImgObj = cand;
          }
        }
      }

      return Promise.all([
        Promise.all(pagePromises),
        bestImgObj ? imageObjectToDataUrl(bestImgObj) : Promise.resolve(''),
        Promise.all(pageImageRefs.map(function (entry) {
          return imageObjectToDataUrl(entry.obj).then(function (dataUrl) {
            return { pageIdx: entry.pageIdx, width: entry.width, height: entry.height, dataUrl: dataUrl };
          });
        }))
      ]).then(function (res) {
        var pagesItems = res[0];
        var photoDataUrl = res[1] || '';
        var pageImages = (res[2] || []).filter(function (item) { return Boolean(item.dataUrl); });
        var extracted = extractFieldsFromPages(pagesItems);
        if (photoDataUrl) {
          extracted.fields.photoDataUrl = photoDataUrl;
        }
        extracted.pageImages = pageImages;
        extracted.pageCount = pageIds.length;
        return extracted;
      });
    });
  }

  function parsePdfFile(file) {
    if (!file) return Promise.reject(new Error('No PDF file provided'));
    var readBuf = typeof file.arrayBuffer === 'function'
      ? file.arrayBuffer()
      : new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () { resolve(reader.result); };
          reader.onerror = function () { reject(new Error('Failed to read PDF file')); };
          reader.readAsArrayBuffer(file);
        });

    return readBuf.then(parsePdfBuffer);
  }

  var AgriPdfReader = {
    parsePdfBuffer: parsePdfBuffer,
    parsePdfFile: parsePdfFile,
    extractFieldsFromPages: extractFieldsFromPages
  };

  if (root) {
    root.AgriPdfReader = AgriPdfReader;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AgriPdfReader;
  }
})(typeof window !== 'undefined' ? window : globalThis);
