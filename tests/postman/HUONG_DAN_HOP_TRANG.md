# Hướng dẫn kiểm thử hộp trắng bằng Postman

Postman chỉ gửi request và kiểm tra response, nên tự nó là công cụ **hộp đen**.
Bài kiểm thử trở thành **hộp trắng** khi:

1. **Thiết kế** test case từ mã nguồn: đọc code, vẽ đồ thị luồng điều khiển, tìm các đường cơ sở.
2. **Đo độ phủ** khi chạy Postman, để chứng minh mọi dòng và mọi nhánh đã được chạy qua.

Tài liệu này làm mẫu cho luồng `POST /api/cart` (thêm vào giỏ hàng, FR-13). Các API khác làm theo đúng các bước như vậy.

Các file trong thư mục này:

| File | Dùng để |
|---|---|
| `thread-theory-whitebox-cart.postman_collection.json` | Collection mẫu: 13 đường cơ sở + 6 ca biên |
| `thread-theory-test.postman_environment.json` | Environment: `baseUrl = http://localhost:5011` |
| `coverage/index.html` | Báo cáo độ phủ, sinh ra sau mỗi lần chạy |

---

## Bước 0. Chuẩn bị

```bash
docker compose up -d db_test          # database thread_test, cổng 5434
cd backend
npm install
```

Có hai cách chạy:

| Cách | Lệnh | Khi nào dùng |
|---|---|---|
| Tự động (Newman) | `npm run postman:coverage` | Chạy nhanh, lấy kết quả và độ phủ |
| Postman GUI | `npm run postman:manual` → chạy collection trong Postman → quay lại terminal nhấn **Enter** | Khi cần demo hoặc chụp màn hình |

Cả hai lệnh đều: reset DB test (chỉ chạy được trên database có tên kết thúc bằng `test`) → bật API ở cổng 5011 → chờ collection chạy xong → in độ phủ và ghi `coverage/index.html`.

> Phải nhấn Enter để tắt API thay vì Ctrl+C. API cần thoát bình thường thì mới ghi được số liệu độ phủ.

---

## Bước 1. Đọc mã nguồn, đánh dấu điểm quyết định

Request `POST /api/cart` lần lượt đi qua 4 đoạn code trong `backend/app.js`:

```js
// auth() — middleware xác thực
if (!m) throw fail(401)                          // D1  không có "Bearer <token>"
try { jwt.verify(...) } catch { throw fail(401) } // D2  token sai / hết hạn
if (revoked.rowCount) throw fail(401)            // D3  token đã logout
if (!rows[0]) throw fail(401)                    // D4  user không còn tồn tại

// handler
const { productId, variantId = null, quantity = 1 } = req.body || {};
if (!isInt(quantity, 1)) throw fail(400)         // D5  số lượng không nguyên dương

// findProduct()
if (!UUID.test(id)) throw fail(404)              // D6  id sai định dạng
if (!rows[0]) throw fail(404)                    // D7  sản phẩm không tồn tại

// resolveItem()
if (product.variants.length) {                   // D8  sản phẩm có biến thể?
  if (!variantId) throw fail(400)                // D9  thiếu variantId
  if (!variant) throw fail(404)                  // D10 variantId không tồn tại
} else if (variantId) throw fail(404)            // D11 SP thường mà gửi variantId

// handler
if (existing + quantity > stock) throw fail(400) // D12 vượt tồn kho
→ 201
```

## Bước 2. Đồ thị luồng điều khiển (CFG) và độ phức tạp

```
Start → D1 →D2 →D3 →D4 →D5 →D6 →D7 →D8 ─có biến thể─→ D9 → D10 ─┐
         │   │   │   │   │   │   │   └─không─→ D11 ──────────────┤
        401 401 401 401 400 404 404           404    400  404    D12 ──→ 201
                                                                   └──→ 400
```

Độ phức tạp chu trình (McCabe):

