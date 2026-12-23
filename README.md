# CSO - Điểm trending Daily

Trang web nằm trên GitHub. Dữ liệu và mật khẩu nằm trên Supabase. Cài 1 lần, làm theo thứ tự.

## 1. Tạo nơi lưu dữ liệu
1. Vào https://supabase.com, đăng ký, bấm **New project**. Region chọn **Singapore**.
2. Vào **Authentication > Sign In / Providers**, tắt **Allow new users to sign up**.

## 2. Tạo tài khoản Leader chính
**Authentication > Users > Add user > Create new user**
- Email: `lanlmh@cso.local` (không cần là email thật, chỉ để hệ thống nhận domain)
- Password: tự đặt, ít nhất 12 ký tự
- Tick **Auto Confirm User**

## 3. Tạo bảng dữ liệu
**SQL Editor > New query**, dán hết file `supabase/schema.sql`, bấm **Run**.
Kết quả phải là `XONG: đã có Leader chính`.

## 4. Tạo phần quản lý thành viên
1. **Edge Functions > Deploy a new function > Via Editor**.
2. Đặt tên đúng là `members`, xóa code mẫu, dán hết file `supabase/functions/members/index.ts`, bấm **Deploy function**.
3. Mở function `members`, vào phần cài đặt, tắt **Verify JWT** rồi Save. Code đã tự kiểm tra người gọi.

## 5. Điền 2 dòng vào `config.js`
Lấy ở **Project Settings > API Keys**:
- `url`: Project URL, dạng `https://xxxx.supabase.co`
- `key`: Publishable key, bắt đầu bằng `sb_publishable_`

**Không bao giờ đưa key `sb_secret_` hoặc `service_role` lên GitHub.**

## 6. Đưa lên GitHub
1. Nên tạo **Organization** miễn phí trước (dấu + góc phải > New organization), rồi tạo repository trong đó. Sau này bàn giao thì link không đổi. Gói GitHub Free cần để **Public**.
2. **Add file > Upload files**, kéo tất cả file và thư mục bên trong thư mục này vào, bấm **Commit changes**. File `index.html` phải nằm ở ngoài cùng.
3. **Settings > Pages**, Source chọn **Deploy from a branch**, branch `main`, thư mục `/ (root)`, bấm **Save**.
4. Đợi tối đa 10 phút, link hiện ở trang đó.

## 7. Thêm mọi người
1. Mở link, Sign in bằng `lanlmh`.
2. **Lịch sử thao tác > Thành viên**: dán domain, chọn Leader hoặc Member, bấm **Thêm**.
3. Bấm **Copy tin nhắn**, gửi riêng cho từng bạn. Mật khẩu chỉ hiện 1 lần.
4. **Phân quyền**: chọn ai làm phần nào.

Các bạn Sign in, đổi mật khẩu, rồi dùng.

## 8. Bot báo tin vào Lark (làm sau khi tool đã chạy)
1. Tạo 2 nhóm Lark: **Nhóm Trending** (tất cả) và **Nhóm Leader** (5 leader và người tổng hợp).
2. Ở từng nhóm: **Settings > Group Bots > Add Bot > Custom Bot**, đặt tên `Trending Bot`. Bật **Signature verification**. Lưu lại webhook và mã ký của từng nhóm.
3. Supabase, **Edge Functions > Secrets**, thêm 5 dòng:

   | Key | Value |
   |---|---|
   | `LARK_TRENDING` | webhook của Nhóm Trending |
   | `LARK_TRENDING_KEY` | mã ký của Nhóm Trending |
   | `LARK_LEADER` | webhook của Nhóm Leader |
   | `LARK_LEADER_KEY` | mã ký của Nhóm Leader |
   | `TOOL_LINK` | link của tool |

4. **Edge Functions > Deploy a new function > Via Editor**: đặt tên đúng là `bot`, dán hết file `supabase/functions/bot/index.ts`, bấm Deploy, rồi tắt **Verify JWT**.
5. Trên GitHub, sửa `config.js`: `bot: false` thành `bot: true`, bấm Commit.
6. Tải lại tool, vào **Lịch sử thao tác**, bấm **Test bot**. Hai nhóm phải nhận tin `[TEST]`.

Webhook và mã ký là bí mật, không đưa lên GitHub. Muốn tắt bot: đổi lại `bot: false`.

Bot ghi `@domain` dạng chữ. Muốn Lark báo đúng người, thêm secret `LARK_IDS`, dạng `{"hahnn":"ou_xxx","huynq":"ou_yyy"}`, với `ou_xxx` là open_id của từng người trên Lark.

## Bảo vệ và bàn giao
- Bật xác thực 2 bước cho GitHub và Supabase.
- Mời thêm 1 người tin cậy làm **Owner** của Organization, ở cả GitHub và Supabase.
- Khi Leader chính nghỉ: **Thành viên > Chuyển Leader chính**, người mới bấm **Khóa** người cũ. Sau đó người cũ rời GitHub, Supabase và người mới đổi secret key ở Project Settings > API Keys.

## Khi cần
- **Có bạn quên mật khẩu:** Thành viên > Cấp lại mật khẩu.
- **Có bạn nghỉ:** Thành viên > Khóa. Lịch sử vẫn giữ.
- **Leader chính quên mật khẩu:** Supabase > SQL Editor, chạy dòng dưới với mật khẩu mới:
  `update auth.users set encrypted_password = extensions.crypt('MAT-KHAU-MOI', extensions.gen_salt('bf')) where email = 'lanlmh@cso.local';`
- **Trang báo không kết nối được sau kỳ nghỉ dài:** gói Free của Supabase tự tạm dừng sau 1 tuần không ai dùng. Vào Supabase bấm **Restore/Resume project**, dữ liệu vẫn còn.
- **Sao lưu:** gói Free không tự sao lưu. Vào Table Editor, bảng `docs`, xuất CSV định kỳ.
