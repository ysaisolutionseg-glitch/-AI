/* YS Aqar — hero conversation preview: open/close behaviour and its accessible label.
   The preview is an illustration of the product's conversation, not a live chat. */
(function (global) {
  "use strict";

  var COLLAPSE_KEY = "aqar.preview.collapse";
  var EXPAND_KEY = "aqar.preview.expand";
  var MOBILE_QUERY = "(max-width: 640px)";

  function getLanguage() {
    var doc = global.document;
    return doc && doc.documentElement && doc.documentElement.lang === "en" ? "en" : "ar";
  }

  function translation(key) {
    var dictionary = global.ysSiteTranslations;
    if (!dictionary) return "";
    var language = getLanguage();
    var values = dictionary[language] || dictionary.ar;
    return (values && values[key]) || "";
  }

  function isMobile() {
    return !!(global.matchMedia && global.matchMedia(MOBILE_QUERY).matches);
  }

  function init() {
    var doc = global.document;
    if (!doc) return false;

    var preview = doc.querySelector("[data-preview]");
    if (!preview) return false;
    var toggle = preview.querySelector(".preview-toggle");
    var body = doc.getElementById("preview-body");
    if (!toggle || !body) return false;

    var expanded = true;

    function applyLabel() {
      var label = translation(expanded ? COLLAPSE_KEY : EXPAND_KEY);
      if (label) toggle.setAttribute("aria-label", label);
    }

    function applyState() {
      toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
      if (expanded) {
        body.removeAttribute("hidden");
      } else {
        body.setAttribute("hidden", "hidden");
      }
      applyLabel();
    }

    // The script is the last element in <body>, so the preview is already
    // parsed here — the mobile default lands before the first paint.
    expanded = !isMobile();
    applyState();

    toggle.addEventListener("click", function () {
      expanded = !expanded;
      applyState();
    });

    doc.addEventListener("ys:languagechange", applyLabel);
    return true;
  }

  if (!init() && global.document && global.document.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", init);
  }
})(window);