- **V(G) = số điểm quyết định + 1 = 12 + 1 = 13**
- Như vậy cần **13 đường cơ sở** để mỗi nhánh được đi qua ít nhất một lần.

## Bước 3. Liệt kê đường cơ sở → test case

| Đường | Nhánh được kích hoạt | Dữ liệu vào | Mong đợi |
|---|---|---|---|
| P1 | D1 đúng | không có header Authorization | 401 |
| P2 | D1 đúng (sai định dạng) | `Authorization: Basic abc` | 401 |
| P3 | D2 đúng | `Bearer not.a.jwt` | 401 |
| P4 | D3 đúng | token đã logout | 401 "revoked" |
| P5 | D4 đúng | token hợp lệ của user không tồn tại | 401 |
| P6 | D5 đúng | `quantity: 0` | 400 |
| P7 | D6 đúng | `productId: "abc"` | 404 |
| P8 | D7 đúng | UUID không tồn tại | 404 |
| P9 | D8 đúng, D9 đúng | SP biến thể, thiếu `variantId` | 400 |
| P10 | D8 đúng, D10 đúng | `variantId: "xl"` | 404 |
| P11 | D8 sai, D11 đúng | SP thường + `variantId: "s"` | 404 |
| P12 | D12 đúng | SP thường, `quantity: 6` (stock 5) | 400 |
| P13 | tất cả sai → thành công | SP thường, `quantity: 5` (= stock) | 201, subtotal 50 |

Bổ sung **ca biên và nhánh ẩn** (folder 02):

| Ca | Mục đích | Mong đợi |
|---|---|---|
| B1 | Cộng dồn: đã có 5, thêm 1 > 5 | 400 |
| B2 | Biến thể có giá riêng (M = 25.5) | 201, giá 25.5 |
| B3 | Biến thể không có giá → dùng giá sản phẩm (S = 20) | 201, giá 20 |
| B5 | Không gửi `quantity` → giá trị mặc định `= 1` | 201, quantity M = 2 |
| B6 | Không gửi body → nhánh `req.body \|\| {}` | 404 |
| B4 | Tồn kho biến thể được ưu tiên: S đã 2, thêm 1 > 2 | 400 |

## Bước 4. Dựng collection trong Postman

1. **Import** hai file JSON: Postman → *Import* → chọn collection và environment.
2. Chọn environment **Thread Theory — API test (5011)** ở góc trên bên phải.
3. Folder **00 Chuẩn bị dữ liệu** tự login và tạo dữ liệu test, rồi lưu vào biến môi trường. Ví dụ tab *Tests* của request *Login admin*:

   ```js
   pm.test("HTTP 200", () => pm.response.to.have.status(200));
   pm.environment.set("adminToken", pm.response.json().token);
   ```

4. Mỗi đường cơ sở là một request, gửi token qua header `Authorization: Bearer {{custToken}}`. Tab *Tests* kiểm tra cả mã trạng thái lẫn nội dung trả về:

   ```js
   pm.test("HTTP 201", () => pm.response.to.have.status(201));
   const b = pm.response.json();
   pm.test("subtotal = 50", () => pm.expect(b.subtotal).to.eql(50));
   ```

5. **Thứ tự request rất quan trọng**, vì P13 → B1 → B2… dựa trên trạng thái giỏ hàng do request trước tạo ra. Luôn chạy cả collection theo thứ tự từ trên xuống.

## Bước 5. Chạy

- **Postman GUI**: chạy `npm run postman:manual` → trong Postman bấm chuột phải vào collection → *Run collection* → *Run*. Xong thì quay lại terminal nhấn Enter.
- **Newman (dòng lệnh)**: `npm run postman:coverage`.

Kết quả mong đợi:

```
│   requests │  29 │  0 │
│ assertions │  35 │  0 │
```

## Bước 6. Đọc báo cáo độ phủ

Mở `tests/postman/coverage/index.html` → `app.js`:

