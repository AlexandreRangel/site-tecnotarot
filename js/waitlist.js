/* Tecno Tarot: native Brevo waitlist form (no iframe, no Brevo CSS).
 * Submits EMAIL, FIRSTNAME, LANGUAGE + Brevo hidden fields (email_address_check, locale, html_type)
 * via fetch POST (no-cors) and shows a localized inline confirmation. */
(function () {
  "use strict";

  var form = document.getElementById("waitlist-form");
  if (!form) return;

  var emailInput = form.querySelector('input[name="EMAIL"]');
  var nameInput = form.querySelector('input[name="FIRSTNAME"]');
  var langSelect = form.querySelector('select[name="LANGUAGE"]');
  var honeypot = form.querySelector('input[name="email_address_check"]');
  var localeInput = form.querySelector('input[name="locale"]');
  var button = form.querySelector(".waitlist-submit");
  var buttonLabel = button ? button.querySelector("span") : null;
  var errorEl = document.getElementById("waitlist-error");
  var statusEl = document.getElementById("waitlist-status");

  // Collapsible panel: collapsed on load, toggled by the header button.
  var section = document.getElementById("waitlist");
  var toggle = document.getElementById("waitlist-toggle");
  var body = document.getElementById("waitlist-body");

  function setOpen(open) {
    if (!section || !toggle || !body) return;
    section.classList.toggle("is-open", open);
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) body.removeAttribute("inert");
    else body.setAttribute("inert", "");
  }

  function isOpen() {
    return !!section && section.classList.contains("is-open");
  }

  if (toggle && body) {
    setOpen(false);
    // Native <button> fires click on Enter and Space.
    toggle.addEventListener("click", function () { setOpen(!isOpen()); });
    // The faded preview of the form (visible while collapsed) also opens the panel.
    // The collapsed body is inert, so its clicks land on the section itself.
    section.addEventListener("click", function (ev) {
      if (isOpen() || toggle.contains(ev.target)) return;
      var r = body.getBoundingClientRect();
      if (ev.target !== section && !body.contains(ev.target)) return;
      if (ev.clientY < r.top || ev.clientY > r.bottom) return;
      setOpen(true);
      if (emailInput) {
        try { emailInput.focus({ preventScroll: true }); } catch (e) { emailInput.focus(); }
      }
    });
  }

  // Public hook (B2, until launch on January 1st, 2027): store badges, the final
  // banner and the post-draw button link to #waitlist and open this panel.
  window.TecnoWaitlist = {
    open: function (focusEmail) {
      setOpen(true);
      if (focusEmail !== false && emailInput) {
        try { emailInput.focus({ preventScroll: true }); } catch (e) { emailInput.focus(); }
      }
    },
    isOpen: isOpen
  };

  var dictCache = {};
  var enDict = null;
  var userPickedLang = false;
  var submitting = false;

  function pageLang() {
    return document.documentElement.getAttribute("lang") || "en";
  }

  function fetchJson(url) {
    return fetch(url, { credentials: "same-origin" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function loadDict(code) {
    if (dictCache[code]) return Promise.resolve(dictCache[code]);
    return fetchJson("/i18n/" + encodeURIComponent(code) + ".json?v=20261230-mys134")
      .then(function (d) { dictCache[code] = d || {}; return dictCache[code]; })
      .catch(function () { dictCache[code] = {}; return dictCache[code]; });
  }

  function t(key, fallback) {
    var code = pageLang();
    var d = dictCache[code];
    var v = d && d.waitlist ? d.waitlist[key] : undefined;
    if (typeof v !== "string" && enDict && enDict.waitlist) v = enDict.waitlist[key];
    return typeof v === "string" ? v : fallback;
  }

  function hasOption(value) {
    if (!langSelect) return false;
    for (var i = 0; i < langSelect.options.length; i++) {
      if (langSelect.options[i].value === value) return true;
    }
    return false;
  }

  function syncLanguage() {
    var code = pageLang();
    if (localeInput) localeInput.value = code || "en";
    if (langSelect && !userPickedLang) {
      langSelect.value = hasOption(code) ? code : "en";
    }
  }

  function populateLanguages() {
    if (!langSelect) return Promise.resolve();
    return fetchJson("/i18n/languages.json?v=20261230-mys134").then(function (langs) {
      if (!Array.isArray(langs) || !langs.length) return;
      var current = langSelect.value;
      var frag = document.createDocumentFragment();
      langs.forEach(function (l) {
        var o = document.createElement("option");
        o.value = l.code;
        o.textContent = l.nativeName || l.code;
        frag.appendChild(o);
      });
      langSelect.innerHTML = "";
      langSelect.appendChild(frag);
      if (userPickedLang && hasOption(current)) langSelect.value = current;
      syncLanguage();
    }).catch(function () { /* keep the static <option> list rendered in HTML */ });
  }

  function isValidEmail(v) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  }

  function showError(msg) {
    if (!errorEl) return;
    errorEl.textContent = msg;
    errorEl.hidden = false;
    if (emailInput) {
      emailInput.setAttribute("aria-invalid", "true");
      emailInput.focus();
    }
  }

  function clearError() {
    if (errorEl) errorEl.hidden = true;
    if (emailInput) emailInput.removeAttribute("aria-invalid");
  }

  function showStatus(msg) {
    if (!statusEl) return;
    statusEl.textContent = "";
    statusEl.hidden = false;
    // Re-set text so screen readers announce repeated submissions.
    window.setTimeout(function () { statusEl.textContent = msg; }, 30);
  }

  function setSending(on) {
    submitting = on;
    if (!button) return;
    button.disabled = on;
    button.classList.toggle("is-sending", on);
    if (buttonLabel) {
      if (on) {
        buttonLabel.setAttribute("data-idle-text", buttonLabel.textContent);
        buttonLabel.textContent = t("sending", "Sending...");
      } else {
        var idle = buttonLabel.getAttribute("data-idle-text");
        buttonLabel.textContent = t("submit", idle || "Join the list");
      }
    }
  }

  function finish(lang) {
    setSending(false);
    if (emailInput) emailInput.value = "";
    if (nameInput) nameInput.value = "";
    showStatus(t("success", "You're in! Your subscription is confirmed."));
    form.classList.add("is-sent");
  }

  function track(lang) {
    try {
      if (typeof window.gtag === "function") window.gtag("event", "waitlist_signup", { lang: lang });
    } catch (e) { /* analytics must never break the form */ }
  }

  if (langSelect) {
    langSelect.addEventListener("change", function () { userPickedLang = true; });
  }

  if (emailInput) {
    emailInput.addEventListener("input", function () {
      if (errorEl && !errorEl.hidden && isValidEmail(emailInput.value.trim())) clearError();
    });
  }

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (submitting) return;

    var lang = pageLang();
    var email = emailInput ? emailInput.value.trim() : "";

    if (!isOpen()) setOpen(true);
    if (!isValidEmail(email)) {
      if (statusEl) statusEl.hidden = true;
      showError(t("invalidEmail", "Please enter a valid email address."));
      return;
    }
    clearError();
    if (statusEl) statusEl.hidden = true;

    // Honeypot filled: silently confirm without contacting Brevo.
    if (honeypot && honeypot.value) {
      finish(lang);
      return;
    }

    if (localeInput && !localeInput.value) localeInput.value = lang || "en";
    var data = new FormData(form);
    if (emailInput) data.set("EMAIL", email);

    setSending(true);
    fetch(form.getAttribute("action"), { method: "POST", body: data, mode: "no-cors" })
      .then(function () {
        finish(lang);
        track(lang);
      })
      .catch(function () {
        // Network failure: restore the button so the visitor can try again.
        setSending(false);
      });
  });

  window.addEventListener("tecnotarot:langchange", function () {
    loadDict(pageLang()).then(function () {
      syncLanguage();
      if (errorEl && !errorEl.hidden) errorEl.textContent = t("invalidEmail", errorEl.textContent);
      if (statusEl && !statusEl.hidden && statusEl.textContent) {
        statusEl.textContent = t("success", statusEl.textContent);
      }
      if (submitting && buttonLabel) buttonLabel.textContent = t("sending", "Sending...");
    });
  });

  syncLanguage();
  loadDict("en").then(function (d) { enDict = d; return loadDict(pageLang()); }).then(syncLanguage);
  populateLanguages();
})();
