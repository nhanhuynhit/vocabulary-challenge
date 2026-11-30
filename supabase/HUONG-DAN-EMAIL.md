# Cấu hình gửi email riêng bằng Resend

Mặc định, Supabase gửi email bằng máy chủ dùng chung và chỉ được **vài email mỗi giờ**. Khi hết lượt, người đăng ký sẽ thấy lỗi "Hệ thống đã gửi quá nhiều email xác nhận". Nối Supabase với **Resend** sẽ hết giới hạn này. Gói miễn phí của Resend đủ cho vài nghìn email mỗi tháng (xem giới hạn hiện hành trên trang Resend).

Tổng thời gian: khoảng 20–30 phút, cộng thời gian chờ DNS cập nhật.

---

## Bước 0. Chuẩn bị tên miền riêng

Resend chỉ gửi thư từ tên miền bạn sở hữu. Địa chỉ `vocabulary-challenges.netlify.app` **không dùng được**.

- Nếu chưa có tên miền, hãy mua một cái (ví dụ `.com`, `.vn`, `.io.vn`) ở nhà đăng ký tên miền bất kỳ: Mắt Bão, P.A Việt Nam, Tenten, Cloudflare, Namecheap...
- Bạn cần vào được trang **quản lý DNS** của tên miền, vì ở bước 1 phải thêm vài bản ghi.

Trong hướng dẫn này, giả sử tên miền là `tenmien.vn`. Hãy thay bằng tên miền thật của bạn.

## Bước 1. Tạo tài khoản Resend và xác minh tên miền

1. Vào https://resend.com, đăng ký tài khoản.
2. Mở mục **Domains → Add Domain**.
   - Nhập `tenmien.vn`. Hoặc nhập một tên miền con riêng cho việc gửi thư, ví dụ `mail.tenmien.vn`, để không ảnh hưởng email công việc nếu bạn đang dùng tên miền đó cho Gmail hay Outlook.
   - Region: chọn vùng gần nhất. Nếu có **Tokyo (ap-northeast-1)** thì chọn vùng này.
3. Resend hiện ra một danh sách bản ghi DNS, gồm vài bản ghi **TXT** (SPF, DKIM) và một bản ghi **MX**.
4. Mở trang quản lý DNS của tên miền và thêm **đúng từng bản ghi** mà Resend hiển thị. Chép chính xác cột **Name/Host** và **Value**.
   - Một số trang DNS tự thêm tên miền vào cuối ô Name. Ví dụ Resend ghi `resend._domainkey`, thì bạn chỉ nhập `resend._domainkey`, không nhập `resend._domainkey.tenmien.vn`.
5. Quay lại Resend, bấm **Verify DNS Records**. Thường mất vài phút, có khi tới vài giờ. Khi trạng thái chuyển sang **Verified** là xong.

*Nên thêm (tăng khả năng thư vào hộp thư chính, không rơi vào Spam):* tạo bản ghi **TXT** tên `_dmarc` với giá trị `v=DMARC1; p=none;`.

## Bước 2. Tạo API key

1. Trong Resend, mở **API Keys → Create API Key**.
2. Tên: `supabase`. Quyền (Permission): **Sending access**. Domain: chọn tên miền vừa xác minh.
3. Bấm tạo, rồi **sao chép khóa ngay**. Khóa có dạng `re_...` và chỉ hiện một lần.

> ⚠️ Khóa này là mật khẩu gửi thư. **Chỉ dán vào Supabase.** Không gửi qua chat, không đưa vào code hay GitHub.

## Bước 3. Nối Supabase với Resend

Vào Supabase → **Authentication → Emails → SMTP Settings**. Tùy phiên bản giao diện, mục này cũng có thể nằm ở **Project Settings → Authentication**. Bật **Enable Custom SMTP** rồi điền:

| Ô | Giá trị |
|---|---|
| Sender email | `no-reply@tenmien.vn` (hoặc `no-reply@mail.tenmien.vn` nếu bạn xác minh tên miền con) |
| Sender name | `Vocabulary Challenge` |
| Host | `smtp.resend.com` |
| Port | `465` |
| Username | `resend` |
| Password | khóa `re_...` ở bước 2 |

Bấm **Save**.

### Nếu dùng Brevo thay cho Resend