- Dòng **xanh**: đã chạy. Dòng **đỏ**: chưa chạy.
- Ký hiệu **`I`** / **`E`** đánh dấu nhánh `if` / `else` chưa được đi qua.

Kết quả với collection mẫu:

| Phạm vi | Dòng | Nhánh |
|---|---|---|
| Luồng `POST /api/cart` (auth, findProduct, resolveItem, handler) | **47/47 (100%)** | **39/39 (100%)** |
| Toàn bộ `app.js` | ~51% | ~82% |

Độ phủ toàn file thấp là bình thường, vì collection mẫu chỉ test một API.

## Bước 7. Phân tích: kiểm thử hộp trắng đã tìm ra gì

Ba phát hiện thật trong quá trình làm bài mẫu, nên đưa vào báo cáo:

1. **Test case viết sai, không đi đúng đường.** Bản đầu của P3 gửi `not.a.jwt` mà thiếu `Bearer `. Request bị chặn ở D1 thay vì D2, nên khối `catch` (D2) không bao giờ chạy. Test vẫn "pass" vì cũng trả 401. Chỉ khi xem báo cáo độ phủ mới thấy khối `catch` còn đỏ.
   → Bài học: **pass chưa có nghĩa là đúng đường; phải đối chiếu với độ phủ.**
2. **Nhánh ẩn của giá trị mặc định.** `quantity = 1` và `req.body || {}` cũng là nhánh rẽ, dù không có chữ `if`. Phải thêm B5 và B6 mới phủ được.
3. **Code chết.** `findProduct(db, id, lock = false)` có nhánh `lock ? ' FOR UPDATE' : ''`, nhưng không chỗ nào gọi với `lock = true`. Không test nào phủ được nhánh này, nên đã **xóa tham số `lock`**.

## Bước 8. Áp dụng cho API khác

Lặp lại các bước 1 → 6. Ví dụ các luồng có nhiều nhánh, đáng làm:

| API | Hàm cần đọc | Gợi ý điểm quyết định |
|---|---|---|
| `POST /api/payments/create-checkout-session` | `addressInput`, `loadCart`, `findCoupon`, `computeTotals` | 6 trường địa chỉ, giỏ rỗng, thiếu kho, coupon (không có / sai / hết hạn / của người khác) |
| `PATCH /api/orders/:id/status` | `findOrder`, `TRANSITIONS` | trạng thái hợp lệ, từng chuyển tiếp được phép / bị cấm, `ship` có / không vận đơn |
| `POST /api/orders/:id/cancel` | `findOrder`, `adjustStock(+1)` | không phải chủ đơn, trạng thái ≠ processing, hoàn kho SP thường / biến thể |
| `POST /api/account/reviews/:productId` | `findProduct`, truy vấn `bought` | rating ngoài 1–5, chưa mua, chỉ có đơn đã hủy, đánh giá trùng (409) |

Bảng 200 test case hộp trắng đầy đủ (tự động, ngoài Postman) nằm ở `tests/whitebox/test-cases.csv`. Đó là nguồn tốt để lấy dữ liệu vào và kết quả mong đợi khi dựng thêm request trong Postman.

### Mẫu bảng cho báo cáo

| Mã | Hàm | Điểm quyết định | Đường đi | Dữ liệu vào | Mong đợi | Thực tế | Kết quả |
|---|---|---|---|---|---|---|---|
| P6 | POST /api/cart | D5 `!isInt(quantity,1)` | Start→D1…D5(T)→400 | `{productId, quantity:0}` | 400 | 400 | Pass |


Hãy xây dựng hoàn chỉnh website bán quần áo "Thread Theory Store" theo file đặc tả đính kèm
(Yêu cầu đề tài.pdf). Làm đủ 36 yêu cầu chức năng FR-01 → FR-36, quy tắc nghiệp vụ mục 4,
dữ liệu mục 5 và API mục 6.2. Giao diện bằng tiếng Việt.