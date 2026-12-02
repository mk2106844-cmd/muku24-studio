/**
 * AgriOcrReader - Local Offline Browser OCR & Portrait Cropper
 * using bundled vendor/tesseract/ (tesseract.js v5 + eng.traineddata.gz).
 *
 * Automatically handles rasterized / scanned AgriStack Farmer Registration PDFs
 * where pages are stored as full-page images without a PDF text layer.
 *
 * Exposes window.AgriOcrReader = {
 *   extractFromPageImages(pageImages, onProgress),
 *   parseOcrPageData(pagesOcrData),
 *   stripGridLinesOnPixels(rgba, w, h)
 * }
 */
(function (root) {
  'use strict';

  function resolveAssetUrl(relPath) {
    if (typeof window !== 'undefined' && window.location && window.location.href) {
      return new URL(relPath, window.location.href).href;
    }
    return relPath;
  }

  function loadImage(src) {
    return new Promise(function (resolve, reject) {
      if (typeof Image === 'undefined') {
        reject(new Error('Image API unavailable'));
        return;
      }
      var img = new Image();
      img.onload = function () { resolve(img); };
      img.onerror = function () { reject(new Error('Failed to load page image')); };
      img.src = src;
    });
  }

  function cleanText(s) {
    return String(s || '').replace(/\s+/g, ' ').trim();
  }

  function normalizeAddress(raw) {
    var s = cleanText(raw);
    s = s.replace(/^(?:[-,\s|])+/, '').replace(/(?:[-,\s|])+$/, '');
    s = s.replace(/\s*,\s*(?:-\s*,\s*)+/g, ', ').replace(/\s*,\s*,+/g, ', ').replace(/,\s*$/, '');
    return cleanText(s);
  }

  function dmyToIso(raw) {
    var m = /(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/.exec(String(raw || ''));
    if (!m) return '';
    return m[3] + '-' + m[2].padStart(2, '0') + '-' + m[1].padStart(2, '0');
  }

  function groupContiguousPositions(arr, minGap) {
    var gap = minGap || 6;
    var groups = [];
    for (var i = 0; i < arr.length; i++) {
      var v = arr[i];
      if (!groups.length || v - groups[groups.length - 1].end > gap) {
        groups.push({ start: v, end: v, mid: v });
      } else {
        groups[groups.length - 1].end = v;
        groups[groups.length - 1].mid = Math.round((groups[groups.length - 1].start + v) / 2);
      }
    }
    return groups;
  }

  /**
   * Detects straight dark horizontal & vertical table grid lines in RGBA pixels
   * and blanks them to white in-place so OCR reads cell text cleanly.
   */
  function stripGridLinesOnPixels(rgba, w, h) {
    var hRaw = [];
    var vRaw = [];
    var stepX = w > 1200 ? 2 : 1;
    var stepY = h > 1200 ? 2 : 1;

    for (var y = 0; y < h; y++) {
      var darkH = 0;
      var totalH = 0;
      for (var x = 0; x < w; x += stepX) {
        var idx = (y * w + x) * 4;
        if (rgba[idx] < 125 && rgba[idx + 1] < 125 && rgba[idx + 2] < 125) darkH++;
        totalH++;
      }
      if (totalH > 0 && darkH / totalH > 0.48) hRaw.push(y);
    }

    for (var x2 = 0; x2 < w; x2++) {
      var darkV = 0;
      var totalV = 0;
      for (var y2 = 0; y2 < h; y2 += stepY) {
        var idx2 = (y2 * w + x2) * 4;
        if (rgba[idx2] < 125 && rgba[idx2 + 1] < 125 && rgba[idx2 + 2] < 125) darkV++;
        totalV++;
      }
      if (totalV > 0 && darkV / totalV > 0.36) vRaw.push(x2);
    }

    // Blank +/- 1px around detected straight lines
    for (var hi = 0; hi < hRaw.length; hi++) {
      var hy = hRaw[hi];
      for (var dy = -1; dy <= 1; dy++) {
        var yy = hy + dy;
        if (yy >= 0 && yy < h) {
          for (var cx = 0; cx < w; cx++) {
            var p = (yy * w + cx) * 4;
            rgba[p] = 255; rgba[p + 1] = 255; rgba[p + 2] = 255;
          }
        }
      }
    }

    for (var vi = 0; vi < vRaw.length; vi++) {
      var vx = vRaw[vi];
      for (var dx = -1; dx <= 1; dx++) {
        var xx = vx + dx;
        if (xx >= 0 && xx < w) {
          for (var cy = 0; cy < h; cy++) {
            var p2 = (cy * w + xx) * 4;
            rgba[p2] = 255; rgba[p2 + 1] = 255; rgba[p2 + 2] = 255;
          }
        }
      }
    }

    return {
      hLines: groupContiguousPositions(hRaw, 6),
      vLines: groupContiguousPositions(vRaw, 6)
    };
  }

  function preparePageCanvases(img) {
    var origCanvas = document.createElement('canvas');
    origCanvas.width = img.naturalWidth || img.width;
    origCanvas.height = img.naturalHeight || img.height;
    var origCtx = origCanvas.getContext('2d');
    origCtx.drawImage(img, 0, 0);

    var cleanCanvas = document.createElement('canvas');
    cleanCanvas.width = origCanvas.width;
    cleanCanvas.height = origCanvas.height;
    var cleanCtx = cleanCanvas.getContext('2d');
    cleanCtx.drawImage(origCanvas, 0, 0);

    var imgData = cleanCtx.getImageData(0, 0, cleanCanvas.width, cleanCanvas.height);
    var grid = stripGridLinesOnPixels(imgData.data, cleanCanvas.width, cleanCanvas.height);
    cleanCtx.putImageData(imgData, 0, 0);

    return {
      origCanvas: origCanvas,
      cleanCanvas: cleanCanvas,
      width: origCanvas.width,
      height: origCanvas.height,
      hLines: grid.hLines,
      vLines: grid.vLines
    };
  }

  /**
   * Crops the exact Farmer Photograph rectangle from Page 1 using OCR word
   * positions ("Farmer Photograph" above, "Farmer Details" below) and trims white margins.
   */
  function cropFarmerPhotoFromPage1(origCanvas, words) {
    var w = origCanvas.width;
    var h = origCanvas.height;
    var wordList = Array.isArray(words) ? words : [];

    var photoWord = wordList.find(function (wd) {
      return /photograph/i.test(wd.text || '') && wd.bbox && wd.bbox.x0 > w * 0.55;
    });
    var farmerBeforePhoto = photoWord
      ? wordList.find(function (wd) {
          return /farmer/i.test(wd.text || '') && wd.bbox &&
            Math.abs(wd.bbox.y0 - photoWord.bbox.y0) < 35 &&
            wd.bbox.x0 > w * 0.5 && wd.bbox.x0 < photoWord.bbox.x0;
        })
      : null;

    var detailsWord = wordList.find(function (wd) {
      return /details/i.test(wd.text || '') && wd.bbox &&
        wd.bbox.y0 > (photoWord ? photoWord.bbox.y1 : h * 0.25) &&
        wd.bbox.y0 < h * 0.72;
    });

    var rx0 = farmerBeforePhoto
      ? Math.max(0, Math.floor(farmerBeforePhoto.bbox.x0 - 15))
      : (photoWord ? Math.max(0, Math.floor(photoWord.bbox.x0 - w * 0.12)) : Math.floor(w * 0.75));
    var ry0 = photoWord
      ? Math.max(0, Math.floor(photoWord.bbox.y1 + 6))
      : Math.floor(h * 0.18);
    var rx1 = w;
    var ry1 = detailsWord
      ? Math.max(ry0 + 40, Math.floor(detailsWord.bbox.y0 - 6))
      : Math.min(h, ry0 + Math.floor(h * 0.28));

    // Also stop above any wide dark section bar (e.g. "Farmer Details" header bar)
    var fullCtx = origCanvas.getContext('2d');
    var scanLimit = Math.min(h, ry1);
    for (var sy = ry0 + 40; sy < scanLimit; sy++) {
      var rowPx = fullCtx.getImageData(0, sy, w, 1).data;
      var darkSpan = 0;
      for (var sx = 0; sx < w; sx += 4) {
        var si = sx * 4;
        if (rowPx[si] < 115 && rowPx[si + 1] < 115 && rowPx[si + 2] < 115) darkSpan++;
      }
      if (darkSpan > (w / 4) * 0.55) {
        ry1 = Math.max(ry0 + 30, sy - 6);
        break;
      }
    }

    var rw = Math.max(20, rx1 - rx0);
    var rh = Math.max(20, ry1 - ry0);
    var ctx = origCanvas.getContext('2d');
    var data = ctx.getImageData(rx0, ry0, rw, rh).data;

    // Trim white/near-white margins around the portrait rectangle
    var minX = rw, minY = rh, maxX = -1, maxY = -1;
    for (var y = 0; y < rh; y++) {
      for (var x = 0; x < rw; x++) {
        var idx = (y * rw + x) * 4;
        if (data[idx] < 236 || data[idx + 1] < 236 || data[idx + 2] < 236) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX <= minX + 20 || maxY <= minY + 20) {
      return '';
    }

    // Inset 2px to avoid any 1px border artifact
    var cx = rx0 + minX + 1;
    var cy = ry0 + minY + 1;
    var cw = Math.max(20, maxX - minX - 2);
    var ch = Math.max(20, maxY - minY - 2);

    var outCanvas = document.createElement('canvas');
    outCanvas.width = cw;
    outCanvas.height = ch;
    outCanvas.getContext('2d').drawImage(origCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
    return outCanvas.toDataURL('image/jpeg', 0.92);
  }

  function joinWrappedCellWords(words) {
    if (!words || words.length === 0) return '';
    var sorted = words.slice().sort(function (a, b) {
      if (Math.abs(a.cy - b.cy) > 14) return a.cy - b.cy;
      return a.cx - b.cx;
    });

    var lines = [];
    for (var i = 0; i < sorted.length; i++) {
      var w = sorted[i];
      var last = lines[lines.length - 1];
      if (last && Math.abs(last.cy - w.cy) <= 14) {
        last.parts.push(w.text);
      } else {
        lines.push({ cy: w.cy, parts: [w.text] });
      }
    }

    var out = '';
    for (var li = 0; li < lines.length; li++) {
      var lineStr = cleanText(lines[li].parts.join(' '));
      if (!lineStr) continue;
      if (!out) {
        out = lineStr;
      } else {
        var lastCh = out[out.length - 1];
        if ((/\d/.test(lastCh) && /^\d+$/.test(lineStr)) ||
            (/[a-z]/.test(lastCh) && /^[a-z]+$/.test(lineStr) && lineStr.length <= 4)) {
          out += lineStr;
        } else {
          out += ' ' + lineStr;
        }
      }
    }
    return cleanText(out);
  }

  function parseTableFromGridAndWords(hLines, vLines, words, headerColMap) {
    var rows = [];
    var colMap = headerColMap || null;
    if (!hLines || hLines.length < 2 || !vLines || vLines.length < 5) {
      return { rows: rows, colMap: colMap };
    }

    var cleanWords = (words || []).filter(function (w) {
      var t = cleanText(w.text);
      return t && t !== '|' && t !== 'I' && t !== '!';
    }).map(function (w) {
      return {
        text: cleanText(w.text),
        cx: w.bbox ? (w.bbox.x0 + w.bbox.x1) / 2 : (w.x || 0),
        cy: w.bbox ? (w.bbox.y0 + w.bbox.y1) / 2 : (w.y || 0)
      };
    });

    for (var r = 0; r < hLines.length - 1; r++) {
      var yTop = hLines[r].mid;
      var yBot = hLines[r + 1].mid;
      if (yBot - yTop < 25) continue;

      var cells = [];
      for (var c = 0; c < vLines.length - 1; c++) {
        var xLeft = vLines[c].mid;
        var xRight = vLines[c + 1].mid;
        var cellWords = cleanWords.filter(function (w) {
          return w.cy > yTop && w.cy < yBot && w.cx > xLeft && w.cx < xRight;
        });
        cells.push(joinWrappedCellWords(cellWords));
      }

      var joinedRow = cells.join(' ').toLowerCase();
      // Detect table header row to calibrate column mapping dynamically
      if (/state/.test(joinedRow) && /district|village/.test(joinedRow)) {
        var detected = {};
        for (var hc = 0; hc < cells.length; hc++) {
          var lbl = cells[hc].toLowerCase();
          if (/state/.test(lbl)) detected.state = hc;
          else if (/sub/.test(lbl)) detected.subDist = hc;
          else if (/district/.test(lbl) && detected.district == null) detected.district = hc;
          else if (/village/.test(lbl)) detected.village = hc;
          else if (/s\/s/.test(lbl)) detected.ss = hc;
          else if (/s\s*no|survey|khasra|no\./.test(lbl)) detected.surveyNo = hc;
          else if (/area|extent|rakba/.test(lbl)) detected.area = hc;
        }
        if (detected.state != null) colMap = detected;
        continue;
      }

      // Skip rows that are empty or only form metadata
      if (!cells.some(Boolean)) continue;
      if (/farmer\s*type|occupations|mobile\s*number|address\s*in/i.test(joinedRow)) continue;

      var map = colMap || {
        state: 0,
        district: 1,
        subDist: 2,
        village: 3,
        surveyNo: 4,
        ss: 5
      };

      var stateVal = cleanText(cells[map.state != null ? map.state : 0] || '');
      var subDistVal = cleanText(cells[map.subDist != null ? map.subDist : 2] || '');
      var villageVal = cleanText(cells[map.village != null ? map.village : 3] || '');
      var surveyVal = cleanText(cells[map.surveyNo != null ? map.surveyNo : 4] || '');
      var ssVal = cleanText(cells[map.ss != null ? map.ss : 5] || '');
      var areaVal = '';

      if (map.area != null && cells[map.area]) {
        areaVal = cleanText(cells[map.area]);
      } else if (cells.length > 9) {
        // Look for decimal area value in rightmost columns after Owner Type
        for (var ac = 9; ac < cells.length; ac++) {
          if (/^\d+(?:\.\d+)?$/.test(cells[ac])) {
            areaVal = cells[ac];
            break;
          }
        }
      }

      // Normalize Survey No if Devanagari suffix turned into OCR noise or keep clean digits+letter
      if (stateVal || villageVal || surveyVal) {
        rows.push({
          state: stateVal,
          subDist: subDistVal,
          village: villageVal,
          surveyNo: surveyVal,
          ss: ssVal,
          area: areaVal
        });
      }
    }

    return { rows: rows, colMap: colMap };
  }

  /**
   * Parses combined OCR page results ({ text, words, width, height, hLines, vLines, tableWords })
   * into Agri Card form fields & land table rows.
   */
  function parseOcrPageData(pagesOcrData) {
    var fields = {};
    var lands = [];
    var allLines = [];

    for (var p = 0; p < pagesOcrData.length; p++) {
      var page = pagesOcrData[p] || {};
      var lines = String(page.text || '').split(/\r?\n/).map(cleanText).filter(Boolean);
      for (var li = 0; li < lines.length; li++) {
        allLines.push({ pageIdx: p, text: lines[li], page: page });
      }
    }

    // 1. Farmer ID (never confuse with Farmer enrollment number like 9_181_923_...)
    for (var i = 0; i < allLines.length; i++) {
      var t = allLines[i].text;
      var fidM = /Farmer\s*ID\s*:\s*([A-Za-z0-9]{6,22})/i.exec(t);
      if (fidM) {
        fields.farmerId = fidM[1];
        break;
      }
      if (/^Farmer\s*ID\s*:?$/i.test(t) && i + 1 < allLines.length) {
        var nextTokens = allLines[i + 1].text.split(/\s+/);
        for (var nt = 0; nt < nextTokens.length; nt++) {
          if (/^\d{6,20}$/.test(nextTokens[nt])) {
            fields.farmerId = nextTokens[nt];
            break;
          }
        }
        if (fields.farmerId) break;
      }
    }

    // 2. Farmer Name as per Aadhaar in English (left column only so Local Language OCR noise is ignored)
    for (var p0 = 0; p0 < pagesOcrData.length && !fields.name; p0++) {
      var pg = pagesOcrData[p0];
      var words = Array.isArray(pg.words) ? pg.words : [];
      var wW = pg.width || 1754;
      var aadhaarEngWord = words.find(function (w) {
        return /aadhaar/i.test(w.text || '') && w.bbox && w.bbox.x0 < wW * 0.55;
      });
      if (aadhaarEngWord) {
        var belowWords = words.filter(function (w) {
          return w.bbox &&
            w.bbox.y0 > aadhaarEngWord.bbox.y1 + 4 &&
            w.bbox.y0 < aadhaarEngWord.bbox.y1 + 65 &&
            w.bbox.x0 < wW * 0.48 &&
            !/^(gender|caste|date|farmer|name|\|)$/i.test(cleanText(w.text));
        }).sort(function (a, b) { return a.bbox.x0 - b.bbox.x0; });
        if (belowWords.length > 0) {
          fields.name = cleanText(belowWords.map(function (w) { return w.text; }).join(' '));
        }
      }
    }
    if (!fields.name) {
      for (var ni = 0; ni < allLines.length; ni++) {
        if (/Farmer\s*Name\s*as\s*per\s*Aadhaar\s*in\s*English/i.test(allLines[ni].text) && ni + 1 < allLines.length) {
          var candName = allLines[ni + 1].text.replace(/\s+(?:CIC|ines|Local).*$/i, '').trim();
          if (candName && !/Gender|Caste|Date/i.test(candName)) {
            fields.name = candName;
            break;
          }
        }
      }
    }

    // 3. Gender & Date of Birth
    for (var gi = 0; gi < allLines.length; gi++) {
      var gt = allLines[gi].text;
      if (!fields.gender) {
        var gm = /\bGender\s*[:\-]?\s*(Male|Female|Other|Transgender)\b/i.exec(gt);
        if (gm) fields.gender = gm[1].charAt(0).toUpperCase() + gm[1].slice(1).toLowerCase();
      }
      if (!fields.dob) {
        var dm = /\bDate\s*of\s*Birth\s*[:\-]?\s*(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{4})/i.exec(gt);
        if (dm) fields.dob = dmyToIso(dm[1]);
      }
    }

    // 4. Identifier Name In English (Father / Guardian name)
    for (var fi = 0; fi < allLines.length; fi++) {
      var ft = allLines[fi].text;
      var im = /Identifier\s*Name\s*In\s*English\s*[:\-]?\s*([A-Za-z][A-Za-z\s.]{1,40}?)(?=\s+Identifier\s*Name|\s+Local|\s*$)/i.exec(ft);
      if (im && cleanText(im[1])) {
        fields.father = cleanText(im[1]);
        break;
      }
    }

    // 5. Mobile Number
    for (var mi = 0; mi < allLines.length; mi++) {
      var mm = /\bMobile\s*Number\s*[:\-]?\s*(?:\+?91[\s\-]?)?([6-9]\d{9})\b/i.exec(allLines[mi].text);
      if (mm) {
        fields.mobile = mm[1];
        break;
      }
    }

    // 6. Address In English
    for (var ai = 0; ai < allLines.length; ai++) {
      var at = allLines[ai].text;
      var am = /Address\s*In\s*English\s*[:\-]?\s*(.+?)(?=\s*\|?\s*Address\s*In\s*Local|\s*$)/i.exec(at);
      if (am && cleanText(am[1])) {
        var cleanedAddr = normalizeAddress(am[1]);
        if (cleanedAddr) {
          fields.address = cleanedAddr;
          break;
        }
      }
    }

    // 7. Land Ownership Table Rows across pages with detected table grids
    var headerColMap = null;
    for (var tp = 0; tp < pagesOcrData.length && lands.length < 5; tp++) {
      var pObj = pagesOcrData[tp];
      var tableWords = pObj.tableWords || pObj.words || [];
      var tableRes = parseTableFromGridAndWords(pObj.hLines, pObj.vLines, tableWords, headerColMap);
      headerColMap = tableRes.colMap || headerColMap;
      for (var ri = 0; ri < tableRes.rows.length && lands.length < 5; ri++) {
        lands.push(tableRes.rows[ri]);
      }
    }

    return {
      fields: fields,
      lands: lands
    };
  }

  function extractFromPageImages(pageImages, onProgress) {
    var TesseractLib = root && root.Tesseract;
    if (!TesseractLib || typeof TesseractLib.createWorker !== 'function') {
      return Promise.reject(new Error('Tesseract OCR library not loaded'));
    }

    var workerPath = resolveAssetUrl('vendor/tesseract/worker.min.js');
    var corePath = resolveAssetUrl('vendor/tesseract/');
    var langPath = resolveAssetUrl('vendor/tesseract');

    var pages = Array.isArray(pageImages) ? pageImages : [];
    if (pages.length === 0) {
      return Promise.resolve({ fields: {}, lands: [] });
    }

    var activeWorker = null;

    return TesseractLib.createWorker('eng', 1, {
      workerPath: workerPath,
      corePath: corePath,
      langPath: langPath,
      workerBlobURL: false,
      gzip: true
    }).then(function (worker) {
      activeWorker = worker;
      var ocrPages = [];
      var page1Canvas = null;
      var page1Words = [];

      var chain = Promise.resolve();
      pages.forEach(function (entry, idx) {
        chain = chain.then(function () {
          if (typeof onProgress === 'function') {
            onProgress('PDF Page ' + (idx + 1) + '/' + pages.length + ' OCR se padh raha hai...');
          }
          return loadImage(entry.dataUrl).then(function (img) {
            var prep = preparePageCanvases(img);
            if (idx === 0) page1Canvas = prep.origCanvas;

            return worker.setParameters({ tessedit_pageseg_mode: '4' }).then(function () {
              return worker.recognize(prep.origCanvas);
            }).then(function (psm4Res) {
              var p4Data = (psm4Res && psm4Res.data) || {};
              if (idx === 0) page1Words = p4Data.words || [];

              var hasTableGrid = prep.vLines.length >= 5 && prep.hLines.length >= 2;
              if (!hasTableGrid) {
                ocrPages.push({
                  text: p4Data.text || '',
                  words: p4Data.words || [],
                  width: prep.width,
                  height: prep.height,
                  hLines: prep.hLines,
                  vLines: prep.vLines,
                  tableWords: p4Data.words || []
                });
                return;
              }

              // Also run PSM 11 sparse word-box pass for crisp cell-by-cell table extraction
              return worker.setParameters({ tessedit_pageseg_mode: '11' }).then(function () {
                return worker.recognize(prep.cleanCanvas);
              }).then(function (psm11Res) {
                var p11Data = (psm11Res && psm11Res.data) || {};
                ocrPages.push({
                  text: p4Data.text || '',
                  words: p4Data.words || [],
                  width: prep.width,
                  height: prep.height,
                  hLines: prep.hLines,
                  vLines: prep.vLines,
                  tableWords: p11Data.words || p4Data.words || []
                });
              });
            });
          });
        });
      });

      return chain.then(function () {
        var parsed = parseOcrPageData(ocrPages);
        if (page1Canvas) {
          var croppedPhoto = cropFarmerPhotoFromPage1(page1Canvas, page1Words);
          if (croppedPhoto) {
            parsed.fields.photoDataUrl = croppedPhoto;
          }
        }
        return parsed;
      });
    }).finally(function () {
      if (activeWorker && typeof activeWorker.terminate === 'function') {
        activeWorker.terminate().catch(function () {});
      }
    });
  }

  var AgriOcrReader = {
    extractFromPageImages: extractFromPageImages,
    parseOcrPageData: parseOcrPageData,
    stripGridLinesOnPixels: stripGridLinesOnPixels
  };

  if (root) {
    root.AgriOcrReader = AgriOcrReader;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AgriOcrReader;
  }
})(typeof window !== 'undefined' ? window : globalThis);
