/* Trang quản trị. Mọi thao tác đi qua các hàm admin_* trên máy chủ;
   máy chủ tự kiểm tra quyền, nên trang này chỉ là giao diện. */
(function () {
  const SB = window.VC_SUPABASE;
  const $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const PAGE = 25;
  let ME = null, tab = "overview", page = 0, query = "", users = [], total = 0, openId = null, searchTimer = null;

  /* ---------- tiện ích ---------- */
  const fmtNum = (n) => Number(n || 0).toLocaleString("vi-VN");
  function fmtDate(t, withTime) {
    if (!t) return "—";
    const d = new Date(t);
    return withTime
      ? d.toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
      : d.toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" });
  }
  function ago(t) {
    if (!t) return "chưa có";
    const s = (Date.now() - new Date(t).getTime()) / 1000;
    if (s < 60) return "vừa xong";
    if (s < 3600) return Math.floor(s / 60) + " phút trước";
    if (s < 86400) return Math.floor(s / 3600) + " giờ trước";
    if (s < 86400 * 30) return Math.floor(s / 86400) + " ngày trước";
    return fmtDate(t);
  }
  const initial = (u) => esc(((u.display_name || u.email || "?").trim()[0] || "?").toUpperCase());
  const avatar = (u) => u.avatar_url ? `<img class="av" src="${esc(u.avatar_url)}" alt="">` : `<span class="av" aria-hidden="true">${initial(u)}</span>`;
  const isBanned = (u) => u.banned_until && new Date(u.banned_until) > new Date();
  function tags(u) {
    return [
      u.id === ME.id ? '<span class="tag me">Bạn</span>' : "",
      u.is_admin ? '<span class="tag admin">Admin</span>' : "",
      !u.email_confirmed_at ? '<span class="tag unconf">Chưa xác nhận</span>' : "",
      isBanned(u) ? '<span class="tag ban">Đã khóa</span>' : ""
    ].join("");
  }
  function errText(e) {
    const m = String((e && e.message) || e || "");
    if (/could not find the function|PGRST202|schema cache/i.test(m + (e && e.code))) return "Máy chủ chưa có chức năng này. Hãy chạy lại tệp supabase/schema.sql trong Supabase.";
    if (/fetch|network/i.test(m)) return "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";
    return m || "Có lỗi xảy ra.";
  }
  let toastTimer = null;
  function toast(text, bad) {
    const t = $("#toast"); t.textContent = text; t.className = "toast" + (bad ? " err" : ""); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 3200);
  }
  function showState(title, text, link) {
    $("#app").hidden = true;
    $("#state").innerHTML = `<h1>${esc(title)}</h1><p>${text}</p>${link || ""}`;
    $("#state").hidden = false;
  }

  /* ---------- khởi động ---------- */
  async function boot() {
    if (!SB) return showState("Chưa kết nối máy chủ", "Hãy điền thông tin Supabase trong <b>js/config.js</b>.");
    const { data: { session } } = await SB.auth.getSession();
    if (!session) { location.replace("login.html"); return; }
    ME = { id: session.user.id, email: session.user.email || "" };
    $("#who").textContent = ME.email;
    const { data: ok, error } = await SB.rpc("is_admin");
    if (error) return showState("Chưa bật chức năng quản trị", esc(errText(error)), '<a class="btn" href="index.html">← Về trang học</a>');
    if (!ok) return showState("Bạn không có quyền truy cập", "Trang này chỉ dành cho quản trị viên. Nếu bạn là chủ trang, hãy cấp quyền admin cho tài khoản của mình theo hướng dẫn trong README.", '<a class="btn" href="index.html">← Về trang học</a>');
    $("#state").hidden = true; $("#app").hidden = false;
    const start = (location.hash || "").slice(1);
    setTab(["overview", "users", "announce", "log"].includes(start) ? start : "overview");
  }

  function setTab(t) {
    tab = t;
    document.querySelectorAll(".tabs [data-tab]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === t)));
    document.querySelectorAll(".view").forEach((v) => { v.hidden = v.id !== "tab-" + t; });
    history.replaceState(null, "", "#" + t);
    if (t === "overview") loadOverview();
    else if (t === "users") loadUsers();
    else if (t === "announce") loadAnnouncement();
    else if (t === "log") loadLog();
  }

  /* ---------- tổng quan ---------- */
  async function loadOverview() {
    $("#tiles").innerHTML = '<div class="tile"><span>Đang tải…</span></div>';
    const { data: s, error } = await SB.rpc("admin_stats");
    if (error) { $("#tiles").innerHTML = `<div class="tile bad"><span>${esc(errText(error))}</span></div>`; return; }
    const tile = (n, label, sub, cls) => `<div class="tile ${cls || ""}"><b>${fmtNum(n)}</b><span>${label}</span>${sub ? `<small>${sub}</small>` : ""}</div>`;
    $("#tiles").innerHTML = [
      tile(s.users_total, "Người dùng", `+${fmtNum(s.users_new_7d)} trong 7 ngày · +${fmtNum(s.users_new_30d)} trong 30 ngày`),
      tile(s.active_today, "Học hôm nay", `${fmtNum(s.active_7d)} người học trong 7 ngày`),
      tile(s.words_total, "Lượt từ đã học", `${fmtNum(s.lessons_total)} bài đã hoàn thành`),
      tile(s.admins, "Quản trị viên"),
      tile(s.unconfirmed, "Chưa xác nhận email", s.unconfirmed ? "Có thể xác nhận thủ công ở mục Người dùng" : "", s.unconfirmed ? "warn" : ""),
      tile(s.banned, "Tài khoản bị khóa", "", s.banned ? "bad" : "")
    ].join("");
    const refs = s.top_referrers || [];
    $("#refs").innerHTML = refs.length
      ? refs.map((r, i) => `<li><span class="muted">${i + 1}.</span><b>${esc(r.name || "(chưa đặt tên)")}</b><code>${esc(r.ref_code || "")}</code><span class="n">${fmtNum(r.n)} người</span></li>`).join("")
      : '<li class="muted">Chưa có ai đăng ký bằng mã giới thiệu.</li>';
  }

  /* ---------- người dùng ---------- */
  async function loadUsers() {
    const list = $("#ulist");
    if (!users.length) list.innerHTML = '<div class="empty">Đang tải…</div>';
    const { data, error } = await SB.rpc("admin_list_users", { q: query, lim: PAGE, off: page * PAGE });
    if (error) { list.innerHTML = `<div class="empty">${esc(errText(error))}</div>`; return; }
    users = data || []; total = users.length ? Number(users[0].total) : 0;
    if (!users.length && page > 0) { page = 0; return loadUsers(); }
    renderUsers();
    if (openId) { const u = users.find((x) => x.id === openId); if (u) renderDrawer(u); }
  }
  function renderUsers() {
    $("#count").textContent = query ? `${fmtNum(total)} kết quả` : `${fmtNum(total)} người dùng`;
    const head = `<div class="urow hd" role="row"><span>Người dùng</span><span class="cells"><span>Đăng ký</span><span>Học gần nhất</span><span class="num">Từ đã học</span><span class="num">Chuỗi</span></span><span></span></div>`;
    $("#ulist").innerHTML = users.length ? head + users.map((u) => `
      <div class="urow" role="row">
        <div class="user">${avatar(u)}<div><b>${esc(u.display_name || "(chưa đặt tên)")}</b><small>${esc(u.email)}</small><div class="tags">${tags(u)}</div></div></div>
        <span class="cells">
          <span><span class="cell-l">Đăng ký: </span>${fmtDate(u.created_at)}</span>
          <span><span class="cell-l">Học: </span>${ago(u.last_active)}</span>
          <span class="num"><span class="cell-l">Từ: </span>${fmtNum(u.learned)}</span>
          <span class="num"><span class="cell-l">Chuỗi: </span>${fmtNum(u.streak_n)}</span>
        </span>
        <button class="btn sm" data-open="${esc(u.id)}">Quản lý</button>
      </div>`).join("")
      : `<div class="empty">${query ? "Không tìm thấy người dùng phù hợp." : "Chưa có người dùng nào."}</div>`;
    const pages = Math.max(1, Math.ceil(total / PAGE));
    $("#pager").innerHTML = pages > 1
      ? `<button class="btn sm" data-page="-1" ${page === 0 ? "disabled" : ""}>← Trước</button><span>Trang ${page + 1} / ${pages}</span><button class="btn sm" data-page="1" ${page >= pages - 1 ? "disabled" : ""}>Sau →</button>`
      : "";
  }

  /* ---------- ngăn chi tiết ---------- */
  function openDrawer(id) {
    const u = users.find((x) => x.id === id); if (!u) return;
    openId = id; renderDrawer(u);
    $("#drawer").hidden = false; document.body.style.overflow = "hidden";
    $("#drawer .d-close").focus();
  }
  function closeDrawer() { openId = null; $("#drawer").hidden = true; document.body.style.overflow = ""; }
  function renderDrawer(u) {
    const self = u.id === ME.id, banned = isBanned(u);
    $("#drawer-in").innerHTML = `
      <div class="d-head">${avatar(u)}<div><h2 id="d-name">${esc(u.display_name || "(chưa đặt tên)")}</h2><small>${esc(u.email)}</small><div class="tags">${tags(u)}</div></div>
        <button class="d-close" data-act="close" aria-label="Đóng">✕</button></div>
      <dl class="facts">
        <dt>Đăng ký</dt><dd>${fmtDate(u.created_at, true)}</dd>
        <dt>Đăng nhập gần nhất</dt><dd>${u.last_sign_in_at ? fmtDate(u.last_sign_in_at, true) : "chưa đăng nhập"}</dd>
        <dt>Học gần nhất</dt><dd>${ago(u.last_active)}</dd>
        <dt>Email</dt><dd>${u.email_confirmed_at ? "Đã xác nhận " + fmtDate(u.email_confirmed_at) : "Chưa xác nhận"}</dd>
        <dt>Tiến độ</dt><dd>${fmtNum(u.learned)} từ · ${fmtNum(u.strong)} nhớ chắc · ${fmtNum(u.lessons)} bài · chuỗi ${fmtNum(u.streak_n)} ngày</dd>
        <dt>Mã giới thiệu</dt><dd>${u.ref_code ? `<span class="code">${esc(u.ref_code)}</span>` : "—"}</dd>
        <dt>Người giới thiệu</dt><dd>${esc(u.referred_by_name || "—")}</dd>
        <dt>Đã giới thiệu</dt><dd>${fmtNum(u.referrals)} người</dd>
      </dl>

      <div class="d-sec"><h3>Tên hiển thị</h3>
        <p>Đổi khi tên thô tục, mạo danh hoặc vi phạm điều khoản.</p>
        <div class="d-row"><input id="d-newname" maxlength="40" value="${esc(u.display_name || "")}" aria-label="Tên hiển thị mới"><button class="btn sm" data-do="rename">Lưu tên</button></div></div>

      <div class="d-sec"><h3>Tài khoản</h3>
        <div class="d-acts">
          ${!u.email_confirmed_at ? '<button class="btn sm" data-do="confirm">Xác nhận email thủ công</button>' : ""}
          <button class="btn sm" data-do="reset" data-confirm="Bấm lần nữa để xóa điểm">Xóa điểm xếp hạng</button>
          ${self ? "" : u.is_admin
            ? '<button class="btn sm" data-do="unadmin" data-confirm="Bấm lần nữa để gỡ quyền">Gỡ quyền admin</button>'
            : (banned ? "" : '<button class="btn sm" data-do="admin" data-confirm="Bấm lần nữa để cấp quyền">Cấp quyền admin</button>')}
        </div>
        <p>"Xóa điểm xếp hạng" đưa điểm về 0 khi nghi gian lận. Điểm thật sẽ được tính lại từ tiến độ học ở lần học sau.</p></div>

      ${self ? '<div class="d-sec"><p>Đây là tài khoản của bạn. Để tránh tự khóa mình, các thao tác khóa, gỡ quyền và xóa không áp dụng cho chính bạn.</p></div>' : `
      <div class="d-sec danger-zone"><h3>Vùng nguy hiểm</h3>
        <div class="d-acts">
          ${banned ? '<button class="btn sm" data-do="unban">Mở khóa tài khoản</button>'
                   : `<button class="btn sm danger" data-do="ban" data-confirm="Bấm lần nữa để khóa" ${u.is_admin ? "disabled title=\"Gỡ quyền admin trước\"" : ""}>Khóa tài khoản</button>`}
          <button class="btn sm danger" data-do="delete" ${u.is_admin ? "disabled title=\"Gỡ quyền admin trước\"" : ""}>Xóa tài khoản…</button>
        </div>
        <p>Người bị khóa không đăng nhập được nữa (phiên đang mở sẽ hết hạn trong khoảng 1 giờ). Xóa tài khoản sẽ xóa vĩnh viễn toàn bộ dữ liệu của người này.</p>
        <div id="d-del" hidden>
          <label class="fld" for="d-delin">Gõ email <b>${esc(u.email)}</b> để xác nhận xóa</label>
          <div class="d-row"><input id="d-delin" autocomplete="off" spellcheck="false"><button class="btn sm solid-danger" data-do="delete-go" disabled>Xóa vĩnh viễn</button></div>
        </div>
      </div>`}
      <p class="d-msg" id="d-msg" role="status"></p>`;
  }

  const ACTIONS = {
    rename:   (u) => ["admin_set_name", { target: u.id, new_name: $("#d-newname").value }, "Đã đổi tên."],
    confirm:  (u) => ["admin_confirm_email", { target: u.id }, "Đã xác nhận email."],
    reset:    (u) => ["admin_reset_stats", { target: u.id }, "Đã đưa điểm xếp hạng về 0."],
    admin:    (u) => ["admin_set_admin", { target: u.id, make: true }, "Đã cấp quyền admin."],
    unadmin:  (u) => ["admin_set_admin", { target: u.id, make: false }, "Đã gỡ quyền admin."],
    ban:      (u) => ["admin_set_banned", { target: u.id, banned: true }, "Đã khóa tài khoản."],
    unban:    (u) => ["admin_set_banned", { target: u.id, banned: false }, "Đã mở khóa tài khoản."],
    "delete-go": (u) => ["admin_delete_user", { target: u.id }, "Đã xóa tài khoản " + u.email + "."]
  };
  async function doAction(btn) {
    const kind = btn.dataset.do, u = users.find((x) => x.id === openId); if (!u) return;
    if (kind === "delete") { const box = $("#d-del"); box.hidden = !box.hidden; if (!box.hidden) $("#d-delin").focus(); return; }
    // thao tác quan trọng: bấm 2 lần để chắc chắn
    if (btn.dataset.confirm && !btn.classList.contains("armed")) {
      btn.dataset.label = btn.textContent; btn.textContent = btn.dataset.confirm; btn.classList.add("armed");
      setTimeout(() => { if (btn.isConnected && btn.classList.contains("armed")) { btn.classList.remove("armed"); btn.textContent = btn.dataset.label; } }, 4000);
      return;
    }
    const [fn, args, okText] = ACTIONS[kind](u);
    const msg = $("#d-msg"); msg.className = "d-msg"; msg.textContent = "Đang xử lý…";
    document.querySelectorAll("#drawer-in button[data-do]").forEach((b) => { b.disabled = true; });
    const { error } = await SB.rpc(fn, args);
    if (error) {
      renderDrawer(u); const m = $("#d-msg"); m.className = "d-msg err"; m.textContent = errText(error); return;
    }
    toast(okText);
    if (kind === "delete-go") { closeDrawer(); }
    await loadUsers();
    const m = $("#d-msg"); if (m && openId) { m.className = "d-msg ok"; m.textContent = okText; }
  }

  /* ---------- thông báo ---------- */
  async function loadAnnouncement() {
    const { data, error } = await SB.from("site_settings").select("value").eq("key", "announcement").maybeSingle();
    if (error) { $("#ann-msg").className = "msg err"; $("#ann-msg").textContent = errText(error); }
    const v = (data && data.value) || {};
    $("#ann-text").value = v.text || ""; $("#ann-tone").value = v.tone || "info"; $("#ann-on").checked = !!v.enabled;
    previewAnn();
  }
  function previewAnn() {
    const text = $("#ann-text").value.trim(), tone = $("#ann-tone").value, on = $("#ann-on").checked;
    $("#ann-len").textContent = $("#ann-text").value.length + "/500";
    $("#ann-preview").innerHTML = text
      ? `<div class="ann ${esc(tone)}${on ? "" : " off"}"><p>${esc(text)}</p><span aria-hidden="true">✕</span></div>${on ? "" : '<p class="hint">Đang tắt: người học sẽ không thấy thông báo này.</p>'}`
      : '<p class="hint">Chưa có nội dung.</p>';
  }
  async function saveAnn() {
    const btn = $("#ann-save"), msg = $("#ann-msg");
    btn.disabled = true; msg.className = "msg"; msg.textContent = "Đang lưu…";
    const { error } = await SB.rpc("admin_set_announcement", { msg: $("#ann-text").value, enabled: $("#ann-on").checked, tone: $("#ann-tone").value });
    btn.disabled = false;
    if (error) { msg.className = "msg err"; msg.textContent = errText(error); return; }
    msg.className = "msg ok"; msg.textContent = $("#ann-on").checked ? "Đã lưu. Người học sẽ thấy thông báo khi mở trang." : "Đã lưu. Thông báo đang tắt.";
  }

  /* ---------- nhật ký ---------- */
  const ACTION_LABEL = {
    confirm_email: "xác nhận email cho", ban: "khóa tài khoản", unban: "mở khóa tài khoản", rename: "đổi tên",
    reset_stats: "xóa điểm xếp hạng của", grant_admin: "cấp quyền admin cho", revoke_admin: "gỡ quyền admin của",
    delete_user: "xóa tài khoản", announcement: "cập nhật thông báo"
  };
  async function loadLog() {
    const el = $("#log"); el.innerHTML = '<li class="muted">Đang tải…</li>';
    const { data, error } = await SB.rpc("admin_recent_log", { lim: 100 });
    if (error) { el.innerHTML = `<li class="muted">${esc(errText(error))}</li>`; return; }
    el.innerHTML = (data || []).length ? data.map((r) => {
      const d = r.detail || {};
      let det = "";
      if (r.action === "rename") det = `“${esc(d.from || "")}” → “${esc(d.to || "")}”`;
      else if (r.action === "announcement") det = d.enabled ? `Bật: “${esc(d.text || "")}”` : "Tắt thông báo";
      else if (r.action === "delete_user" && d.name) det = `Tên: ${esc(d.name)}`;
      return `<li><time datetime="${esc(r.created_at)}">${fmtDate(r.created_at, true)}</time>
        <span><b>${esc(r.admin_email || "(admin đã xóa)")}</b> ${ACTION_LABEL[r.action] || esc(r.action)} ${r.target_email ? `<b>${esc(r.target_email)}</b>` : ""}</span>
        ${det ? `<span class="det">${det}</span>` : ""}</li>`;
    }).join("") : '<li class="muted">Chưa có thao tác nào.</li>';
  }

  /* ---------- sự kiện ---------- */
  document.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tab]"); if (t) { setTab(t.dataset.tab); return; }
    const o = e.target.closest("[data-open]"); if (o) { openDrawer(o.dataset.open); return; }
    const p = e.target.closest("[data-page]"); if (p) { page += Number(p.dataset.page); loadUsers(); window.scrollTo({ top: 0 }); return; }
    if (e.target.closest('[data-act="close"]')) { closeDrawer(); return; }
    const d = e.target.closest("[data-do]"); if (d && !d.disabled) { doAction(d); return; }
    if (e.target.closest("#ann-save")) saveAnn();
  });
  document.addEventListener("input", (e) => {
    if (e.target.id === "q") {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { query = e.target.value.trim(); page = 0; loadUsers(); }, 300);
    } else if (e.target.id === "d-delin") {
      const u = users.find((x) => x.id === openId);
      $('[data-do="delete-go"]').disabled = !u || e.target.value.trim().toLowerCase() !== String(u.email).toLowerCase();
    } else if (/^ann-/.test(e.target.id)) previewAnn();
  });
  document.addEventListener("change", (e) => { if (/^ann-/.test(e.target.id)) previewAnn(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("#drawer").hidden) closeDrawer();
    if (e.key === "Enter" && e.target.id === "d-newname") { const b = $('[data-do="rename"]'); if (b) b.click(); }
  });

  boot().catch((e) => showState("Không tải được trang quản trị", esc(errText(e))));
})();
