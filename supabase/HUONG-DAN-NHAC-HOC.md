# Bật email nhắc học hằng ngày

Người học tự bật nhắc học và chọn giờ trong mục **🔔 Nhắc học** trên trang web. Mỗi giờ, Supabase kiểm tra và gửi email cho những người:

- đã bật email nhắc học, và đúng giờ họ chọn,
- đã xác nhận email, không bị khóa,
- **hôm đó chưa học** (đã học rồi thì không làm phiền),
- chưa nhận email nhắc nào trong ngày.

Thư cho biết số từ đang đến hạn ôn và chuỗi ngày học, kèm nút "Ôn ngay" và link tắt email nhắc học.

Toàn bộ chạy ngay trong cơ sở dữ liệu (pg_cron + pg_net) và gửi qua **Resend**. Không cần cài thêm máy chủ hay Edge Function.

> Nhắc bằng **lịch** (Google Calendar, iPhone, Outlook) chạy ngay trên trình duyệt, không cần làm gì ở đây.

---

## Bước 1. Chạy lại `schema.sql`

**SQL Editor → New query →** dán toàn bộ `supabase/schema.sql` **→ Run**. Bước này tạo bảng `reminders`, `reminder_config` và hàm `send_daily_reminders`.

## Bước 2. Bật 2 tiện ích của Postgres

Vào **Database → Extensions**, tìm và bật (Enable):

- **pg_cron**: chạy tác vụ theo giờ
- **pg_net**: gửi yêu cầu tới Resend

## Bước 3. Cất khóa Resend vào Vault

Dùng lại khóa API Resend (dạng `re_...`) bạn đã tạo khi cấu hình SMTP, hoặc tạo khóa mới ở Resend → **API Keys** với quyền *Sending access*.

Vào **Project Settings → Vault** (có nơi ghi là **Integrations → Vault**) → **Add new secret**:

- **Name:** `resend_api_key`
- **Secret:** khóa `re_...`

> ⚠️ Khóa chỉ cất trong Vault. Không dán vào code, không gửi qua chat.

## Bước 4. Khai báo địa chỉ web và người gửi

Trong **SQL Editor**, chạy lệnh sau. Đổi `from_email` thành địa chỉ thuộc **tên miền đã Verified trong Resend** (giống ô Sender email trong SMTP):

```sql
insert into public.reminder_config (site_url, from_email, from_name)
values ('https://vocabulary-challenges.netlify.app', 'no-reply@tenmien-cua-ban', 'Vocabulary Challenge')
on conflict (id) do update
  set site_url = excluded.site_url, from_email = excluded.from_email, from_name = excluded.from_name;
```

## Bước 5. Gửi thử cho chính bạn

1. Mở trang web, bấm **🔔 Nhắc học**, tích **Bật email nhắc học**, rồi **Lưu cài đặt**.
2. Trong **SQL Editor**, chạy (đổi email). Lệnh này gửi ngay, không cần chờ đúng giờ:

```sql
select public.send_daily_reminders((select id from auth.users where email = 'email-cua-ban@example.com'));
```

Kết quả `1` nghĩa là thư đã được đưa đi gửi. Kiểm tra hộp thư và **Resend → Logs**. Muốn xem phản hồi của Resend:

```sql
select status_code, content::text from net._http_response order by created desc limit 5;
```

`status_code` là `200` nghĩa là Resend đã nhận thư.

## Bước 6. Hẹn giờ chạy mỗi giờ

```sql
select cron.schedule('vc-daily-reminders', '0 * * * *', $$select public.send_daily_reminders()$$);
```

Xong! Từ giờ hệ thống tự kiểm tra vào phút 00 mỗi giờ.

- Xem tác vụ đã hẹn: `select * from cron.job;`
- Xem các lần chạy gần đây: `select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;`
- Tạm dừng nhắc học cho mọi người: `select cron.unschedule('vc-daily-reminders');`

---

## Lưu ý

- **Giới hạn của Resend:** gói miễn phí có giới hạn số email mỗi ngày và mỗi tháng (xem con số hiện hành trên trang Resend). Mỗi người nhận tối đa 1 email nhắc mỗi ngày, nên hãy theo dõi khi số người bật nhắc tăng lên.
- **Giờ nhắc theo múi giờ của người học:** web tự lấy múi giờ của trình duyệt khi người học lưu cài đặt.
- **Không nhận được thư:** lần lượt kiểm tra:
  1. Hàm thử ở bước 5 trả về `0`? Xem thông báo (NOTICE) bên dưới kết quả: thiếu cấu hình ở bước 4, hoặc thiếu khóa ở bước 3.
  2. `net._http_response` báo `403` hoặc `422`? Thường do `from_email` không thuộc tên miền đã Verified trong Resend.
  3. Thư nằm trong mục Spam? Thêm bản ghi DMARC cho tên miền (xem `HUONG-DAN-EMAIL.md`).
