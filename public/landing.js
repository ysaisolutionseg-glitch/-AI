// Classic (non-module) script loaded at the end of <body> on per-client
// landing pages. The CTA button is earlier in the document, so it already
// exists at parse time. No inline event handlers: the CSP sets
// script-src-attr 'none', so the listener is attached here instead.
(function () {
  var button = document.getElementById("ysa-landing-open");
  if (!button) return;
  button.addEventListener("click", function () {
    var widget = window.YSAWidget;
    if (widget && widget.instance && typeof widget.instance.open === "function") {
      widget.instance.open();
    }
  });
})();