1. **Xác thực người gửi:** Brevo → **Senders, Domains & Dedicated IPs**.
   - Tab **Domains:** thêm tên miền và thêm các bản ghi DNS (Brevo code, DKIM, DMARC) cho đến khi báo **Authenticated**.
   - Không nên dùng địa chỉ Gmail hay Yahoo làm người gửi. Các hộp thư lớn hay chặn hoặc đẩy vào Spam vì thư không thật sự đi từ máy chủ của Gmail.
2. **Lấy khóa SMTP:** Brevo → **SMTP & API** → tab **SMTP** → **Generate a new SMTP key**. Khóa có dạng `xsmtpsib-...`. Đây là **SMTP key**, không phải API key `xkeysib-...`.
3. Điền vào Supabase:

| Ô | Giá trị |
|---|---|
| Sender email | địa chỉ thuộc tên miền đã xác thực, ví dụ `no-reply@tenmien.vn` |
| Sender name | `Vocabulary Challenge` |
| Host | `smtp-relay.brevo.com` |
| Port | `587` |
| Username | **Login** hiện ở tab SMTP của Brevo, thường có dạng `xxxxxx@smtp-brevo.com` |
| Password | SMTP key `xsmtpsib-...` |

Gói miễn phí của Brevo giới hạn số email mỗi ngày (khoảng 300, xem con số hiện hành trên trang Brevo). Xem thư đã gửi ở Brevo → **Transactional → Logs**. Lần đầu dùng SMTP, tài khoản Brevo mới đôi khi phải chờ Brevo duyệt.

## Bước 4. Nới giới hạn gửi email

Vào **Authentication → Rate Limits**. Ở mục **Rate limit for sending emails**, tăng lên khoảng `100` email/giờ (hoặc theo nhu cầu), rồi bấm **Save**.

Mục này chỉ chỉnh được sau khi đã bật SMTP riêng ở bước 3.

## Bước 5. Đổi nội dung email sang tiếng Việt

Vào **Authentication → Emails → Templates**. Với mỗi mẫu dưới đây, sửa **Subject** và dán toàn bộ nội dung file tương ứng vào ô **Message body** (chuyển sang chế độ chỉnh sửa mã HTML nếu có):

| Mẫu trong Supabase | Subject | File |
|---|---|---|
| **Confirm signup** | `Xác nhận email · Vocabulary Challenge` | `email-templates/confirm-signup.html` |
| **Reset Password** | `Đặt lại mật khẩu · Vocabulary Challenge` | `email-templates/reset-password.html` |
| **Change Email Address** | `Xác nhận đổi email · Vocabulary Challenge` | `email-templates/change-email.html` |

Các chỗ như `{{ .ConfirmationURL }}` và `{{ .Email }}` là biến của Supabase, **giữ nguyên, không sửa**.

## Bước 6. Thử lại

1. Mở trang web, đăng ký bằng một email mới.
2. Email xác nhận phải đến trong vòng 1 phút, người gửi là **Vocabulary Challenge**, nội dung tiếng Việt.
3. Bấm **Xác nhận email**, web vào thẳng app.
4. Trên Resend, mục **Emails** (hoặc **Logs**) cho biết từng thư đã gửi thành công hay bị từ chối.

## Gặp lỗi?

| Hiện tượng | Cách xử lý |
|---|---|
| Domain trên Resend mãi không **Verified** | Kiểm tra lại từng bản ghi DNS, nhất là ô Name có bị lặp tên miền không. Chờ thêm, vì DNS có thể mất tới vài giờ. |
| Đăng ký báo lỗi, không nhận được thư | Xem mục Emails/Logs trên Resend. Kiểm tra lại Sender email trong Supabase: phải thuộc đúng tên miền đã xác minh. |
| Thư vào mục Spam | Thêm bản ghi DMARC (cuối bước 1). Nhờ người nhận bấm "Không phải thư rác". |
| Link trong thư dẫn về `localhost` | Sửa **Site URL** và **Redirect URLs** trong Authentication → URL Configuration (xem README, bước 4). |

---

**Gợi ý thêm:** khi đã có tên miền, bạn có thể gắn luôn tên miền đó cho trang web, ví dụ `hoc.tenmien.vn`, trong Netlify → **Domain management**. Nhớ thêm địa chỉ mới vào **Site URL** và **Redirect URLs** của Supabase.
