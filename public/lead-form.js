/* YS Dalil — professional WhatsApp lead form, no backend storage or requests. */
(function (global) {
  "use strict";

  var BUSINESS_WHATSAPP_NUMBER = "201000703581";

  function clean(value) {
    return String(value == null ? "" : value).trim();
  }

  function buildWhatsAppUrl(input) {
    var values = input || {};
    var vertical = clean(values.vertical) || "غير محدد";
    var name = clean(values.name) || "غير محدد";
    var company = clean(values.company) || "غير محدد";
    var companyLabel = /^شركة(?:\s|$)/.test(company) ? company : "شركة " + company;
    var inquiries = clean(values.inquiries) || "غير محدد";
    var message = [
      "أهلًا YS Dalil، أنا " + name + " من " + companyLabel + ".",
      "عايز أطلب Demo في مجال " + vertical + ".",
      "عدد الاستفسارات الشهرية تقريبًا: " + inquiries + ".",
      "ممكن نحدد موعد مناسب؟",
    ].join("\n");
    return "https://wa.me/" + BUSINESS_WHATSAPP_NUMBER + "?text=" + encodeURIComponent(message);
  }

  function bind() {
    if (!global.document) return;
    global.document.addEventListener("submit", function (event) {
      var target = event.target;
      var form = target && typeof target.closest === "function"
        ? target.closest("form[data-ys-lead-form]")
        : target;
      if (!form || (form.tagName !== "FORM" && !form.values)) return;
      event.preventDefault();

      var data = new FormData(form);
      var values = {
        vertical: data.get("vertical"),
        name: data.get("name"),
        company: data.get("company"),
        inquiries: data.get("inquiries"),
      };
      var error = form.querySelector("[data-ys-form-error]");
      if (!clean(values.name) || !clean(values.company)) {
        if (error) error.textContent = "من فضلك اكتب الاسم والشركة عشان نجهز طلبك.";
        return;
      }

      if (error) error.textContent = "";
      var url = buildWhatsAppUrl(values);
      var opened = global.open(url, "_blank", "noopener,noreferrer");
      if (!opened) global.location.href = url;
    });
  }

  global.YSLeadForm = {
    buildWhatsAppUrl: buildWhatsAppUrl,
    bind: bind,
  };

  if (global.document && global.document.readyState === "loading") {
    global.document.addEventListener("DOMContentLoaded", bind);
  } else {
    bind();
  }
})(typeof window !== "undefined" ? window : globalThis);
