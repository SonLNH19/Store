# Thread Theory Store

Cửa hàng quần áo trực tuyến: giao diện React/Vite, API Express, PostgreSQL, chạy bằng Docker Compose.

## Chạy bằng Docker

```bash
docker compose up -d --build        # db (5433), api (5000), web (5173)
```

Mở http://localhost:5173. Tài khoản demo (chỉ dùng ở máy cá nhân):

| Vai trò  | Email                        | Mật khẩu    |
|----------|------------------------------|-------------|
| admin    | admin@threadtheory.local     | admin123    |
| customer | customer@threadtheory.local  | customer123 |

Coupon của customer demo: `SAVE10`, `SAVE25` (hợp lệ), `EXPIRED5` (hết hạn), `DISABLED20` (đã tắt).
Mỗi tài khoản đăng ký mới nhận một coupon `WELCOME-xxxxxx` giảm 10%.

Migration chạy tự động khi API khởi động (bảng `schema_migrations`). Dữ liệu mẫu được seed khi database chưa có user.

## Chạy không cần Docker cho API/web

```bash
docker compose up -d db
cd backend && npm install && npm start           # http://localhost:5000
cd frontend && npm install && npm run dev        # http://localhost:5173 (proxy /api → 5000)
```

## Kiểm thử hộp trắng (200 test case)

```bash
docker compose up -d db_test                     # thread_test trên cổng 5434 (không lưu dữ liệu)
cd backend
npm test                                         # chạy 200 case
npm run test:coverage                            # kèm độ phủ dòng/nhánh của app.js
```

- Mã nguồn test: `backend/test/whitebox.test.js`. Mỗi case gắn với một nhánh trong `backend/app.js`.
- Sau mỗi lần chạy, bảng test case kèm kết quả thực tế được ghi vào `tests/whitebox/test-cases.csv` (mở bằng Excel).
- Bộ test xóa và tạo lại schema, nên `assertTestDatabase()` từ chối chạy nếu tên database không kết thúc bằng `test`.
- Trong cột "Dữ liệu vào", `{P}`, `{V}`, `{Z}` là các sản phẩm fixture (sản phẩm thường stock 5, sản phẩm có biến thể S:2/M:3 giá 25.5, sản phẩm hết hàng),
  `{O1}`, `{O2}` là đơn hàng tạo trong lúc chạy và `{RANDOM}` là một UUID không tồn tại.

API test chạy riêng (để thử thủ công hoặc bằng Postman): `docker compose --profile test up -d api_test` → http://localhost:5011.

## Cấu trúc

```
database/migrations/   SQL migration
backend/app.js         toàn bộ route API
backend/local-server.js entry: migrate → seed → listen
frontend/src/          giao diện (pages/shop, account, checkout, support, admin)
tests/whitebox/        bảng test case xuất ra
```
