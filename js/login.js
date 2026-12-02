/* Login page: sign in, sign up, Google, forgot password and set a new password. */
(function () {
  const sb = window.VC_SUPABASE;
  const $ = (s) => document.querySelector(s);
  const appUrl = new URL("index.html", location.href).href;
  const loginUrl = new URL("login.html", location.href).href;
  let mode = "login";          // login | signup | forgot | reset
  let busy = false;
  let pwShown = false;
  const TERMS_VERSION = "2026-12-03";   // đổi khi cập nhật Điều khoản / Chính sách         // đang hiện mật khẩu thì không cần ô nhập lại

  if (!sb) { $("#setup").hidden = false; $("#auth").hidden = true; return; }
  if ((window.VC_CONFIG || {}).GOOGLE_LOGIN) { $("#or").hidden = false; $("#google").hidden = false; }

  const TEXT = {
    login:  { title: "Chào mừng trở lại!", sub: "Đăng nhập để học tiếp và giữ chuỗi ngày học của bạn.", btn: "Đăng nhập" },
    signup: { title: "Tạo tài khoản miễn phí", sub: "Chỉ mất 30 giây. Tiến độ của bạn được lưu trên mọi thiết bị.", btn: "Tạo tài khoản" },
    forgot: { title: "Quên mật khẩu", sub: "Nhập email của bạn, chúng tôi sẽ gửi đường link để đặt lại mật khẩu.", btn: "Gửi link đặt lại" },
    reset:  { title: "Đặt mật khẩu mới", sub: "Nhập mật khẩu mới cho tài khoản của bạn.", btn: "Lưu mật khẩu mới" }
  };

  function setMode(m) {
    mode = m;
    const t = TEXT[m];
    $("#form-title").textContent = t.title;
    $("#form-sub").textContent = t.sub;
    $("#submit").textContent = t.btn;
    $("#f-name").hidden = m !== "signup";
    $("#f-email").hidden = m === "reset";
    $("#f-password").hidden = m === "forgot";
    $("#f-password2").hidden = !(m === "signup" || m === "reset") || pwShown;
    $("#f-ref").hidden = m !== "signup";
    $("#f-agree").hidden = m !== "signup";
    $("#f-agree").classList.remove("miss");
    $("#pw-rules").hidden = !(m === "signup" || m === "reset");
    $("#pw-rules").classList.remove("miss");
    $("#password").placeholder = m === "login" ? "Mật khẩu của bạn" : "Ít nhất 8 ký tự";
    checkRules();
    $("#forgot-row").hidden = m !== "login";
    $(".tabs").hidden = m === "forgot" || m === "reset";
    const google = !!(window.VC_CONFIG || {}).GOOGLE_LOGIN && (m === "login" || m === "signup");
    $("#or").hidden = !google; $("#google").hidden = !google;
    $("#password").autocomplete = m === "login" ? "current-password" : "new-password";
    $("#tab-login").setAttribute("aria-selected", String(m === "login"));
    $("#tab-signup").setAttribute("aria-selected", String(m === "signup"));
    if (m === "forgot") {
      const back = document.createElement("button");
      back.type = "button"; back.className = "link"; back.id = "back"; back.textContent = "← Quay lại đăng nhập";
      if (!$("#back")) $("#form").appendChild(back);
    } else if ($("#back")) $("#back").remove();
    showMsg("");
  }

  // Quy tắc mật khẩu mạnh (khớp với cài đặt "Password requirements" của Supabase)
  const SYMBOLS = "!@#$%^&*()_+-=[]{};':\"|<>?,./`~";
  const RULES = {
    len:    (p) => p.length >= 8,
    upper:  (p) => /[A-Z]/.test(p),
    lower:  (p) => /[a-z]/.test(p),
    digit:  (p) => /[0-9]/.test(p),
    symbol: (p) => [...p].some((c) => SYMBOLS.includes(c))
  };
  const needStrong = () => mode === "signup" || mode === "reset";
  function checkRules() {
    const p = $("#password").value;
    let all = true;
    document.querySelectorAll("#pw-rules li").forEach((li) => {
      const ok = RULES[li.dataset.rule](p);
      li.classList.toggle("ok", ok); if (!ok) all = false;
    });
    if (all) $("#pw-rules").classList.remove("miss");
    return all;
  }

  function showMsg(text, ok) {
    const m = $("#msg");
    m.hidden = !text; m.textContent = text || ""; m.className = "msg" + (ok ? " ok" : "");
  }

  function friendly(err) {
    const s = String((err && err.message) || err || "");
    if (s === "REF_NOT_FOUND") return "Không tìm thấy mã giới thiệu này. Hãy kiểm tra lại, hoặc để trống ô này.";
    if (/invalid login credentials/i.test(s)) return "Email hoặc mật khẩu không đúng.";
    if (/email not confirmed/i.test(s)) return "Bạn chưa xác nhận email. Hãy mở hộp thư và bấm vào link xác nhận.";
    if (/already registered|already been registered|user already exists/i.test(s)) return "Email này đã có tài khoản. Hãy chuyển sang Đăng nhập.";
    if (/weak.?password|password should (be|contain)|pwned|leaked/i.test(s) || (err && err.code === "weak_password"))
      return /pwned|leaked/i.test(s) ? "Mật khẩu này đã từng bị lộ trên mạng. Hãy chọn mật khẩu khác." : "Mật khẩu chưa đủ mạnh: cần ít nhất 8 ký tự, có chữ hoa, chữ thường, số và ký tự đặc biệt.";
    const code = String((err && err.code) || "");
    const detail = "\n\nChi tiết kỹ thuật: " + s + (code ? " (" + code + ")" : "");
    const wait = s.match(/after (\d+) seconds?/i);
    if (wait)
      return "Vì lý do bảo mật, mỗi email chỉ được gửi lại sau một khoảng ngắn. Vui lòng đợi " + wait[1] + " giây rồi bấm lại." + detail;
    if (/email.*rate limit|over_email_send_rate_limit/i.test(s) || code === "over_email_send_rate_limit")
      return "Hệ thống đã gửi quá nhiều email xác nhận trong giờ qua nên tạm thời chưa tạo thêm tài khoản được. Vui lòng thử lại sau khoảng 1 giờ, hoặc báo cho chủ trang biết." + detail;
    if (/rate limit|too many/i.test(s)) return "Bạn thao tác quá nhanh. Vui lòng đợi một lát rồi thử lại.";
    if (/error sending .*email|sending (confirmation|recovery|magic link) email/i.test(s))
      return "Hệ thống chưa gửi được email (lỗi cấu hình gửi thư của trang). Vui lòng thử lại sau hoặc báo cho chủ trang biết." + detail;
    if (/invalid.*email|email.*invalid/i.test(s)) return "Địa chỉ email không hợp lệ.";
    if (/session missing|expired|invalid.*token|otp/i.test(s)) return "Link đặt lại mật khẩu đã hết hạn. Hãy bấm Quên mật khẩu để nhận link mới.";
    if (/network|fetch/i.test(s)) return "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";
    return "Có lỗi xảy ra: " + s;
  }

  // "nhân-ab12 cd34", "NHANAB12CD34" → "NHAN-AB12CD34"; "" khi bỏ trống; null khi sai dạng
  function normRef(v) {
    let c = String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "D")
      .toUpperCase().replace(/[\s_]/g, "");
    if (!c) return "";
    if (/^[A-Z]{1,10}[A-Z0-9]{8}$/.test(c) && !c.includes("-")) c = c.slice(0, -8) + "-" + c.slice(-8);
    return /^[A-Z]{1,10}-[A-Z0-9]{8}$/.test(c) ? c : null;
  }

  async function submit(e) {
    e.preventDefault();
    if (busy) return;
    const email = $("#email").value.trim(), pw = $("#password").value, pw2 = $("#password2").value, name = $("#name").value.trim();
    if (mode !== "reset" && !/^\S+@\S+\.\S+$/.test(email)) return showMsg("Vui lòng nhập email hợp lệ.");
    if (mode === "login" && !pw) return showMsg("Vui lòng nhập mật khẩu.");
    if (needStrong() && !checkRules()) {
      $("#pw-rules").classList.add("miss");
      return showMsg("Mật khẩu chưa đủ mạnh. Hãy bổ sung các mục đang báo đỏ trong danh sách bên dưới ô mật khẩu.");
    }
    if ((mode === "signup" || mode === "reset") && !pwShown && pw !== pw2) return showMsg("Hai mật khẩu chưa khớp nhau.");
    if (mode === "signup" && !name) return showMsg("Vui lòng nhập tên hiển thị.");
    if (mode === "signup" && !$("#agree").checked) {
      $("#f-agree").classList.add("miss");
      return showMsg("Vui lòng đọc và tích ô đồng ý với Điều khoản sử dụng và Chính sách quyền riêng tư để tạo tài khoản.");
    }
    const ref = mode === "signup" ? normRef($("#ref").value) : "";
    if (ref === null) return showMsg("Mã giới thiệu có dạng TÊN-8 ký tự, ví dụ NHAN-AB12CD34. Bạn có thể để trống ô này.");

    busy = true; $("#submit").disabled = true; showMsg("");
    try {
      if (mode === "login") {
        const { error } = await sb.auth.signInWithPassword({ email, password: pw });
        if (error) throw error;
        location.replace(appUrl);
      } else if (mode === "signup") {
        if (ref) {
          const { data: found, error: refErr } = await sb.rpc("ref_code_exists", { code: ref });
          // Nếu máy chủ chưa có hàm kiểm tra (chưa chạy schema mới) thì bỏ qua bước kiểm tra
          if (!refErr && found === false) throw new Error("REF_NOT_FOUND");
          $("#ref").value = ref;
        }
        // Lưu thời điểm đồng ý làm bằng chứng (theo Luật Bảo vệ dữ liệu cá nhân)
        const meta = { full_name: name.slice(0, 40), terms_accepted_at: new Date().toISOString(), terms_version: TERMS_VERSION };
        if (ref) meta.ref_code = ref;
        const { data, error } = await sb.auth.signUp({ email, password: pw, options: { data: meta, emailRedirectTo: appUrl } });
        if (error) throw error;
        if (data.session) location.replace(appUrl);
        else showMsg("Đã tạo tài khoản! Hãy mở email " + email + " và bấm vào link xác nhận, rồi quay lại đăng nhập.", true);
      } else if (mode === "forgot") {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: loginUrl + "?reset=1" });
        if (error) throw error;
        showMsg("Nếu email này đã có tài khoản, bạn sẽ nhận được link đặt lại mật khẩu trong vài phút.", true);
      } else if (mode === "reset") {
        const { error } = await sb.auth.updateUser({ password: pw });
        if (error) throw error;
        showMsg("Đã đổi mật khẩu. Đang chuyển vào ứng dụng…", true);
        setTimeout(() => location.replace(appUrl), 900);
      }
    } catch (err) { showMsg(friendly(err)); }
    finally { busy = false; $("#submit").disabled = false; }
  }

  document.addEventListener("click", (e) => {
    const tab = e.target.closest("[data-mode]"); if (tab) { setMode(tab.dataset.mode); return; }
    if (e.target.closest("#forgot")) { setMode("forgot"); return; }
    if (e.target.closest("#back")) { setMode("login"); return; }
    if (e.target.closest("#eye")) {
      const p = $("#password"), show = p.type === "password";
      p.type = show ? "text" : "password"; pwShown = show;
      $("#f-password2").hidden = !(mode === "signup" || mode === "reset") || show; $("#eye").textContent = show ? "Ẩn" : "Hiện";
      $("#eye").setAttribute("aria-label", show ? "Ẩn mật khẩu" : "Hiện mật khẩu");
      return;
    }
    if (e.target.closest("#google")) {
      if (mode === "signup" && !$("#agree").checked) {
        $("#f-agree").classList.add("miss");
        showMsg("Vui lòng tích ô đồng ý với Điều khoản sử dụng và Chính sách quyền riêng tư trước khi đăng ký bằng Google.");
        return;
      }
      sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: appUrl } })
        .then(({ error }) => { if (error) showMsg(friendly(error)); });
    }
  });
  $("#form").addEventListener("submit", submit);
  $("#password").addEventListener("input", checkRules);
  $("#agree").addEventListener("change", () => { if ($("#agree").checked) { $("#f-agree").classList.remove("miss"); if (/Điều khoản/.test($("#msg").textContent)) showMsg(""); } });

  // A password-reset link lands here with a recovery session.
  sb.auth.onAuthStateChange((event) => { if (event === "PASSWORD_RECOVERY") setMode("reset"); });
  const recovering = /type=recovery/.test(location.hash) || /reset=1|type=recovery/.test(location.search);
  if (recovering) setMode("reset");
  else {
    // Link mời: login.html?ref=NHAN-XXXXXXXX mở sẵn form đăng ký và điền mã
    const invite = normRef(new URLSearchParams(location.search).get("ref"));
    setMode(invite || /signup/.test(location.hash) ? "signup" : "login");
    if (invite) $("#ref").value = invite;
    // Link "Tắt email nhắc học" trong email nhắc học: login.html?unsub=<mã>
    const unsub = new URLSearchParams(location.search).get("unsub");
    if (unsub && /^[0-9a-f-]{36}$/i.test(unsub)) {
      sb.rpc("reminder_unsubscribe", { tok: unsub }).then(({ data, error }) => {
        if (error) showMsg("Chưa tắt được email nhắc học. Hãy đăng nhập và tắt trong mục Nhắc học hằng ngày.");
        else showMsg(data ? "Đã tắt email nhắc học. Bạn có thể bật lại bất cứ lúc nào trong mục Nhắc học hằng ngày." : "Link này không còn hiệu lực. Bạn có thể đổi cài đặt trong mục Nhắc học hằng ngày sau khi đăng nhập.", !!data);
      });
    }
    if (/deleted=1/.test(location.search)) showMsg("Tài khoản của bạn và toàn bộ dữ liệu học đã được xóa. Cảm ơn bạn đã học cùng Vocabulary Challenge!", true);
    sb.auth.getSession().then(({ data }) => { if (data.session) location.replace(appUrl); });
  }
})();
