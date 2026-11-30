/* Điền thông tin chủ trang (từ js/config.js) vào trang chính sách / điều khoản. */
(function () {
  const cfg = window.VC_CONFIG || {};
  const owner = String(cfg.OWNER_NAME || "").trim();
  const email = String(cfg.CONTACT_EMAIL || "").trim();
  const region = String(cfg.DATA_REGION || "").trim() || "Singapore";

  document.querySelectorAll("[data-owner]").forEach((el) => {
    el.textContent = owner || "chủ trang Vocabulary Challenge";
  });
  document.querySelectorAll("[data-region]").forEach((el) => { el.textContent = region; });
  document.querySelectorAll("[data-contact]").forEach((el) => {
    el.textContent = "";
    if (email) {
      const a = document.createElement("a");
      a.href = "mailto:" + email; a.textContent = email;
      el.appendChild(a);
    } else {
      el.className += " missing";
      el.textContent = "(chủ trang chưa cập nhật email liên hệ)";
    }
  });

  // "Quay lại": về trang trước nếu cùng trang web, nếu không thì về trang chính
  const back = document.getElementById("back");
  if (back) back.addEventListener("click", (e) => {
    if (document.referrer && new URL(document.referrer).origin === location.origin && history.length > 1) {
      e.preventDefault(); history.back();
    }
  });
})();
