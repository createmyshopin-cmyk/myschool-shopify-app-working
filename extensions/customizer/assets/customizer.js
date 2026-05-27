/* TADA Customizer — storefront widget (vanilla JS, no framework).
 *
 * Lives inside the theme app extension. Drives the full flow seen on tada.kids:
 *   1. How It Works     (intro modal)
 *   2. Photo Tips       (good vs bad photo examples)
 *   3. Upload + Details (photo, theme picker, name/school/std/roll)
 *   4. Live Preview     (user photo composited onto the chosen theme on <canvas>)
 *   5. Add to Cart      (writes line item properties incl. photo URL + token)
 *
 * Backend calls go through the App Proxy (same-origin to the storefront):
 *   GET  /apps/customizer/config   -> enabled themes + copy + flags
 *   POST /apps/customizer/submit    -> uploads photo, returns { token, photoUrl }
 *
 * No localStorage, no third-party dependencies.
 */
(function () {
  "use strict";

  var root = document.getElementById("tada-customizer-root");
  if (!root) return;

  // Relocate customizer widget to just above the Buy form if loaded as a global App Embed block at the body level
  if (root.parentNode === document.body) {
    var nativeForm = document.querySelector('form[action*="/cart/add"]');
    if (nativeForm) {
      nativeForm.parentNode.insertBefore(root, nativeForm);
    }
  }

  var PROXY = root.dataset.proxyBase || "/apps/customizer";
  var PRODUCT_ID = root.dataset.productId;
  var VARIANT_ID = root.dataset.variantId || "";
  var CART_REDIRECT = root.dataset.cartRedirect === "true";
  var BUNDLE_KEY = root.dataset.bundleKey || "name-slip";

  // Themes hot-swap variants without a full reload (variant pickers update
  // ?variant= and dispatch 'variant:change' / 'product:variant-change'). We
  // keep VARIANT_ID up to date so we never POST a stale id to /cart/add.js.
  function readVariantFromUrl() {
    try {
      var v = new URL(window.location.href).searchParams.get("variant");
      return v && /^\d+$/.test(v) ? v : null;
    } catch (_) { return null; }
  }
  function currentVariantId() {
    return readVariantFromUrl() || VARIANT_ID || "";
  }
  // Listen for the most common variant-change events so VARIANT_ID stays
  // current even if the customer switches sizes mid-flow.
  ["variant:change", "product:variant-change", "shopify:variant:change"].forEach(function (evt) {
    document.addEventListener(evt, function (e) {
      var id = e && e.detail && (e.detail.variant && e.detail.variant.id || e.detail.id);
      if (id && /^\d+$/.test(String(id))) VARIANT_ID = String(id);
    });
  });
  window.addEventListener("popstate", function () {
    var fromUrl = readVariantFromUrl();
    if (fromUrl) VARIANT_ID = fromUrl;
  });

  var ALLOWED_MIMES = ["image/jpeg", "image/png", "image/webp"];
  var MAX_BYTES = 20 * 1024 * 1024;

  // Mutable state for the current personalisation session.
  var state = {
    config: null,
    step: null,        // 'how' | 'tips' | 'details' | 'preview'
    photoFile: null,
    photoDataUrl: null,
    selectedThemes: [], // theme keys, max config.maxThemes
    previewIndex: 0,    // which selected theme is being shown on the canvas
    fields: { name: "", school: "", standard: "", rollNo: "" },
    submitting: false,
    aiPhotoUrls: {},    // caches themeKey -> generatedPhotoUrl
    tokens: {},         // caches themeKey -> personalisation token
  };

  // ---------- KIE AI Generation & Polling Helper ----------

  /**
   * startAiPolling — called after submit returns aiPending:true.
   * Polls /proxy/ai-status every 3 s until the AI image is ready,
   * then swaps it into the canvas preview and caches it in state.
   */
  function startAiPolling(token, themeKey, originalPhotoUrl) {
    var pollCount = 0;
    var maxPolls = 40; // 40 × 3 s = 120 s timeout
    var intervalId = setInterval(function () {
      pollCount++;
      if (pollCount > maxPolls) {
        clearInterval(intervalId);
        hideAiPollingIndicator(themeKey);
        return; // timeout — keep original photo
      }

      fetch(PROXY + "/ai-status?token=" + encodeURIComponent(token), { credentials: "same-origin" })
        .then(function (r) { return r.json(); })
        .then(function (data) {
          if (data.status === "success" && data.resultUrl) {
            clearInterval(intervalId);
            hideAiPollingIndicator(themeKey);
            // Cache the AI result and swap the preview image.
            if (!state.aiPhotoUrls) state.aiPhotoUrls = {};
            state.aiPhotoUrls[themeKey] = data.resultUrl;
            swapPreviewImage(themeKey, data.resultUrl);
          } else if (data.status === "failed" || data.status === "none") {
            clearInterval(intervalId);
            hideAiPollingIndicator(themeKey);
            // Keep original photo — no error shown to customer.
          }
          // "pending" → continue polling
        })
        .catch(function () {
          // Network error — continue polling (will timeout naturally).
        });
    }, 3000);

    showAiPollingIndicator(themeKey);
  }

  /**
   * Show a non-blocking "AI generating…" overlay on the canvas stage.
   * Stored by themeKey so we can remove the right one when done.
   */
  var _aiPollingOverlays = {};
  function showAiPollingIndicator(themeKey) {
    // Canvas already shows the spinner via drawSpinnerOnCanvas() —
    // no additional overlay needed.
    _aiPollingOverlays[themeKey] = true; // mark as active so hideAiPollingIndicator works
  }

  function hideAiPollingIndicator(themeKey) {
    delete _aiPollingOverlays[themeKey];
  }

  /**
   * Swap the preview canvas to show the AI-generated image.
   * Only acts if the preview step is currently visible and the
   * theme being updated is the one currently displayed.
   */
  function swapPreviewImage(themeKey, resultUrl) {
    if (state.step !== "preview") return;

    var themes = (state.config.themes || []);
    var picked = state.selectedThemes
      .map(function (key) { return themes.find(function (t) { return t.key === key; }); })
      .filter(Boolean);
    var current = picked[state.previewIndex] || null;

    // Only redraw if the swapped theme is the one currently on screen.
    if (current && current.key === themeKey) {
      // Clear pending flag — AI result is now in aiPhotoUrls
      if (state.aiPending) delete state.aiPending[themeKey];
      // Remove the AI-pending state from the stage
      var stageEl = panel() && panel().querySelector("[data-stage]");
      if (stageEl) stageEl.classList.remove("tada-ai-pending");
      drawPreview(current);
    }
  }

  function loadThemePreview(themeKey, onSuccess, onError) {
    var isAi = state.config.aiEnabled;
    if (!isAi) {
      onSuccess(state.photoDataUrl, null);
      return;
    }

    if (state.aiPhotoUrls && state.aiPhotoUrls[themeKey]) {
      onSuccess(state.aiPhotoUrls[themeKey], state.tokens[themeKey]);
      return;
    }

    var workspace = panel().querySelector(".tada-details") || panel().querySelector(".tada-preview");
    if (!workspace) return;

    var loader = document.createElement("div");
    loader.className = "tada-loader-overlay";
    loader.innerHTML =
      '<div class="tada-loader-spinner-wrap">' +
        '<div class="tada-loader-ring"></div>' +
        '<div class="tada-loader-ring"></div>' +
        '<div class="tada-loader-ring"></div>' +
        '<div class="tada-loader-sparkles">✨</div>' +
      '</div>' +
      '<h3 class="tada-loader-title">Submitting your order…</h3>' +
      '<p class="tada-loader-subtitle">Uploading your photo and saving your personalisation.</p>';

    workspace.style.position = "relative";
    workspace.appendChild(loader);

    var fd = new FormData();
    fd.append("productId", PRODUCT_ID);
    fd.append("variantId", currentVariantId() || VARIANT_ID);
    fd.append("themeKey", themeKey);
    fd.append("name", state.fields.name);
    fd.append("school", state.fields.school);
    fd.append("standard", state.fields.standard);
    fd.append("rollNo", state.fields.rollNo);
    fd.append("bundleKey", BUNDLE_KEY);
    if (state.photoFile) fd.append("photo", state.photoFile);

    fetch(PROXY + "/submit", { method: "POST", body: fd })
      .then(function (r) {
        // Guard against HTML error pages (Shopify auth redirects, 500 pages, etc.)
        // which would cause r.json() to throw "Unexpected token '<'".
        var ct = r.headers.get("content-type") || "";
        if (!ct.includes("application/json")) {
          throw new Error("Server error (" + r.status + "). Please try again.");
        }
        return r.json().then(function (body) { return { ok: r.ok, body: body }; });
      })
      .then(function (res) {
        loader.remove();
        if (!res.ok || !res.body || res.body.error) {
          throw new Error(res.body && res.body.error || "Submission failed");
        }
        var token = res.body.token;
        var photoUrl = res.body.photoUrl;
        var aiPending = res.body.aiPending === true;

        if (!state.aiPhotoUrls) state.aiPhotoUrls = {};
        if (!state.tokens) state.tokens = {};
        if (!state.aiPending) state.aiPending = {};

        state.tokens[themeKey] = token;

        if (aiPending) {
          // AI is still generating — mark as pending but do NOT store the
          // original photo in aiPhotoUrls. drawPreview checks aiPhotoUrls
          // to decide whether to draw full-canvas; keeping it empty means
          // the canvas spinner stays until the real AI result arrives.
          state.aiPending[themeKey] = true;
        } else {
          // No AI — store the photo URL so drawPreview can show it.
          state.aiPhotoUrls[themeKey] = photoUrl;
        }

        // Notify the caller so the preview step opens right away.
        onSuccess(photoUrl, token);

        // If AI is still generating, start background polling.
        // When the result arrives, swapPreviewImage() will update the canvas.
        if (aiPending) {
          startAiPolling(token, themeKey, photoUrl);
        }
      })
      .catch(function (err) {
        loader.remove();
        if (onError) onError(err.message || "Failed to submit. Please try again.");
        else alert(err.message || "Failed to submit. Please try again.");
      });
  }

  // ---------- modal scaffolding ----------
  var overlay;
  function ensureOverlay() {
    if (overlay) return overlay;
    overlay = document.createElement("div");
    overlay.className = "tada-modal__overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.innerHTML = '<div class="tada-modal" role="document"></div>';
    // Close when the click lands directly on the backdrop (the overlay itself),
    // not on the modal panel or any of its children.
    overlay.addEventListener("click", function (e) {
      if (e.target === overlay) close();
    }, false);
    document.body.appendChild(overlay);
    return overlay;
  }
  function panel() { return overlay.querySelector(".tada-modal"); }
  function open() { ensureOverlay().classList.add("is-open"); document.body.style.overflow = "hidden"; }
  function close() { if (overlay) overlay.classList.remove("is-open"); document.body.style.overflow = ""; }

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  // ---------- step 1: How It Works ----------
  function renderHow() {
    state.step = "how";
    var bullet1 = (state.config.aiEnabled && state.config.aiModel === "gpt-image-2-text-to-image")
      ? "Place your order by choosing a theme and child info."
      : "Place your order by uploading a photo and child info.";

    panel().innerHTML =
      '<button class="tada-modal__x" aria-label="Close">×</button>' +
      '<h2 class="tada-modal__title">Personalise Your Design<br><span>How It Works?</span></h2>' +
      '<ul class="tada-how">' +
        '<li><span class="tada-how__ico">🖼️</span> ' + esc(bullet1) + '</li>' +
        '<li><span class="tada-how__ico">⚡</span> Get your design fast via WhatsApp and email.</li>' +
      "</ul>" +
      '<button class="tada-btn tada-btn--primary" data-next>CONTINUE →</button>';
    wireCommon();
    panel().querySelector("[data-next]").onclick = function () {
      var showTips = state.config.showPhotoTips;
      if (state.config.aiEnabled && state.config.aiModel === "gpt-image-2-text-to-image") {
        showTips = false;
      }
      showTips ? renderTips() : renderDetails();
    };
  }

  // ---------- step 2: Photo Tips ----------
  function renderTips() {
    state.step = "tips";
    panel().innerHTML =
      '<div class="tada-modal__head"><button class="tada-modal__back" aria-label="Back">←</button>' +
      '<h2 class="tada-modal__title tada-modal__title--row">Photo Tips</h2>' +
      '<button class="tada-modal__x" aria-label="Close">×</button></div>' +
      '<div class="tada-tips">' +
        tipCard("✓", "Half size photo & good lighting on face", true) +
        tipCard("✓", "Well defined hair & distinguishable BG", true) +
        tipCard("✕", "Body cut-off & bad lighting", false) +
        tipCard("✕", "Too far, complicated pose & BG", false) +
        tipCard("✕", "Multiple faces & blurry image", false) +
        tipCard("✕", "Obstruction on face", false) +
      "</div>" +
      '<div class="tada-tips__err" data-err></div>' +
      '<input type="file" accept="image/jpeg,image/png,image/webp" id="tada-file" hidden>' +
      '<button class="tada-btn tada-btn--primary" data-upload>UPLOAD PHOTO</button>' +
      '<button class="tada-btn tada-btn--secondary" data-skip>Skip for now</button>';
    wireCommon();
    var fileInput = panel().querySelector("#tada-file");
    panel().querySelector("[data-upload]").onclick = function () { fileInput.click(); };
    panel().querySelector("[data-skip]").onclick = function () { renderDetails(); };
    fileInput.onchange = function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      acceptPhoto(f, renderDetails, function (msg) {
        var box = panel().querySelector("[data-err]");
        if (box) box.innerHTML = '<div class="tada-error">' + esc(msg) + "</div>";
      });
    };
  }
  function tipCard(mark, label, good) {
    return (
      '<figure class="tada-tip tada-tip--' + (good ? "good" : "bad") + '">' +
      '<span class="tada-tip__mark">' + mark + "</span>" +
      '<div class="tada-tip__ph"></div>' +
      "<figcaption>" + esc(label) + "</figcaption></figure>"
    );
  }

  // ---------- shared: accept + preview a photo file ----------
  function acceptPhoto(file, then, onErr) {
    if (ALLOWED_MIMES.indexOf(file.type) === -1) {
      onErr ? onErr("Please choose a JPEG, PNG, or WebP image.") : alert("Please choose a JPEG, PNG, or WebP image.");
      return;
    }
    if (file.size > MAX_BYTES) {
      onErr ? onErr("Image must be under 20MB.") : alert("Image must be under 20MB.");
      return;
    }
    var reader = new FileReader();
    reader.onload = function () {
      state.photoFile = file;
      state.photoDataUrl = reader.result;
      if (then) then();
    };
    reader.readAsDataURL(file);
  }

  // ---------- step 3: Enter Details ----------
  function renderDetails() {
    state.step = "details";
    var cfg = state.config;
    var themeChips = (cfg.themes || []).map(function (t) {
      var on = state.selectedThemes.indexOf(t.key) !== -1;
      var disabled = !on && state.selectedThemes.length >= cfg.maxThemes;
      return (
        '<button type="button" class="tada-chip' + (on ? " is-selected" : "") +
        '" data-theme="' + esc(t.key) + '"' + (disabled ? " disabled" : "") + ">" +
        '<img src="' + esc(t.imageUrl) + '" alt="' + esc(t.label) + '" loading="lazy">' +
        "<span>" + esc(t.label) + "</span></button>"
      );
    }).join("");

    var isTextToImage = cfg.aiEnabled && cfg.aiModel === "gpt-image-2-text-to-image";
    var photoSlotHtml = "";
    if (!isTextToImage) {
      photoSlotHtml =
        '<div class="tada-photo-slot' + (state.photoDataUrl ? " has-photo" : "") + '">' +
          (state.photoDataUrl
            ? '<img src="' + esc(state.photoDataUrl) + '" alt="your photo">'
            : '<span class="tada-photo-slot__hint">Add photo</span>') +
          '<button class="tada-photo-slot__edit" aria-label="Change photo">✎</button>' +
          '<input type="file" accept="image/jpeg,image/png,image/webp" id="tada-file2" hidden>' +
        "</div>";
    }

    panel().innerHTML =
      '<div class="tada-modal__head"><button class="tada-modal__back" aria-label="Back">←</button>' +
      '<h2 class="tada-modal__title tada-modal__title--row">Enter Details</h2>' +
      '<button class="tada-modal__x" aria-label="Close">×</button></div>' +
      '<div class="tada-details">' +
        photoSlotHtml +
        '<p class="tada-details__label">Choose Upto ' + cfg.maxThemes + " Theme</p>" +
        '<div class="tada-chips">' + themeChips + "</div>" +
        '<div class="tada-field tada-field--name" data-field="name">' +
          '<label for="f-name">' + esc(cfg.nameLabel || "Display name") + ' <span class="tada-field__req" aria-hidden="true">*</span></label>' +
          '<input type="text" id="f-name" maxlength="40" autocomplete="off" spellcheck="false"' +
          ' value="' + esc(state.fields.name) + '" placeholder="e.g. Aanya Sharma">' +
          '<div class="tada-field__row">' +
            '<span class="tada-field__hint">This appears on the printed label.</span>' +
            '<span class="tada-field__count" data-name-count>' + (state.fields.name || "").length + '/40</span>' +
          "</div>" +
        "</div>" +
        '<div class="tada-field"><label for="f-school">School <span class="tada-field__opt">(optional)</span></label>' +
          '<input type="text" id="f-school" maxlength="60" value="' + esc(state.fields.school) + '" placeholder="School name"></div>' +
        '<div class="tada-row">' +
          '<div class="tada-field"><label for="f-std">Standard <span class="tada-field__opt">(opt)</span></label>' +
            '<input type="text" id="f-std" maxlength="20" value="' + esc(state.fields.standard) + '" placeholder="e.g. 4"></div>' +
          '<div class="tada-field"><label for="f-roll">Roll No <span class="tada-field__opt">(opt)</span></label>' +
            '<input type="text" id="f-roll" maxlength="20" value="' + esc(state.fields.rollNo) + '" placeholder="e.g. 12"></div>' +
        "</div>" +
        '<div data-err></div>' +
        '<button class="tada-btn tada-btn--link" data-reset>Reset form</button>' +
        '<button class="tada-btn tada-btn--primary" data-preview>SHOW PREVIEW →</button>' +
        '<p class="tada-fineprint">by continuing, you agree to our Privacy Policy and T&amp;C</p>' +
        "</div>";
    wireCommon();

    // theme chips (cap at maxThemes)
    Array.prototype.forEach.call(panel().querySelectorAll("[data-theme]"), function (btn) {
      btn.onclick = function () {
        var key = btn.dataset.theme;
        var idx = state.selectedThemes.indexOf(key);
        if (idx !== -1) {
          state.selectedThemes.splice(idx, 1);
        } else if (state.selectedThemes.length < cfg.maxThemes) {
          state.selectedThemes.push(key);
        }
        renderDetails();
      };
    });

    if (!isTextToImage) {
      // change photo
      var f2 = panel().querySelector("#tada-file2");
      panel().querySelector(".tada-photo-slot__edit").onclick = function (e) {
        e.stopPropagation();
        f2.click();
      };
      panel().querySelector(".tada-photo-slot").onclick = function (e) {
        if (!e.target.closest(".tada-photo-slot__edit")) f2.click();
      };
      f2.onchange = function (e) {
        var f = e.target.files && e.target.files[0];
        if (f) acceptPhoto(f, renderDetails, showError);
      };
    }

    // Live char counter on the name field + clear validation error on input.
    var nameInput = panel().querySelector("#f-name");
    var counter = panel().querySelector("[data-name-count]");
    var nameField = panel().querySelector('[data-field="name"]');
    nameInput.addEventListener("input", function () {
      counter.textContent = nameInput.value.length + "/40";
      if (nameField.classList.contains("tada-field--error") && nameInput.value.trim()) {
        nameField.classList.remove("tada-field--error");
      }
    });

    function showError(msg) {
      var box = panel().querySelector("[data-err]");
      if (box) box.innerHTML = '<div class="tada-error">' + esc(msg) + "</div>";
    }

    function readFields() {
      state.fields.name = panel().querySelector("#f-name").value.trim();
      state.fields.school = panel().querySelector("#f-school").value.trim();
      state.fields.standard = panel().querySelector("#f-std").value.trim();
      state.fields.rollNo = panel().querySelector("#f-roll").value.trim();
    }

    panel().querySelector("[data-reset]").onclick = function () {
      state.fields = { name: "", school: "", standard: "", rollNo: "" };
      state.selectedThemes = [];
      state.photoFile = null; state.photoDataUrl = null;
      state.aiPhotoUrls = {};
      state.aiPending = {};
      state.tokens = {};
      renderDetails();
    };

    panel().querySelector("[data-preview]").onclick = function () {
      readFields();
      if (!state.fields.name) {
        showError("Please enter a name.");
        var nameField = panel().querySelector('[data-field="name"]');
        if (nameField) nameField.classList.add("tada-field--error");
        return;
      }
      if (!isTextToImage && state.config.requirePhoto && !state.photoFile) {
        showError("Please upload a photo.");
        return;
      }
      if (!state.selectedThemes.length && (state.config.themes || []).length) {
        showError("Please pick at least one theme.");
        return;
      }
      state.previewIndex = 0;
      
      // Load AI generated preview for the primary theme first before opening the preview modal
      var primaryThemeKey = state.selectedThemes[0];
      loadThemePreview(primaryThemeKey, function (photoUrl, token) {
        renderPreview();
      }, function (err) {
        showError(err || "Failed to generate AI preview. Please try again.");
      });
    };
  }

  // ---------- step 4: Live Preview (canvas composite) ----------
  function renderPreview() {
    state.step = "preview";

    // Resolve the full theme objects for everything the customer picked, in
    // the order they picked them. We render whichever index is "current".
    var themes = (state.config.themes || []);
    var picked = state.selectedThemes
      .map(function (key) {
        return themes.find(function (t) { return t.key === key; });
      })
      .filter(Boolean);

    if (state.previewIndex >= picked.length) state.previewIndex = 0;
    var current = picked[state.previewIndex] || null;

    var dash = "—";
    var meta = '<div class="tada-preview__card">' +
      '<div class="tada-preview__name">' + esc(state.fields.name || dash) + "</div>" +
      '<dl class="tada-preview__list">' +
        '<div><dt>School</dt><dd>'   + esc(state.fields.school   || dash) + "</dd></div>" +
        '<div><dt>Standard</dt><dd>' + esc(state.fields.standard || dash) + "</dd></div>" +
        '<div><dt>Roll No</dt><dd>'  + esc(state.fields.rollNo   || dash) + "</dd></div>" +
      "</dl>" +
    "</div>";

    // Thumb strip + arrow controls only when there's something to switch
    // between. Single-theme previews skip this entirely so the layout stays
    // calm.
    var thumbs = "";
    if (picked.length > 1) {
      var thumbButtons = picked.map(function (t, i) {
        return (
          '<button type="button" class="tada-thumb' + (i === state.previewIndex ? " is-active" : "") +
          '" data-thumb="' + i + '" aria-label="' + esc(t.label) + '"' +
          (i === state.previewIndex ? ' aria-current="true"' : "") + ">" +
          '<img src="' + esc(t.imageUrl) + '" alt="" loading="lazy">' +
          '<span>' + esc(t.label) + "</span>" +
          "</button>"
        );
      }).join("");
      thumbs =
        '<div class="tada-thumbs" role="tablist" aria-label="Theme previews">' +
          '<button type="button" class="tada-thumbs__nav" data-thumb-prev aria-label="Previous theme">‹</button>' +
          '<div class="tada-thumbs__track" data-thumb-track>' + thumbButtons + "</div>" +
          '<button type="button" class="tada-thumbs__nav" data-thumb-next aria-label="Next theme">›</button>' +
        "</div>";
    }

    panel().innerHTML =
      '<div class="tada-modal__head"><button class="tada-modal__back" aria-label="Back">←</button>' +
      '<h2 class="tada-modal__title tada-modal__title--row">Show Preview</h2>' +
      '<button class="tada-modal__x" aria-label="Close">×</button></div>' +
      '<div class="tada-preview">' +
        '<div class="tada-preview__stage" data-stage>' +
          '<canvas id="tada-canvas" width="360" height="480"></canvas>' +
          (picked.length > 1
            ? '<div class="tada-preview__counter">' + (state.previewIndex + 1) + " / " + picked.length + "</div>"
            : "") +
        "</div>" +
        thumbs +
        meta +
      "</div>" +
      '<div data-err></div>' +
      '<button class="tada-btn tada-btn--primary" data-cart>ADD TO CART</button>';
    wireCommon();

    // Resize canvas buffer to match its CSS display width so it never overflows.
    // Preserves the 3:4 aspect ratio of the original 360x480 drawing buffer.
    (function resizeCanvas() {
      var canvas = panel().querySelector("#tada-canvas");
      if (!canvas) return;
      var stage = canvas.parentElement;
      var cssWidth = (stage && stage.offsetWidth) || canvas.offsetWidth || 360;
      if (cssWidth > 0 && cssWidth < canvas.width) {
        var ratio = canvas.height / canvas.width;
        canvas.width  = cssWidth;
        canvas.height = Math.round(cssWidth * ratio);
      }
    })();

    // If AI is enabled and we don't have a result yet for the primary theme,
    // show a full-canvas spinner instead of the raw photo composite.
    // swapPreviewImage() will call drawPreview() once polling succeeds.
    var isAiPending = state.config.aiEnabled &&
      (state.aiPending && state.aiPending[current && current.key]) ||
      (state.config.aiEnabled && (!state.aiPhotoUrls || !state.aiPhotoUrls[current && current.key]));
    if (isAiPending) {
      drawSpinnerOnCanvas();
      // Add pulsing class so the stage visually indicates loading
      var stageEl = panel().querySelector("[data-stage]");
      if (stageEl) stageEl.classList.add("tada-ai-pending");
    } else {
      drawPreview(current);
    }
    panel().querySelector("[data-cart]").onclick = submitAndAddToCart;

    // Wire thumb selection + arrow nav + canvas swipe gesture.
    if (picked.length > 1) {
      Array.prototype.forEach.call(panel().querySelectorAll("[data-thumb]"), function (btn) {
        btn.onclick = function () { switchPreview(Number(btn.dataset.thumb), picked); };
      });
      panel().querySelector("[data-thumb-prev]").onclick = function () {
        switchPreview((state.previewIndex - 1 + picked.length) % picked.length, picked);
      };
      panel().querySelector("[data-thumb-next]").onclick = function () {
        switchPreview((state.previewIndex + 1) % picked.length, picked);
      };

      // Touch swipe: track a single pointer and treat >40px horizontal as a
      // swipe; ignore vertical drags so page-level scrolling isn't hijacked.
      var stage = panel().querySelector("[data-stage]");
      var startX = null, startY = null;
      stage.addEventListener("touchstart", function (e) {
        var t = e.touches && e.touches[0];
        if (!t) return;
        startX = t.clientX; startY = t.clientY;
      }, { passive: true });
      stage.addEventListener("touchend", function (e) {
        if (startX == null) return;
        var t = (e.changedTouches && e.changedTouches[0]) || null;
        if (!t) { startX = startY = null; return; }
        var dx = t.clientX - startX, dy = t.clientY - startY;
        startX = startY = null;
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return;
        if (dx < 0) switchPreview((state.previewIndex + 1) % picked.length, picked);
        else        switchPreview((state.previewIndex - 1 + picked.length) % picked.length, picked);
      });
    }
  }

  // Swap canvas + thumb highlight without re-rendering the whole step.
  function switchPreview(index, picked) {
    state.previewIndex = index;
    var theme = picked[index];

    var isAi = state.config.aiEnabled;
    if (isAi && (state.aiPending && state.aiPending[theme.key] || !state.aiPhotoUrls || !state.aiPhotoUrls[theme.key])) {
      // Show spinner on canvas while waiting for AI result
      drawSpinnerOnCanvas();
      var stageEl = panel().querySelector("[data-stage]");
      if (stageEl) stageEl.classList.add("tada-ai-pending");
      updateThumbsActiveState(index);

      loadThemePreview(theme.key, function (photoUrl, token) {
        var s = panel() && panel().querySelector("[data-stage]");
        if (s) s.classList.remove("tada-ai-pending");
        drawPreview(theme);
        updateThumbsActiveState(index);
      }, function (err) {
        var s = panel() && panel().querySelector("[data-stage]");
        if (s) s.classList.remove("tada-ai-pending");
        var box = panel().querySelector("[data-err]");
        if (box) box.innerHTML = '<div class="tada-error">' + esc(err) + '</div>';
      });
    } else {
      drawPreview(theme);
      updateThumbsActiveState(index);
    }
  }

  function updateThumbsActiveState(index) {
    Array.prototype.forEach.call(panel().querySelectorAll("[data-thumb]"), function (btn) {
      var i = Number(btn.dataset.thumb);
      btn.classList.toggle("is-active", i === index);
      if (i === index) btn.setAttribute("aria-current", "true");
      else             btn.removeAttribute("aria-current");
    });

    var counter = panel().querySelector(".tada-preview__counter");
    if (counter) counter.textContent = (index + 1) + " / " + state.selectedThemes.length;
  }

  // Draw a full-canvas "AI generating" spinner — shown while waiting for KIE result.
  function drawSpinnerOnCanvas() {
    var canvas = panel() && panel().querySelector("#tada-canvas");
    if (!canvas) return;
    var ctx = canvas.getContext("2d");
    var w = canvas.width, h = canvas.height;

    // Background
    ctx.fillStyle = "#f4f0ff";
    ctx.fillRect(0, 0, w, h);

    // Centered sparkle emoji
    ctx.font = "48px serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("✨", w / 2, h / 2 - 30);

    // "AI generating your design…" text
    ctx.font = "bold 16px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = "#6d4fc2";
    ctx.fillText("AI generating your design…", w / 2, h / 2 + 14);

    // Subtitle
    ctx.font = "13px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillStyle = "#8c7ab5";
    ctx.fillText("This takes about 30–60 seconds", w / 2, h / 2 + 38);
  }

  // Composite the chosen theme artwork + the user's photo into the canvas.
  function drawPreview(theme) {
    var canvas = panel().querySelector("#tada-canvas");
    var ctx = canvas.getContext("2d");
    ctx.fillStyle = "#f4f0ff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // If we have an AI-generated result for this theme, draw it full-canvas.
    // The AI already returns a complete composite image — no need to overlay
    // the theme background or crop into a portrait slot.
    var aiUrl = state.aiPhotoUrls && state.aiPhotoUrls[theme && theme.key];
    if (aiUrl) {
      var aiImg = new Image();
      aiImg.crossOrigin = "anonymous";
      aiImg.onload = function () {
        // Cover the full canvas, maintaining aspect ratio (object-fit: cover)
        var cw = canvas.width, ch = canvas.height;
        var ratio = Math.max(cw / aiImg.width, ch / aiImg.height);
        var dw = aiImg.width * ratio, dh = aiImg.height * ratio;
        var dx = (cw - dw) / 2, dy = (ch - dh) / 2;
        ctx.clearRect(0, 0, cw, ch);
        ctx.drawImage(aiImg, dx, dy, dw, dh);
      };
      aiImg.onerror = function () {
        // CORS fallback — retry without crossOrigin
        var fb = new Image();
        fb.onload = function () {
          var cw = canvas.width, ch = canvas.height;
          var ratio = Math.max(cw / fb.width, ch / fb.height);
          var dw = fb.width * ratio, dh = fb.height * ratio;
          ctx.clearRect(0, 0, cw, ch);
          ctx.drawImage(fb, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
        };
        fb.src = aiUrl;
      };
      aiImg.src = aiUrl;
      return; // skip the raw-photo composite below
    }

    // No AI result yet — draw the theme background + raw user photo in the
    // portrait slot (shown while AI is still generating, or when AI is off).
    function drawPhoto() {
      var photoUrlToDraw = state.photoDataUrl;
      if (!photoUrlToDraw) return;
      var img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = function () {
        // Portrait slot: centered horizontally, upper-half of the canvas
        var cw = canvas.width, ch = canvas.height;
        var slotW = Math.round(cw * 0.55);
        var slotH = Math.round(ch * 0.50);
        var slotX = Math.round((cw - slotW) / 2);
        var slotY = Math.round(ch * 0.08);
        ctx.save();
        roundRect(ctx, slotX, slotY, slotW, slotH, 12); ctx.clip();
        var ratio = Math.max(slotW / img.width, slotH / img.height);
        var dw = img.width * ratio, dh = img.height * ratio;
        ctx.drawImage(img, slotX + (slotW - dw) / 2, slotY + (slotH - dh) / 2, dw, dh);
        ctx.restore();
      };
      img.onerror = function () {
        var fallback = new Image();
        fallback.onload = function () {
          var cw = canvas.width, ch = canvas.height;
          var slotW = Math.round(cw * 0.55);
          var slotH = Math.round(ch * 0.50);
          var slotX = Math.round((cw - slotW) / 2);
          var slotY = Math.round(ch * 0.08);
          ctx.save();
          roundRect(ctx, slotX, slotY, slotW, slotH, 12); ctx.clip();
          var ratio = Math.max(slotW / fallback.width, slotH / fallback.height);
          var dw = fallback.width * ratio, dh = fallback.height * ratio;
          ctx.drawImage(fallback, slotX + (slotW - dw) / 2, slotY + (slotH - dh) / 2, dw, dh);
          ctx.restore();
        };
        fallback.src = photoUrlToDraw;
      };
      img.src = photoUrlToDraw;
    }

    if (theme && theme.imageUrl) {
      var bg = new Image();
      bg.crossOrigin = "anonymous";
      bg.onload = function () {
        // Draw theme image as cover (fill canvas, maintain aspect ratio, center-crop)
        var cw = canvas.width, ch = canvas.height;
        var ratio = Math.max(cw / bg.width, ch / bg.height);
        var dw = bg.width * ratio, dh = bg.height * ratio;
        var dx = (cw - dw) / 2, dy = (ch - dh) / 2;
        ctx.drawImage(bg, dx, dy, dw, dh);
        drawPhoto();
      };
      bg.onerror = drawPhoto;
      bg.src = theme.imageUrl;
    } else {
      drawPhoto();
    }
  }
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---------- submit -> upload -> add to cart ----------
  function submitAndAddToCart(e) {
    if (e) {
      if (typeof e.preventDefault === "function") e.preventDefault();
      if (typeof e.stopPropagation === "function") e.stopPropagation();
    }
    if (state.submitting) return;

    var variantId = currentVariantId();
    var btn = panel().querySelector("[data-cart]");

    function showErr(msg) {
      var box = panel().querySelector("[data-err]");
      if (box) box.innerHTML = '<div class="tada-error">' + esc(msg) + "</div>";
      btn.disabled = false; btn.textContent = "ADD TO CART";
      state.submitting = false;
    }

    if (!variantId) {
      showErr("Please select a variant before adding to cart.");
      return;
    }

    state.submitting = true;
    btn.disabled = true; btn.textContent = "Adding…";

    var primaryKey = state.selectedThemes[state.previewIndex] || state.selectedThemes[0] || "";
    var cachedToken = state.tokens && state.tokens[primaryKey];
    var cachedPhotoUrl = state.aiPhotoUrls && state.aiPhotoUrls[primaryKey];

    function addToCartWithDetails(token, photoUrl) {
      var properties = {};
      var labelByKey = {};
      (state.config.themes || []).forEach(function (t) { labelByKey[t.key] = t.label; });
      var primaryLabel = primaryKey ? (labelByKey[primaryKey] || primaryKey) : "";
      var others = state.selectedThemes
        .filter(function (k, i) { return k !== primaryKey || i !== state.previewIndex; })
        .map(function (k) { return labelByKey[k] || k; });

      if (state.config && state.config.bundleKey) {
        var bundleLabel = state.config.bundleKey.replace(/-/g, " ");
        bundleLabel = bundleLabel.replace(/\b\w/g, function (l) { return l.toUpperCase(); });
        properties["Category"] = bundleLabel;
      }

      if (primaryLabel) properties["Theme"] = primaryLabel;
      properties["Name"] = state.fields.name;
      if (state.fields.school)   properties["School"]   = state.fields.school;
      if (state.fields.standard) properties["Standard"] = state.fields.standard;
      if (state.fields.rollNo)   properties["Roll No"]  = state.fields.rollNo;
      if (photoUrl)              properties["Photo"]    = photoUrl;
      if (others.length)         properties["Also Picked"] = others.join(", ");

      var nativeForm = document.querySelector('form[action*="/cart/add"]');
      var nativeSubmit = nativeForm ? (nativeForm.querySelector('[type="submit"]') || nativeForm.querySelector('.product-form__submit') || nativeForm.querySelector('button[name="add"]')) : null;

      if (nativeForm && nativeSubmit) {
        var existingInputs = nativeForm.querySelectorAll('[name^="properties["]');
        Array.prototype.forEach.call(existingInputs, function (el) { el.remove(); });

        var idInput = nativeForm.querySelector('[name="id"]');
        if (idInput) { idInput.value = variantId; }
        else {
          var varInp = document.createElement("input");
          varInp.type = "hidden"; varInp.name = "id"; varInp.value = variantId;
          nativeForm.appendChild(varInp);
        }

        var propsMap = {
          "Theme": primaryLabel,
          "Name": state.fields.name,
          "School": state.fields.school,
          "Standard": state.fields.standard,
          "Roll No": state.fields.rollNo,
          "Photo": photoUrl,
          "Category": properties["Category"] || "",
          "_pid": token,
          "_token": token
        };

        for (var propKey in propsMap) {
          if (propsMap[propKey]) {
            var inp = document.createElement("input");
            inp.type = "hidden"; inp.name = "properties[" + propKey + "]"; inp.value = propsMap[propKey];
            nativeForm.appendChild(inp);
          }
        }

        setTimeout(function () {
          close();
          state.submitting = false;
        }, 150);

        nativeSubmit.click();
        return;
      }

      properties["_pid"] = token;
      properties["_token"] = token;

      return fetch("/cart/add.js", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Accept": "application/json",
          "X-Requested-With": "XMLHttpRequest",
        },
        body: JSON.stringify({
          id: Number(variantId),
          quantity: 1,
          properties: properties,
        }),
      }).then(function (r) {
        return r.text().then(function (text) {
          var body;
          try { body = text ? JSON.parse(text) : {}; } catch (_) { body = {}; }
          if (!r.ok) {
            var msg = body.description || body.message ||
              (r.status === 422 ? "This item is out of stock or unavailable." :
               r.status === 404 ? "Product variant not found." :
               "Could not add to cart (HTTP " + r.status + ").");
            var err = new Error(msg);
            err.cartStatus = r.status;
            throw err;
          }
          return body;
        });
      }).then(function (added) {
        return fetch("/cart.js", {
          method: "GET",
          headers: { "Accept": "application/json" },
          credentials: "same-origin",
          cache: "no-store",
        })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (cart) {
            if (!cart || !cart.items) return added;
            var line = cart.items.find(function (it) {
              var props = it.properties || {};
              return props._token === token || props._pid === token;
            });

            console.info("[tada] add-to-cart verification", {
              sent: properties,
              savedOnLine: line ? line.properties : null,
              variantId: variantId,
              cartItemCount: cart.item_count,
            });

            if (line) {
              var saved = line.properties || {};
              var hasVisible = saved.Name || saved.Theme;
              if (!hasVisible) {
                throw new Error("Cart accepted the item, but personalisation details did not save. Please refresh and try again.");
              }
            }

            ["cart:refresh", "cart:updated", "cart:added", "ajaxCart.afterCartLoad"]
              .forEach(function (evt) {
                document.dispatchEvent(new CustomEvent(evt, { detail: { cart: cart } }));
              });
            return added;
          })
          .catch(function (e) {
            if (e && /personalisation details did not save/.test(e.message)) throw e;
            return added;
          });
      }).then(function (added) {
        setTimeout(function () {
          close();
          state.submitting = false;
        }, 150);
        document.dispatchEvent(new CustomEvent("tada:added", { detail: { added: added } }));
        openThemeCartDrawer(added);
      }).catch(function (err) {
        showErr(err && err.message ? err.message : "Sorry, we could not add this to your cart.");
      });
    }

    if (cachedToken && cachedPhotoUrl) {
      addToCartWithDetails(cachedToken, cachedPhotoUrl);
    } else {
      var fd = new FormData();
      fd.append("productId", PRODUCT_ID);
      fd.append("variantId", variantId);
      fd.append("themeKey", primaryKey);
      fd.append("name", state.fields.name);
      fd.append("school", state.fields.school);
      fd.append("standard", state.fields.standard);
      fd.append("rollNo", state.fields.rollNo);
      fd.append("bundleKey", BUNDLE_KEY);
      if (state.photoFile) fd.append("photo", state.photoFile);

      fetch(PROXY + "/submit", { method: "POST", body: fd })
        .then(function (r) {
          return r.json().then(function (body) { return { ok: r.ok, body: body }; });
        })
        .then(function (res) {
          if (!res.ok || !res.body || res.body.error) {
            throw new Error(res.body && res.body.error || "Submit failed");
          }
          addToCartWithDetails(res.body.token, res.body.photoUrl);
        })
        .catch(function (err) {
          showErr(err && err.message ? err.message : "Sorry, we could not add this to your cart.");
        });
    }
  }

  // Programmatically trigger the theme's slide-out cart drawer/sidebar
  function openThemeCartDrawer(added) {
    // 1. Dispatch standard custom events that modern themes listen to
    var events = ["cart:refresh", "cart:updated", "cart:added", "ajaxCart.afterCartLoad", "shopify:cart:refresh"];
    events.forEach(function (evt) {
      document.dispatchEvent(new CustomEvent(evt, { detail: { cart: added } }));
    });

    // 2. Dawn / Modern free themes: Cart Notification custom elements
    var cartNotification = document.querySelector("cart-notification");
    if (cartNotification && typeof cartNotification.renderContents === "function") {
      cartNotification.renderContents({ items: [added] });
      return;
    }

    var cartDrawer = document.querySelector("cart-drawer");
    if (cartDrawer) {
      if (typeof cartDrawer.open === "function") {
        cartDrawer.open();
        return;
      }
      cartDrawer.classList.remove("is-empty");
      var summary = cartDrawer.querySelector("summary") || document.querySelector("#cart-icon-bubble");
      if (summary) summary.setAttribute("aria-expanded", "true");
    }

    // 3. Ultimate Fallback: Programmatically click the cart header icon/toggle to slide drawer open
    var cartSelectors = [
      "#cart-icon-bubble",
      ".header__icon--cart",
      ".site-header__cart",
      ".cart-toggle",
      "[data-cart-toggle]",
      ".js-drawer-open-right",
      ".Header__Cart",
      "a[href='/cart']"
    ];
    for (var i = 0; i < cartSelectors.length; i++) {
      var icon = document.querySelector(cartSelectors[i]);
      if (icon) {
        icon.click();
        break;
      }
    }
  }

  // ---------- wiring shared controls ----------
  function wireCommon() {
    var x = panel().querySelector(".tada-modal__x");
    if (x) x.onclick = close;
    var back = panel().querySelector(".tada-modal__back");
    if (back) back.onclick = function () {
      if (state.step === "tips") renderHow();
      else if (state.step === "details") {
        var showTips = state.config.showPhotoTips;
        if (state.config.aiEnabled && state.config.aiModel === "gpt-image-2-text-to-image") {
          showTips = false;
        }
        showTips ? renderTips() : renderHow();
      }
      else if (state.step === "preview") renderDetails();
    };
  }

  function handleConfigLoaded(cfg) {
    state.config = cfg;
    renderPdpThemes();
    // Dynamically update storefront CTA button text to match the category configuration
    var ctaText = document.querySelector("#tada-cust-open span");
    if (ctaText && cfg.buttonLabel) {
      ctaText.textContent = cfg.buttonLabel;
    }
  }

  // ---------- bootstrap ----------
  function start() {
    if (state.config) { firstStep(); return; }
    fetch(PROXY + "/config?bundle=" + encodeURIComponent(BUNDLE_KEY), { credentials: "same-origin" })
      .then(function (r) {
        if (!r.ok) throw new Error("config_" + r.status);
        return r.json();
      })
      .then(function (cfg) { handleConfigLoaded(cfg); firstStep(); })
      .catch(function () {
        // Fail open with minimal config so the button still works in preview /
        // unauthenticated contexts.
        state.config = {
          themes: [],
          maxThemes: 4,
          showHowItWorks: true,
          showPhotoTips: true,
          nameLabel: "Name",
          requirePhoto: false,
        };
        firstStep();
      });
  }
  function firstStep() {
    open();
    var showTips = state.config.showPhotoTips;
    if (state.config.aiEnabled && state.config.aiModel === "gpt-image-2-text-to-image") {
      showTips = false;
    }
    state.config.showHowItWorks ? renderHow()
      : showTips ? renderTips() : renderDetails();
  }

  // in the modal). Tapping a thumb opens a small popup anchored above it
  // showing the full theme artwork; the thumb itself becomes a "selected"
  // chip so the customer can carry that pick into the modal.
  var pdpRoot, pdpStrip, pdpTitle, pdpPopup, pdpPopupImg, pdpPopupLabel;
  function renderPdpThemes() {
    pdpRoot = document.getElementById("tada-pdp-themes");
    if (!pdpRoot || !state.config) return;
    var themes = (state.config.themes || []).slice();
    if (!themes.length) return;

    pdpStrip       = pdpRoot.querySelector("[data-themes-strip]");
    pdpTitle       = pdpRoot.querySelector("[data-themes-title]");
    pdpPopup       = pdpRoot.querySelector("[data-themes-popup]");
    pdpPopupImg    = pdpRoot.querySelector("[data-popup-img]");
    pdpPopupLabel  = pdpRoot.querySelector("[data-popup-label]");

    var headingTpl = root.dataset.themesHeading || "Choose Upto [n] Theme";
    pdpTitle.textContent = headingTpl.replace(/\[n\]/g, String(state.config.maxThemes || 4));

    pdpStrip.innerHTML = themes.map(function (t, i) {
      return (
        '<button type="button" class="tada-cust__chip" role="listitem"' +
        ' data-pdp-theme="' + esc(t.key) + '" data-idx="' + i + '"' +
        ' aria-label="' + esc(t.label) + '">' +
          '<img src="' + esc(t.imageUrl) + '" alt="" loading="lazy">' +
          '<span class="tada-cust__chip-label">' + esc(t.label) + '</span>' +
        '</button>'
      );
    }).join("");

    Array.prototype.forEach.call(
      pdpStrip.querySelectorAll("[data-pdp-theme]"),
      function (btn) {
        btn.addEventListener("click", function (e) {
          e.preventDefault();
          var key = btn.dataset.pdpTheme;
          var theme = themes.find(function (t) { return t.key === key; });
          if (!theme) return;
          
          if (btn.classList.contains("is-active")) {
            hidePdpPopup();
          } else {
            showPdpPopup(btn, theme);
          }
        });
      }
    );

    pdpRoot.hidden = false;

    // Direct onclick fallback — ensures close button works even if the
    // window capture-phase handler is blocked by the Shopify theme.
    var closeBtn = pdpRoot.querySelector("[data-popup-close]");
    if (closeBtn) {
      closeBtn.onclick = function (e) {
        e.preventDefault();
        e.stopPropagation();
        hidePdpPopup();
      };
    }
  }

  function showPdpPopup(anchorBtn, theme) {
    if (!pdpPopup) return;
    pdpPopupImg.src = theme.imageUrl;
    pdpPopupImg.alt = theme.label;
    pdpPopupLabel.textContent = (theme.label || "").toUpperCase() + " THEME";

    // Anchor: align the popup's tail under the centre of the clicked chip,
    // clamped inside the strip wrapper so the popup never spills outside.
    var wrap = anchorBtn.closest(".tada-cust__strip-wrap");
    if (!wrap) return;
    pdpPopup.hidden = false;
    var wrapBox = wrap.getBoundingClientRect();
    var btnBox = anchorBtn.getBoundingClientRect();
    var popupW = pdpPopup.offsetWidth;
    var chipCentre = btnBox.left - wrapBox.left + btnBox.width / 2;
    var left = Math.max(8, Math.min(chipCentre - popupW / 2, wrapBox.width - popupW - 8));
    pdpPopup.style.left = left + "px";
    pdpPopup.style.setProperty("--tada-tail-x", (chipCentre - left) + "px");

    // Highlight clicked chip.
    Array.prototype.forEach.call(
      pdpStrip.querySelectorAll("[data-pdp-theme]"),
      function (b) { b.classList.toggle("is-active", b === anchorBtn); }
    );
  }
  function hidePdpPopup() {
    if (!pdpPopup) return;
    pdpPopup.hidden = true;
    if (pdpStrip) Array.prototype.forEach.call(
      pdpStrip.querySelectorAll("[data-pdp-theme]"),
      function (b) { b.classList.remove("is-active"); }
    );
  }

  // Preload config on page load so the strip appears without needing a CTA
  // click. Falls back silently if the proxy isn't reachable yet.
  function preloadConfig() {
    if (state.config) { renderPdpThemes(); return; }
    fetch(PROXY + "/config?bundle=" + encodeURIComponent(BUNDLE_KEY), { credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (cfg) { if (cfg) { handleConfigLoaded(cfg); } })
      .catch(function () { /* silently ignore */ });
  }

  // Global outside-click and close-button handler (using Event Capture 'true' phase)
  // to bypass any Shopify theme container or button propagation hijacks!
  window.addEventListener("click", function (e) {
    if (!pdpPopup || pdpPopup.hidden) return;

    // 1. If close button was clicked, hide popup immediately and stop propagation!
    if (e.target.closest("[data-popup-close]")) {
      e.preventDefault();
      e.stopPropagation();
      hidePdpPopup();
      return;
    }

    // 2. If click was inside the popup itself, keep it open.
    if (pdpPopup.contains(e.target)) return;

    // 3. If click was on one of the theme chips, let the chip's click handler manage it.
    if (e.target.closest && e.target.closest("[data-pdp-theme]")) return;

    // 4. Otherwise, it is an outside click. Auto-close the popup preview!
    hidePdpPopup();
  }, true); // Event Capture Phase is CRITICAL here!

  window.addEventListener("keydown", function (e) {
    if (e.key === "Escape") hidePdpPopup();
  });

  document.getElementById("tada-cust-open").addEventListener("click", start);
  preloadConfig();
})();
