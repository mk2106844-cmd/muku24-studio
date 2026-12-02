/**
 * AgriCardExporter - Native Template (1788x1122 px) HTML5 Canvas Renderer
 * & PNG Exporter for Agri Card (मेरा किसान कार्ड).
 *
 * Composites live form data (photo, details, QR code, Farmer ID, address,
 * and land table rows) directly onto the exact reference card templates:
 *   - images/card-front-template.png
 *   - images/card-back-template.png
 *
 * Exposes window.AgriCardExporter = {
 *   CARD_WIDTH: 1788,
 *   CARD_HEIGHT: 1122,
 *   renderFrontCanvas(data, qrCanvas, preloadedPhoto, preloadedTemplate),
 *   renderBackCanvas(data, preloadedTemplate),
 *   downloadFront(data, qrCanvas),
 *   downloadBack(data),
 *   downloadCombined(data, qrCanvas)
 * }
 */
(function (root) {
  'use strict';

  var CARD_WIDTH = 1788;
  var CARD_HEIGHT = 1122;
  var FRONT_TEMPLATE_URL = 'images/card-front-template.png';
  var BACK_TEMPLATE_URL = 'images/card-back-template.png';

  var FONT_SANS = '"Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans Devanagari", "Kohinoor Devanagari", Mangal, sans-serif';

  var imageCache = Object.create(null);

  function loadImage(src) {
    return new Promise(function (resolve) {
      if (!src || typeof src !== 'string') {
        resolve(null);
        return;
      }
      if (imageCache[src] && imageCache[src].complete && imageCache[src].naturalWidth > 0) {
        resolve(imageCache[src]);
        return;
      }
      if (typeof Image === 'undefined') {
        resolve(null);
        return;
      }
      var img = new Image();
      if (/^https?:/i.test(src)) {
        img.crossOrigin = 'anonymous';
      }
      img.onload = function () {
        imageCache[src] = img;
        resolve(img);
      };
      img.onerror = function () {
        resolve(null);
      };
      img.src = src;
    });
  }

  function findCachedImage(src, domId) {
    if (!src) return null;
    var cached = imageCache[src];
    if (cached && cached.complete && cached.naturalWidth > 0) {
      return cached;
    }
    if (typeof document !== 'undefined' && domId) {
      var domEl = document.getElementById(domId);
      if (
        domEl &&
        domEl.complete &&
        domEl.naturalWidth > 0 &&
        (domEl.getAttribute('src') === src || domEl.src === src)
      ) {
        imageCache[src] = domEl;
        return domEl;
      }
    }
    return null;
  }

  function findTemplateInDom(src) {
    if (typeof document === 'undefined') return null;
    var imgs = document.querySelectorAll('img.card-template-bg');
    for (var i = 0; i < imgs.length; i++) {
      var el = imgs[i];
      if (el.complete && el.naturalWidth > 0 && (el.getAttribute('src') === src || el.src.indexOf(src) !== -1)) {
        imageCache[src] = el;
        return el;
      }
    }
    return null;
  }

  function createCanvas(width, height) {
    if (typeof document === 'undefined') {
      throw new Error('Canvas rendering requires a browser document environment');
    }
    var canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function fitTextWithEllipsis(ctx, text, maxWidth) {
    var str = text == null ? '' : String(text);
    if (!str || ctx.measureText(str).width <= maxWidth) return str;
    var lo = 0;
    var hi = str.length;
    while (lo < hi) {
      var mid = Math.ceil((lo + hi) / 2);
      if (ctx.measureText(str.slice(0, mid) + '...').width <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return lo > 0 ? str.slice(0, lo) + '...' : '';
  }

  function wrapLines(ctx, text, maxWidth, maxLines) {
    var raw = text == null ? '' : String(text).trim();
    if (!raw) return [''];
    var words = raw.split(/\s+/);
    var lines = [];
    var current = '';

    for (var i = 0; i < words.length; i++) {
      var candidate = current ? current + ' ' + words[i] : words[i];
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          if (lines.length >= maxLines) {
            lines[maxLines - 1] = fitTextWithEllipsis(ctx, lines[maxLines - 1] + ' ' + words.slice(i).join(' '), maxWidth);
            return lines;
          }
          current = words[i];
        } else {
          lines.push(fitTextWithEllipsis(ctx, words[i], maxWidth));
          if (lines.length >= maxLines) return lines;
          current = '';
        }
      }
    }
    if (current) {
      lines.push(fitTextWithEllipsis(ctx, current, maxWidth));
    }
    return lines.slice(0, maxLines);
  }

  function drawFallbackCardBorder(ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
    ctx.save();
    roundedRectPath(ctx, 8, 8, CARD_WIDTH - 16, CARD_HEIGHT - 16, 40);
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#167a29';
    ctx.stroke();
    ctx.restore();
  }

  function drawPhotoInSlot(ctx, photoImg) {
    // Exact interior photo slot on 1788x1122 card-front-template.png
    var x = 102;
    var y = 334;
    var w = 333;
    var h = 409;

    ctx.save();
    roundedRectPath(ctx, x, y, w, h, 8);
    ctx.clip();
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(x, y, w, h);

    if (photoImg && (photoImg.naturalWidth || photoImg.width)) {
      var iw = photoImg.naturalWidth || photoImg.width;
      var ih = photoImg.naturalHeight || photoImg.height;
      var scale = Math.max(w / iw, h / ih);
      var dw = iw * scale;
      var dh = ih * scale;
      ctx.drawImage(photoImg, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    } else {
      // Clean silhouette placeholder
      ctx.fillStyle = '#94a3b8';
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h * 0.36, w * 0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.arc(x + w / 2, y + h * 0.94, w * 0.36, Math.PI, 0);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawQrInSlot(ctx, qrCanvas, data) {
    // Exact interior QR slot on 1788x1122 card-front-template.png: (1424, 474, 293, 293)
    var x = 1424;
    var y = 474;
    var size = 293;
    var pad = 10;
    var inner = size - pad * 2;

    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y, size, size);

    var source = qrCanvas;
    if ((!source || !source.width) && root && root.AgriQR && typeof root.AgriQR.drawToCanvas === 'function') {
      var temp = createCanvas(240, 240);
      var d = data || {};
      var payload = [
        'FARMER ID: ' + (d.farmerId || ''),
        'Name: ' + (d.name || ''),
        'Father: ' + (d.father || ''),
        'DOB: ' + (d.dobFormatted || ''),
        'Gender: ' + (d.gender || ''),
        'Mobile: ' + (d.mobile || ''),
        'Aadhaar: ' + (d.aadhaar || ''),
        'Address: ' + (d.address || '')
      ].join('\n');
      root.AgriQR.drawToCanvas(temp, payload, { margin: 2 });
      source = temp;
    }

    if (source && source.width > 0 && source.height > 0) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(source, x + pad, y + pad, inner, inner);
    }
    ctx.restore();
  }

  /**
   * Renders the Front Farmer ID Card onto a 1788x1122 HTMLCanvasElement.
   */
  function renderFrontCanvas(data, qrCanvas, preloadedPhoto, preloadedTemplate) {
    var d = data || {};
    var canvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
    var ctx = canvas.getContext('2d');

    var tpl = preloadedTemplate || findTemplateInDom(FRONT_TEMPLATE_URL) || findCachedImage(FRONT_TEMPLATE_URL);
    if (tpl) {
      ctx.drawImage(tpl, 0, 0, CARD_WIDTH, CARD_HEIGHT);
    } else {
      drawFallbackCardBorder(ctx);
    }

    // 1. Photo
    var photoImg = preloadedPhoto || findCachedImage(d.photoDataUrl, 'card-photo-img');
    drawPhotoInSlot(ctx, photoImg);

    // 2. Farmer Name
    ctx.save();
    ctx.fillStyle = '#0c7c22';
    ctx.font = '800 70px ' + FONT_SANS;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(fitTextWithEllipsis(ctx, d.name || '', 720), 512, 336);

    // 3. 5 Detail Row Values aligned to template label centers
    var rows = [
      { y: 394, value: d.father || '' },
      { y: 481, value: d.dobFormatted || '' },
      { y: 569, value: d.gender || '' },
      { y: 646, value: d.mobile || '' },
      { y: 733, value: d.aadhaar || '' }
    ];
    ctx.fillStyle = '#111827';
    ctx.font = '500 49px ' + FONT_SANS;
    ctx.textBaseline = 'middle';
    for (var i = 0; i < rows.length; i++) {
      ctx.fillText(fitTextWithEllipsis(ctx, rows[i].value, 520), 874, rows[i].y);
    }

    // 4. Farmer ID inside pill
    ctx.fillStyle = '#e6731a';
    ctx.font = '800 62px ' + FONT_SANS;
    ctx.textBaseline = 'middle';
    var idText = 'FARMER ID -' + (d.farmerId || '');
    ctx.fillText(fitTextWithEllipsis(ctx, idText, 845), 678, 868);
    ctx.restore();

    // 5. QR Code
    drawQrInSlot(ctx, qrCanvas, d);

    return canvas;
  }

  /**
   * Renders the Back Farmer ID Card onto a 1788x1122 HTMLCanvasElement.
   */
  function renderBackCanvas(data, preloadedTemplate) {
    var d = data || {};
    var canvas = createCanvas(CARD_WIDTH, CARD_HEIGHT);
    var ctx = canvas.getContext('2d');

    var tpl = preloadedTemplate || findTemplateInDom(BACK_TEMPLATE_URL) || findCachedImage(BACK_TEMPLATE_URL);
    if (tpl) {
      ctx.drawImage(tpl, 0, 0, CARD_WIDTH, CARD_HEIGHT);
    } else {
      drawFallbackCardBorder(ctx);
    }

    // 1. Address value below "ADDRESS :" label in template
    ctx.save();
    ctx.fillStyle = '#111827';
    ctx.font = '700 41px ' + FONT_SANS;
    ctx.textBaseline = 'alphabetic';
    var addrLines = wrapLines(ctx, d.address || '', 950, 2);
    for (var a = 0; a < addrLines.length; a++) {
      ctx.fillText(addrLines[a], 446, 124 + a * 44);
    }
    ctx.restore();

    // 2. Land Table Data Rows directly beneath template green header (x=41..1747, y=230)
    var tableX = 41;
    var startY = 230;
    var cols = [
      { key: 'state',    w: 259 },
      { key: 'subDist',  w: 363 },
      { key: 'village',  w: 408 },
      { key: 'surveyNo', w: 277 },
      { key: 'ss',       w: 120 },
      { key: 'area',     w: 279 }
    ];
    var tableW = 1706;
    var lands = Array.isArray(d.lands) && d.lands.length > 0
      ? d.lands
      : [{ state: '-', subDist: '-', village: '-', surveyNo: '-', ss: '-', area: '-' }];
    var maxRows = Math.min(lands.length, 6);
    var rowH = 62;

    ctx.save();
    for (var r = 0; r < maxRows; r++) {
      var ry = startY + r * rowH;
      var item = lands[r] || {};
      ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.fillRect(tableX, ry, tableW, rowH);

      ctx.fillStyle = '#111827';
      ctx.font = '600 35px ' + FONT_SANS;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      var cellX = tableX;
      for (var c = 0; c < cols.length; c++) {
        var val = item[cols[c].key];
        var txt = val == null || val === '' ? '-' : String(val);
        ctx.fillText(fitTextWithEllipsis(ctx, txt, cols[c].w - 18), cellX + cols[c].w / 2, ry + rowH / 2 + 1);
        cellX += cols[c].w;
      }
    }

    // Crisp table grid borders matching header
    var totalH = maxRows * rowH;
    ctx.strokeStyle = '#111827';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(tableX, startY, tableW, totalH);

    for (var hr = 1; hr < maxRows; hr++) {
      var lineY = startY + hr * rowH;
      ctx.beginPath();
      ctx.moveTo(tableX, lineY);
      ctx.lineTo(tableX + tableW, lineY);
      ctx.stroke();
    }

    var vx = tableX;
    for (var vc = 0; vc < cols.length - 1; vc++) {
      vx += cols[vc].w;
      ctx.beginPath();
      ctx.moveTo(vx, startY);
      ctx.lineTo(vx, startY + totalH);
      ctx.stroke();
    }
    ctx.restore();

    return canvas;
  }

  function triggerCanvasPngDownload(canvas, filename) {
    return new Promise(function (resolve, reject) {
      try {
        function clickLink(href, shouldRevoke) {
          var a = document.createElement('a');
          a.href = href;
          a.download = filename;
          a.style.display = 'none';
          document.body.appendChild(a);
          a.click();
          setTimeout(function () {
            if (a.parentNode) a.parentNode.removeChild(a);
            if (shouldRevoke && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
              URL.revokeObjectURL(href);
            }
          }, 1000);
          resolve({ filename: filename, width: canvas.width, height: canvas.height });
        }

        if (typeof canvas.toBlob === 'function' && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          canvas.toBlob(function (blob) {
            if (blob) {
              clickLink(URL.createObjectURL(blob), true);
            } else {
              clickLink(canvas.toDataURL('image/png'), false);
            }
          }, 'image/png');
        } else {
          clickLink(canvas.toDataURL('image/png'), false);
        }
      } catch (err) {
        reject(err);
      }
    });
  }

  function sanitizeFilenamePart(val) {
    var s = val == null ? '' : String(val).trim();
    var cleaned = s.replace(/[^a-zA-Z0-9_-]+/g, '');
    return cleaned || 'card';
  }

  function downloadFront(data, qrCanvas) {
    var d = data || {};
    return Promise.all([
      loadImage(d.photoDataUrl),
      loadImage(FRONT_TEMPLATE_URL)
    ]).then(function (imgs) {
      var canvas = renderFrontCanvas(d, qrCanvas, imgs[0], imgs[1]);
      var name = 'agri-farmer-card-' + sanitizeFilenamePart(d.farmerId) + '-front.png';
      return triggerCanvasPngDownload(canvas, name);
    });
  }

  function downloadBack(data) {
    var d = data || {};
    return loadImage(BACK_TEMPLATE_URL).then(function (backTpl) {
      var canvas = renderBackCanvas(d, backTpl);
      var name = 'agri-farmer-card-' + sanitizeFilenamePart(d.farmerId) + '-back.png';
      return triggerCanvasPngDownload(canvas, name);
    });
  }

  function downloadCombined(data, qrCanvas) {
    var d = data || {};
    return Promise.all([
      loadImage(d.photoDataUrl),
      loadImage(FRONT_TEMPLATE_URL),
      loadImage(BACK_TEMPLATE_URL)
    ]).then(function (imgs) {
      var frontCanvas = renderFrontCanvas(d, qrCanvas, imgs[0], imgs[1]);
      var backCanvas = renderBackCanvas(d, imgs[2]);

      var pad = 60;
      var gap = 50;
      var sheetW = CARD_WIDTH + pad * 2;
      var sheetH = CARD_HEIGHT * 2 + pad * 2 + gap;
      var sheet = createCanvas(sheetW, sheetH);
      var ctx = sheet.getContext('2d');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sheetW, sheetH);

      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
      ctx.shadowBlur = 20;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 8;
      ctx.drawImage(frontCanvas, pad, pad);
      ctx.drawImage(backCanvas, pad, pad + CARD_HEIGHT + gap);
      ctx.restore();

      var name = 'agri-farmer-card-' + sanitizeFilenamePart(d.farmerId) + '-combined.png';
      return triggerCanvasPngDownload(sheet, name);
    });
  }

  var AgriCardExporter = {
    CARD_WIDTH: CARD_WIDTH,
    CARD_HEIGHT: CARD_HEIGHT,
    renderFrontCanvas: renderFrontCanvas,
    renderBackCanvas: renderBackCanvas,
    downloadFront: downloadFront,
    downloadBack: downloadBack,
    downloadCombined: downloadCombined
  };

  if (root) {
    root.AgriCardExporter = AgriCardExporter;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = AgriCardExporter;
  }
})(typeof window !== 'undefined' ? window : globalThis);
