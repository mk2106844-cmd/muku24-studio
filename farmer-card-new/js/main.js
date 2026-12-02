/**
 * Agri Card — मेरा किसान कार्ड (Farmer ID Card Generator)
 * Connects #farmer-form to the live Front/Back ID Card preview,
 * window.AgriQR, and window.AgriCardExporter.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'agri_card_farmer_state_v1';
  var MAX_LAND_ROWS = 5;
  var SMALL_SCREEN_MAX_WIDTH = 980;
  var TOAST_DURATION_MS = 3400;

  var SAMPLE_STATE = {
    name: 'Lalchan Sk',
    father: 'Samsul Hoque',
    dob: '1991-09-29',
    gender: 'Male',
    mobile: '8011550828',
    aadhaar: '684840555160',
    farmerId: '28834190439',
    address: 'Saldhowa, Lakhipur, Goalpara - 783132',
    photoDataUrl: 'images/sample-farmer.jpg',
    lands: [
      {
        state: 'ASSAM',
        subDist: 'LAKHIPUR',
        village: 'SALDHOWA',
        surveyNo: '363',
        ss: '*',
        area: '0.016725'
      }
    ]
  };

  function createEmptyLandRow() {
    return {
      state: '',
      subDist: '',
      village: '',
      surveyNo: '',
      ss: '',
      area: ''
    };
  }

  function createEmptyState() {
    return {
      name: '',
      father: '',
      dob: '',
      gender: '',
      mobile: '',
      aadhaar: '',
      farmerId: '',
      address: '',
      photoDataUrl: '',
      lands: [createEmptyLandRow()]
    };
  }

  function cloneState(src) {
    var base = src || {};
    var lands = Array.isArray(base.lands) && base.lands.length > 0
      ? base.lands.slice(0, MAX_LAND_ROWS).map(function (row) {
          var r = row || {};
          return {
            state: r.state != null ? String(r.state) : '',
            subDist: r.subDist != null ? String(r.subDist) : '',
            village: r.village != null ? String(r.village) : '',
            surveyNo: r.surveyNo != null ? String(r.surveyNo) : '',
            ss: r.ss != null ? String(r.ss) : '',
            area: r.area != null ? String(r.area) : ''
          };
        })
      : [createEmptyLandRow()];

    return {
      name: base.name != null ? String(base.name) : '',
      father: base.father != null ? String(base.father) : '',
      dob: base.dob != null ? String(base.dob) : '',
      gender: base.gender != null ? String(base.gender) : '',
      mobile: base.mobile != null ? String(base.mobile) : '',
      aadhaar: base.aadhaar != null ? String(base.aadhaar) : '',
      farmerId: base.farmerId != null ? String(base.farmerId) : '',
      address: base.address != null ? String(base.address) : '',
      photoDataUrl: base.photoDataUrl != null ? String(base.photoDataUrl) : '',
      lands: lands
    };
  }

  function formatDob(isoDate) {
    var raw = String(isoDate || '').trim();
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
    if (!match) return '';
    return match[3] + '/' + match[2] + '/' + match[1];
  }

  function sanitizeDigits(value, maxLen) {
    var digits = String(value || '').replace(/\D+/g, '');
    return typeof maxLen === 'number' ? digits.slice(0, maxLen) : digits;
  }

  function sanitizeAadhaarInput(value) {
    // Allow digits and spaces while typing, capped at 12 digits total
    var cleaned = String(value || '').replace(/[^\d\s]/g, '');
    var digitsCount = 0;
    var result = '';
    for (var i = 0; i < cleaned.length; i++) {
      var ch = cleaned[i];
      if (/\d/.test(ch)) {
        if (digitsCount >= 12) break;
        digitsCount++;
        result += ch;
      } else if (ch === ' ' && result.length > 0 && result[result.length - 1] !== ' ' && digitsCount < 12) {
        result += ' ';
      }
    }
    return result;
  }

  function normalizeAadhaar(value) {
    return sanitizeDigits(value, 12);
  }

  function generateFarmerId() {
    var prefixes = ['28', '29', '27', '26'];
    var prefix = prefixes[Math.floor(Math.random() * prefixes.length)];
    var suffix = '';
    for (var i = 0; i < 9; i++) {
      suffix += String(Math.floor(Math.random() * 10));
    }
    return prefix + suffix;
  }

  function safeLoadFromStorage() {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return null;
      var raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return null;
      return cloneState(parsed);
    } catch (err) {
      return null;
    }
  }

  function safeSaveToStorage(state) {
    try {
      if (typeof window === 'undefined' || !window.localStorage) return false;
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      // Retry without photoDataUrl if storage quota is exceeded
      try {
        var slim = cloneState(state);
        slim.photoDataUrl = '';
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(slim));
      } catch (innerErr) {
        // Ignore storage failures cleanly
      }
      return false;
    }
  }

  function safeClearStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(STORAGE_KEY);
      }
    } catch (err) {
      // Ignore storage failures cleanly
    }
  }

  function initApp() {
    var form = document.getElementById('farmer-form');
    if (!form) return;

    var dom = {
      form: form,
      inputPhoto: document.getElementById('input-photo'),
      photoUploadPreview: document.getElementById('photo-upload-preview'),
      btnClearPhoto: document.getElementById('btn-clear-photo'),
      inputName: document.getElementById('input-name'),
      inputFather: document.getElementById('input-father'),
      inputDob: document.getElementById('input-dob'),
      inputGender: document.getElementById('input-gender'),
      inputMobile: document.getElementById('input-mobile'),
      inputAadhaar: document.getElementById('input-aadhaar'),
      inputFarmerId: document.getElementById('input-farmer-id'),
      btnGenerateId: document.getElementById('btn-generate-id'),
      inputAddress: document.getElementById('input-address'),
      landRowsContainer: document.getElementById('land-rows-container'),
      btnAddLand: document.getElementById('btn-add-land'),
      btnLoadSample: document.getElementById('btn-load-sample'),
      btnResetForm: document.getElementById('btn-reset-form'),

      pdfDropzone: document.getElementById('pdf-dropzone'),
      inputPdfUpload: document.getElementById('input-pdf-upload'),
      pdfUploadStatus: document.getElementById('pdf-upload-status'),

      cardsStage: document.getElementById('cards-stage'),
      cardPhotoImg: document.getElementById('card-photo-img'),
      cardPhotoPlaceholder: document.getElementById('card-photo-placeholder'),
      cardName: document.getElementById('card-name'),
      cardFather: document.getElementById('card-father'),
      cardDob: document.getElementById('card-dob'),
      cardGender: document.getElementById('card-gender'),
      cardMobile: document.getElementById('card-mobile'),
      cardAadhaar: document.getElementById('card-aadhaar'),
      cardFarmerId: document.getElementById('card-farmer-id'),
      cardAddress: document.getElementById('card-address'),
      cardLandTbody: document.getElementById('card-land-tbody'),
      cardQrCanvas: document.getElementById('card-qr-canvas'),

      viewTabs: document.querySelectorAll('.view-tab'),
      btnDownloadFront: document.getElementById('btn-download-front'),
      btnDownloadBack: document.getElementById('btn-download-back'),
      btnDownloadBoth: document.getElementById('btn-download-both'),
      btnPrintCards: document.getElementById('btn-print-cards'),

      toast: document.getElementById('app-toast'),
      toastMsg: document.getElementById('app-toast-msg')
    };

    var toastTimer = null;
    var state = safeLoadFromStorage() || cloneState(SAMPLE_STATE);

    function showToast(message, isError) {
      if (!dom.toast || !dom.toastMsg) return;
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      dom.toastMsg.textContent = message;
      dom.toast.classList.toggle('is-error', Boolean(isError));
      dom.toast.hidden = false;
      toastTimer = setTimeout(function () {
        dom.toast.hidden = true;
      }, TOAST_DURATION_MS);
    }

    function setGroupError(targetEl, message) {
      if (!targetEl) return;
      var group = targetEl.closest ? targetEl.closest('.form-group') : null;
      if (!group) return;
      var errEl = group.querySelector('.field-error');
      var hasError = Boolean(message);
      group.classList.toggle('is-invalid', hasError);
      if (targetEl !== dom.landRowsContainer && targetEl.tagName) {
        if (hasError) {
          targetEl.setAttribute('aria-invalid', 'true');
        } else {
          targetEl.removeAttribute('aria-invalid');
        }
      }
      if (errEl) {
        errEl.textContent = message || '';
      }
    }

    function clearAllErrors() {
      var groups = dom.form.querySelectorAll('.form-group');
      for (var i = 0; i < groups.length; i++) {
        groups[i].classList.remove('is-invalid');
        var errEl = groups[i].querySelector('.field-error');
        if (errEl) errEl.textContent = '';
      }
      var invalidEls = dom.form.querySelectorAll('[aria-invalid="true"], .is-invalid');
      for (var j = 0; j < invalidEls.length; j++) {
        invalidEls[j].removeAttribute('aria-invalid');
        invalidEls[j].classList.remove('is-invalid');
      }
    }

    function buildExportData() {
      var normalizedAadhaar = normalizeAadhaar(state.aadhaar);
      return {
        name: state.name.trim(),
        father: state.father.trim(),
        dobFormatted: formatDob(state.dob),
        gender: state.gender.trim(),
        mobile: sanitizeDigits(state.mobile, 10),
        aadhaar: normalizedAadhaar,
        farmerId: state.farmerId.trim(),
        address: state.address.trim(),
        photoDataUrl: state.photoDataUrl || '',
        lands: state.lands.map(function (row) {
          return {
            state: String(row.state || '').trim(),
            subDist: String(row.subDist || '').trim(),
            village: String(row.village || '').trim(),
            surveyNo: String(row.surveyNo || '').trim(),
            ss: String(row.ss || '').trim(),
            area: String(row.area || '').trim()
          };
        })
      };
    }

    function buildQrPayload(data) {
      var landParts = [];
      for (var i = 0; i < data.lands.length; i++) {
        var r = data.lands[i];
        var segs = [r.state, r.subDist, r.village, r.surveyNo, r.area].filter(Boolean);
        if (segs.length > 0) {
          landParts.push(segs.join('/'));
        }
      }
      var lines = [
        'FARMER ID: ' + (data.farmerId || '-'),
        'Name: ' + (data.name || '-'),
        'Father: ' + (data.father || '-'),
        'DOB: ' + (data.dobFormatted || '-'),
        'Gender: ' + (data.gender || '-'),
        'Mobile: ' + (data.mobile || '-'),
        'Aadhaar: ' + (data.aadhaar || '-'),
        'Address: ' + (data.address || '-')
      ];
      if (landParts.length > 0) {
        lines.push('Land: ' + landParts.join('; '));
      }
      return lines.join('\n');
    }

    function updatePhotoDisplay() {
      var hasPhoto = Boolean(state.photoDataUrl);
      if (dom.photoUploadPreview) {
        if (hasPhoto) {
          dom.photoUploadPreview.src = state.photoDataUrl;
          dom.photoUploadPreview.hidden = false;
        } else {
          dom.photoUploadPreview.hidden = true;
          dom.photoUploadPreview.removeAttribute('src');
        }
      }
      if (dom.cardPhotoImg) {
        if (hasPhoto) {
          dom.cardPhotoImg.src = state.photoDataUrl;
          dom.cardPhotoImg.hidden = false;
        } else {
          dom.cardPhotoImg.hidden = true;
          dom.cardPhotoImg.removeAttribute('src');
        }
      }
      if (dom.cardPhotoPlaceholder) {
        dom.cardPhotoPlaceholder.hidden = hasPhoto;
      }
    }

    function renderLandTable(lands) {
      if (!dom.cardLandTbody) return;
      dom.cardLandTbody.textContent = '';

      var rowsToRender = lands && lands.length > 0 ? lands : [createEmptyLandRow()];
      for (var i = 0; i < rowsToRender.length; i++) {
        var row = rowsToRender[i] || {};
        var tr = document.createElement('tr');
        var values = [
          row.state || '-',
          row.subDist || '-',
          row.village || '-',
          row.surveyNo || '-',
          row.ss || '-',
          row.area || '-'
        ];
        for (var c = 0; c < values.length; c++) {
          var td = document.createElement('td');
          td.textContent = values[c];
          tr.appendChild(td);
        }
        dom.cardLandTbody.appendChild(tr);
      }
    }

    function updateQrCode(data) {
      if (!dom.cardQrCanvas) return;
      if (typeof window !== 'undefined' && window.AgriQR && typeof window.AgriQR.drawToCanvas === 'function') {
        try {
          var payload = buildQrPayload(data);
          window.AgriQR.drawToCanvas(dom.cardQrCanvas, payload, { margin: 2 });
        } catch (err) {
          // Avoid breaking form interactions if QR payload fails
        }
      }
    }

    function renderCardPreview() {
      var data = buildExportData();
      updatePhotoDisplay();

      if (dom.cardName) dom.cardName.textContent = data.name || 'Farmer Name';
      if (dom.cardFather) dom.cardFather.textContent = data.father || '-';
      if (dom.cardDob) dom.cardDob.textContent = data.dobFormatted || '-';
      if (dom.cardGender) dom.cardGender.textContent = data.gender || '-';
      if (dom.cardMobile) dom.cardMobile.textContent = data.mobile || '-';
      if (dom.cardAadhaar) dom.cardAadhaar.textContent = data.aadhaar || '-';
      if (dom.cardFarmerId) dom.cardFarmerId.textContent = data.farmerId || '-';
      if (dom.cardAddress) dom.cardAddress.textContent = data.address || '-';

      renderLandTable(data.lands);
      updateQrCode(data);
    }

    function createLandRowElement(rowData) {
      var data = rowData || createEmptyLandRow();
      var wrapper = document.createElement('div');
      wrapper.className = 'land-row-item';

      var fields = [
        { cls: 'land-state', placeholder: 'State', label: 'State', value: data.state },
        { cls: 'land-subdist', placeholder: 'Sub Dist', label: 'Sub District', value: data.subDist },
        { cls: 'land-village', placeholder: 'Village', label: 'Village', value: data.village },
        { cls: 'land-survey', placeholder: 'Survey No', label: 'Survey No', value: data.surveyNo },
        { cls: 'land-ss', placeholder: 'S/S', label: 'S/S', value: data.ss },
        { cls: 'land-area', placeholder: 'Area', label: 'Area', value: data.area }
      ];

      for (var i = 0; i < fields.length; i++) {
        var input = document.createElement('input');
        input.type = 'text';
        input.className = fields[i].cls;
        input.placeholder = fields[i].placeholder;
        input.setAttribute('aria-label', fields[i].label);
        input.value = fields[i].value != null ? String(fields[i].value) : '';
        wrapper.appendChild(input);
      }

      var removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'btn-remove-land';
      removeBtn.title = 'Remove row';
      removeBtn.setAttribute('aria-label', 'Remove land row');
      removeBtn.textContent = '\u00d7';
      wrapper.appendChild(removeBtn);

      return wrapper;
    }

    function syncLandControlsState() {
      if (!dom.landRowsContainer) return;
      var items = dom.landRowsContainer.querySelectorAll('.land-row-item');
      var onlyOne = items.length <= 1;
      for (var i = 0; i < items.length; i++) {
        var btn = items[i].querySelector('.btn-remove-land');
        if (btn) btn.disabled = onlyOne;
      }
      if (dom.btnAddLand) {
        dom.btnAddLand.disabled = items.length >= MAX_LAND_ROWS;
      }
    }

    function renderLandFormRows() {
      if (!dom.landRowsContainer) return;
      dom.landRowsContainer.textContent = '';
      var rows = state.lands && state.lands.length > 0 ? state.lands : [createEmptyLandRow()];
      for (var i = 0; i < rows.length; i++) {
        dom.landRowsContainer.appendChild(createLandRowElement(rows[i]));
      }
      syncLandControlsState();
    }

    function readLandsFromDom() {
      if (!dom.landRowsContainer) return [createEmptyLandRow()];
      var items = dom.landRowsContainer.querySelectorAll('.land-row-item');
      var rows = [];
      for (var i = 0; i < items.length; i++) {
        var item = items[i];
        var getVal = function (selector) {
          var el = item.querySelector(selector);
          return el ? el.value : '';
        };
        rows.push({
          state: getVal('.land-state'),
          subDist: getVal('.land-subdist'),
          village: getVal('.land-village'),
          surveyNo: getVal('.land-survey'),
          ss: getVal('.land-ss'),
          area: getVal('.land-area')
        });
      }
      return rows.length > 0 ? rows : [createEmptyLandRow()];
    }

    function populateFormFromState() {
      if (dom.inputName) dom.inputName.value = state.name;
      if (dom.inputFather) dom.inputFather.value = state.father;
      if (dom.inputDob) dom.inputDob.value = state.dob;
      if (dom.inputGender) dom.inputGender.value = state.gender;
      if (dom.inputMobile) dom.inputMobile.value = state.mobile;
      if (dom.inputAadhaar) dom.inputAadhaar.value = state.aadhaar;
      if (dom.inputFarmerId) dom.inputFarmerId.value = state.farmerId;
      if (dom.inputAddress) dom.inputAddress.value = state.address;
      if (dom.inputPhoto) dom.inputPhoto.value = '';
      renderLandFormRows();
    }

    function validateForm() {
      clearAllErrors();
      var firstInvalid = null;
      var valid = true;

      function fail(el, msg) {
        valid = false;
        setGroupError(el, msg);
        if (!firstInvalid && el && typeof el.focus === 'function') {
          firstInvalid = el;
        }
      }

      if (!state.name.trim()) {
        fail(dom.inputName, 'Please enter farmer name.');
      }
      if (!state.father.trim()) {
        fail(dom.inputFather, "Please enter father's name.");
      }
      if (!formatDob(state.dob)) {
        fail(dom.inputDob, 'Please select a valid date of birth.');
      }
      if (!state.gender.trim()) {
        fail(dom.inputGender, 'Please select gender.');
      }

      var mobileDigits = sanitizeDigits(state.mobile, 10);
      if (!/^\d{10}$/.test(mobileDigits)) {
        fail(dom.inputMobile, 'Enter a valid 10-digit mobile number.');
      }

      var aadhaarDigits = normalizeAadhaar(state.aadhaar);
      if (aadhaarDigits && !/^\d{12}$/.test(aadhaarDigits)) {
        fail(dom.inputAadhaar, 'Enter a valid 12-digit Aadhaar number (or leave blank).');
      }

      if (!state.farmerId.trim()) {
        fail(dom.inputFarmerId, 'Please enter or generate a Farmer ID.');
      }
      if (!state.address.trim()) {
        fail(dom.inputAddress, 'Please enter the full address.');
      }

      // Validate at least 1 land row with State and Village filled
      var hasCompleteLandRow = false;
      for (var i = 0; i < state.lands.length; i++) {
        var row = state.lands[i];
        if (String(row.state || '').trim() && String(row.village || '').trim()) {
          hasCompleteLandRow = true;
          break;
        }
      }

      if (!hasCompleteLandRow) {
        valid = false;
        setGroupError(dom.landRowsContainer, 'Enter State and Village for at least one land row.');
        if (dom.landRowsContainer) {
          var firstRow = dom.landRowsContainer.querySelector('.land-row-item');
          if (firstRow) {
            var stateInput = firstRow.querySelector('.land-state');
            var villageInput = firstRow.querySelector('.land-village');
            if (stateInput && !stateInput.value.trim()) {
              stateInput.classList.add('is-invalid');
              stateInput.setAttribute('aria-invalid', 'true');
              if (!firstInvalid) firstInvalid = stateInput;
            }
            if (villageInput && !villageInput.value.trim()) {
              villageInput.classList.add('is-invalid');
              villageInput.setAttribute('aria-invalid', 'true');
              if (!firstInvalid) firstInvalid = villageInput;
            }
          }
        }
      }

      if (!valid && firstInvalid) {
        firstInvalid.focus();
      }
      return valid;
    }

    function bindInputEvents() {
      if (dom.inputPhoto) {
        dom.inputPhoto.addEventListener('change', function () {
          var file = dom.inputPhoto.files && dom.inputPhoto.files[0];
          if (!file) return;
          if (file.type && file.type.indexOf('image/') !== 0) {
            setGroupError(dom.inputPhoto, 'Please upload a valid image file (JPG, PNG, etc.).');
            dom.inputPhoto.value = '';
            return;
          }
          setGroupError(dom.inputPhoto, '');
          var reader = new FileReader();
          reader.onload = function (evt) {
            var result = evt && evt.target ? evt.target.result : '';
            if (typeof result === 'string' && result) {
              state.photoDataUrl = result;
              renderCardPreview();
            }
          };
          reader.onerror = function () {
            setGroupError(dom.inputPhoto, 'Could not read the selected image.');
            showToast('Could not read photo file.', true);
          };
          reader.readAsDataURL(file);
        });
      }

      if (dom.btnClearPhoto) {
        dom.btnClearPhoto.addEventListener('click', function () {
          state.photoDataUrl = '';
          if (dom.inputPhoto) dom.inputPhoto.value = '';
          setGroupError(dom.inputPhoto, '');
          renderCardPreview();
        });
      }

      if (dom.inputName) {
        dom.inputName.addEventListener('input', function () {
          state.name = dom.inputName.value;
          setGroupError(dom.inputName, '');
          renderCardPreview();
        });
      }

      if (dom.inputFather) {
        dom.inputFather.addEventListener('input', function () {
          state.father = dom.inputFather.value;
          setGroupError(dom.inputFather, '');
          renderCardPreview();
        });
      }

      if (dom.inputDob) {
        dom.inputDob.addEventListener('change', function () {
          state.dob = dom.inputDob.value;
          setGroupError(dom.inputDob, '');
          renderCardPreview();
        });
        dom.inputDob.addEventListener('input', function () {
          state.dob = dom.inputDob.value;
          setGroupError(dom.inputDob, '');
          renderCardPreview();
        });
      }

      if (dom.inputGender) {
        dom.inputGender.addEventListener('change', function () {
          state.gender = dom.inputGender.value;
          setGroupError(dom.inputGender, '');
          renderCardPreview();
        });
      }

      if (dom.inputMobile) {
        dom.inputMobile.addEventListener('input', function () {
          var sanitized = sanitizeDigits(dom.inputMobile.value, 10);
          if (dom.inputMobile.value !== sanitized) {
            dom.inputMobile.value = sanitized;
          }
          state.mobile = sanitized;
          setGroupError(dom.inputMobile, '');
          renderCardPreview();
        });
      }

      if (dom.inputAadhaar) {
        dom.inputAadhaar.addEventListener('input', function () {
          var sanitized = sanitizeAadhaarInput(dom.inputAadhaar.value);
          if (dom.inputAadhaar.value !== sanitized) {
            dom.inputAadhaar.value = sanitized;
          }
          state.aadhaar = sanitized;
          setGroupError(dom.inputAadhaar, '');
          renderCardPreview();
        });
      }

      if (dom.inputFarmerId) {
        dom.inputFarmerId.addEventListener('input', function () {
          state.farmerId = dom.inputFarmerId.value;
          setGroupError(dom.inputFarmerId, '');
          renderCardPreview();
        });
      }

      if (dom.btnGenerateId) {
        dom.btnGenerateId.addEventListener('click', function () {
          var newId = generateFarmerId();
          state.farmerId = newId;
          if (dom.inputFarmerId) {
            dom.inputFarmerId.value = newId;
            setGroupError(dom.inputFarmerId, '');
          }
          renderCardPreview();
        });
      }

      if (dom.inputAddress) {
        dom.inputAddress.addEventListener('input', function () {
          state.address = dom.inputAddress.value;
          setGroupError(dom.inputAddress, '');
          renderCardPreview();
        });
      }

      if (dom.landRowsContainer) {
        dom.landRowsContainer.addEventListener('input', function (evt) {
          var target = evt.target;
          if (target && target.tagName === 'INPUT') {
            target.classList.remove('is-invalid');
            target.removeAttribute('aria-invalid');
          }
          setGroupError(dom.landRowsContainer, '');
          state.lands = readLandsFromDom();
          renderCardPreview();
        });

        dom.landRowsContainer.addEventListener('click', function (evt) {
          var removeBtn = evt.target && evt.target.closest
            ? evt.target.closest('.btn-remove-land')
            : null;
          if (!removeBtn) return;

          var items = dom.landRowsContainer.querySelectorAll('.land-row-item');
          if (items.length <= 1) return;

          var rowItem = removeBtn.closest('.land-row-item');
          if (rowItem && rowItem.parentNode === dom.landRowsContainer) {
            dom.landRowsContainer.removeChild(rowItem);
            syncLandControlsState();
            state.lands = readLandsFromDom();
            setGroupError(dom.landRowsContainer, '');
            renderCardPreview();
          }
        });
      }

      if (dom.btnAddLand) {
        dom.btnAddLand.addEventListener('click', function () {
          if (!dom.landRowsContainer) return;
          var currentCount = dom.landRowsContainer.querySelectorAll('.land-row-item').length;
          if (currentCount >= MAX_LAND_ROWS) {
            showToast('Maximum ' + MAX_LAND_ROWS + ' land rows allowed.', true);
            return;
          }
          dom.landRowsContainer.appendChild(createLandRowElement(createEmptyLandRow()));
          syncLandControlsState();
          state.lands = readLandsFromDom();
          renderCardPreview();
        });
      }
    }

    function bindFormActions() {
      dom.form.addEventListener('submit', function (evt) {
        evt.preventDefault();
        state.lands = readLandsFromDom();

        if (!validateForm()) {
          showToast('Please fill all required farmer details correctly.', true);
          return;
        }

        renderCardPreview();
        safeSaveToStorage(state);

        if (dom.cardsStage && typeof window !== 'undefined' && window.innerWidth < SMALL_SCREEN_MAX_WIDTH) {
          dom.cardsStage.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
        showToast('Aapka Farmer ID Card ban gaya hai!', false);
      });

      if (dom.btnLoadSample) {
        dom.btnLoadSample.addEventListener('click', function () {
          state = cloneState(SAMPLE_STATE);
          clearAllErrors();
          populateFormFromState();
          renderCardPreview();
          safeSaveToStorage(state);
          showToast('Sample Farmer ID Card loaded!', false);
        });
      }

      if (dom.btnResetForm) {
        dom.btnResetForm.addEventListener('click', function () {
          state = createEmptyState();
          clearAllErrors();
          safeClearStorage();
          populateFormFromState();
          renderCardPreview();
          showToast('Form reset to blank defaults.', false);
        });
      }
    }

    function bindPreviewAndExportControls() {
      if (dom.viewTabs && dom.viewTabs.length > 0 && dom.cardsStage) {
        for (var i = 0; i < dom.viewTabs.length; i++) {
          (function (tab) {
            tab.addEventListener('click', function () {
              var view = tab.getAttribute('data-view') || 'both';
              dom.cardsStage.setAttribute('data-view', view);
              for (var j = 0; j < dom.viewTabs.length; j++) {
                var isActive = dom.viewTabs[j] === tab;
                dom.viewTabs[j].classList.toggle('active', isActive);
                dom.viewTabs[j].setAttribute('aria-selected', isActive ? 'true' : 'false');
              }
            });
          })(dom.viewTabs[i]);
        }
      }

      if (dom.btnPrintCards) {
        dom.btnPrintCards.addEventListener('click', function () {
          try {
            window.print();
          } catch (err) {
            showToast('Print dialog could not be opened.', true);
          }
        });
      }

      function handleExport(methodName, label) {
        try {
          var exporter = typeof window !== 'undefined' ? window.AgriCardExporter : null;
          if (!exporter || typeof exporter[methodName] !== 'function') {
            showToast('Card exporter module is not ready.', true);
            return;
          }
          var exportData = buildExportData();
          var result = methodName === 'downloadBack'
            ? exporter.downloadBack(exportData)
            : exporter[methodName](exportData, dom.cardQrCanvas);

          if (result && typeof result.then === 'function') {
            result.then(
              function () {
                showToast(label + ' downloaded!', false);
              },
              function () {
                showToast('Failed to export ' + label + '.', true);
              }
            );
          } else {
            showToast(label + ' downloaded!', false);
          }
        } catch (err) {
          showToast('Failed to export ' + label + '.', true);
        }
      }

      if (dom.btnDownloadFront) {
        dom.btnDownloadFront.addEventListener('click', function () {
          handleExport('downloadFront', 'Front Card PNG');
        });
      }

      if (dom.btnDownloadBack) {
        dom.btnDownloadBack.addEventListener('click', function () {
          handleExport('downloadBack', 'Back Card PNG');
        });
      }

      if (dom.btnDownloadBoth) {
        dom.btnDownloadBoth.addEventListener('click', function () {
          handleExport('downloadCombined', 'Combined Front & Back PNG');
        });
      }
    }

    function setPdfStatus(message, isError) {
      if (!dom.pdfUploadStatus) return;
      dom.pdfUploadStatus.textContent = message || '';
      dom.pdfUploadStatus.classList.toggle('is-error', Boolean(isError));
    }

    function handlePdfFile(file) {
      if (!file) return;
      var isPdf = (file.type && file.type.toLowerCase() === 'application/pdf') ||
        /\.pdf$/i.test(file.name || '');
      if (!isPdf) {
        setPdfStatus('Kripya sirf .pdf file upload karein.', true);
        showToast('Invalid file — sirf PDF file upload karein.', true);
        return;
      }

      var reader = typeof window !== 'undefined' ? window.AgriPdfReader : null;
      if (!reader || typeof reader.parsePdfFile !== 'function') {
        setPdfStatus('PDF reader module load nahi hua.', true);
        return;
      }

      setPdfStatus('PDF padh raha hai, kripya pratiksha karein...', false);

      reader.parsePdfFile(file).then(function (result) {
        var f = (result && result.fields) || {};
        var lands = (result && Array.isArray(result.lands)) ? result.lands : [];
        var pageImages = (result && Array.isArray(result.pageImages)) ? result.pageImages : [];

        var hasTextFields = Boolean(
          f.farmerId || f.name || f.father || f.dob || f.gender ||
          f.mobile || f.aadhaar || f.address || lands.length > 0
        );

        // If PDF is rasterized/image-only (no vector text layer), run offline Tesseract OCR on page images
        if (!hasTextFields && pageImages.length > 0) {
          var ocr = typeof window !== 'undefined' ? window.AgriOcrReader : null;
          if (ocr && typeof ocr.extractFromPageImages === 'function') {
            return ocr.extractFromPageImages(pageImages, function (progressMsg) {
              setPdfStatus(progressMsg, false);
            }).then(function (ocrRes) {
              var mergedFields = Object.assign({}, f, (ocrRes && ocrRes.fields) || {});
              var mergedLands = (ocrRes && Array.isArray(ocrRes.lands) && ocrRes.lands.length > 0)
                ? ocrRes.lands
                : lands;
              return { fields: mergedFields, lands: mergedLands };
            });
          }
        }

        return { fields: f, lands: lands };
      }).then(function (finalRes) {
        var f = (finalRes && finalRes.fields) || {};
        var lands = (finalRes && Array.isArray(finalRes.lands)) ? finalRes.lands : [];

        var hasAnyField = Boolean(
          f.farmerId || f.name || f.father || f.dob || f.gender ||
          f.mobile || f.aadhaar || f.address || lands.length > 0
        );

        if (!hasAnyField && !f.photoDataUrl) {
          setPdfStatus('Is PDF mein readable farmer details nahi mili. Kripya sahi Farmer Registration PDF upload karein ya niche manually bharein.', true);
          showToast('PDF mein readable farmer text nahi mila.', true);
          return;
        }

        // Start clean so old sample/previous farmer data never leaks onto the new card
        var nextState = createEmptyState();
        if (f.name) nextState.name = f.name;
        if (f.father) nextState.father = f.father;
        if (f.dob) nextState.dob = f.dob;
        if (f.gender) nextState.gender = f.gender;
        if (f.mobile) nextState.mobile = f.mobile;
        if (f.aadhaar) nextState.aadhaar = f.aadhaar;
        if (f.farmerId) nextState.farmerId = f.farmerId;
        if (f.address) nextState.address = f.address;
        if (f.photoDataUrl) nextState.photoDataUrl = f.photoDataUrl;
        if (lands.length > 0) {
          nextState.lands = lands.slice(0, MAX_LAND_ROWS);
        }

        state = nextState;
        clearAllErrors();
        populateFormFromState();
        renderCardPreview();
        safeSaveToStorage(state);

        var loadedParts = [];
        if (f.name) loadedParts.push('Name');
        if (f.farmerId) loadedParts.push('Farmer ID');
        if (f.photoDataUrl) loadedParts.push('Photo');
        if (lands.length > 0) loadedParts.push(lands.length + ' Land Row' + (lands.length === 1 ? '' : 's'));
        var statusMsg = 'Loaded (' + file.name + '): ' + (loadedParts.join(', ') || 'Details') + '.';
        if (!f.aadhaar) {
          statusMsg += ' (Aadhaar PDF mein nahi tha — agar chahiye toh niche type karein)';
        }
        setPdfStatus(statusMsg, false);
        showToast('PDF se card automatic bhar gaya!', false);

        if (dom.cardsStage && typeof window !== 'undefined' && window.innerWidth < SMALL_SCREEN_MAX_WIDTH) {
          dom.cardsStage.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }).catch(function () {
        setPdfStatus('PDF file padhne mein dikkat aayi. Kripya sahi Farmer Registration PDF upload karein.', true);
        showToast('PDF parse karne mein error aaya.', true);
      });
    }

    function bindPdfUpload() {
      if (dom.inputPdfUpload) {
        dom.inputPdfUpload.addEventListener('change', function () {
          var file = dom.inputPdfUpload.files && dom.inputPdfUpload.files[0];
          if (file) handlePdfFile(file);
          dom.inputPdfUpload.value = '';
        });
      }

      if (dom.pdfDropzone) {
        dom.pdfDropzone.addEventListener('dragover', function (evt) {
          evt.preventDefault();
          dom.pdfDropzone.classList.add('is-dragover');
        });
        dom.pdfDropzone.addEventListener('dragleave', function () {
          dom.pdfDropzone.classList.remove('is-dragover');
        });
        dom.pdfDropzone.addEventListener('drop', function (evt) {
          evt.preventDefault();
          dom.pdfDropzone.classList.remove('is-dragover');
          var files = evt.dataTransfer && evt.dataTransfer.files;
          if (files && files[0]) handlePdfFile(files[0]);
        });
      }
    }

    populateFormFromState();
    renderCardPreview();
    bindInputEvents();
    bindFormActions();
    bindPdfUpload();
    bindPreviewAndExportControls();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initApp);
  } else {
    initApp();
  }
})();
