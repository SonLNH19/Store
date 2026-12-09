# Quy trình kiểm thử hộp trắng — Thread Theory Store

Tài liệu mô tả từng bước của quy trình kiểm thử hộp trắng cho backend Thread Theory Store.
Mỗi bước gồm: **mục tiêu**, **việc cần làm**, **kết quả phải thấy**, **ảnh cần chụp** và **cách giải thích** khi được hỏi.

| Mục | Nội dung |
|---|---|
| Đối tượng kiểm thử | `backend/app.js`: toàn bộ API (36 yêu cầu FR-01 → FR-36) |
| Kỹ thuật | Phủ câu lệnh, phủ nhánh, kiểm thử đường cơ sở (McCabe), giá trị biên |
| Công cụ | `node:test` (chạy test), V8 coverage (đo độ phủ), Postman/Newman (kiểm thử API), PostgreSQL test riêng |
| Sản phẩm đầu ra | 200 test case, bảng `test-cases.csv`, báo cáo độ phủ, collection Postman |

Quy trình tổng quát:

```
B0 Chuẩn bị môi trường
 → B1 Xác định phạm vi, tiêu chí độ phủ
 → B2 Phân tích mã nguồn, đánh dấu điểm quyết định
 → B3 Vẽ đồ thị luồng điều khiển (CFG), tính V(G)
 → B4 Xác định đường cơ sở → thiết kế test case
 → B5 Chuẩn bị dữ liệu test (fixture)
 → B6 Hiện thực test case thành code
 → B7 Thực thi
 → B8 Đo độ phủ
 → B9 Phân tích kết quả, bổ sung test (lặp lại B4–B8)
 → B10 Kiểm thử API bằng Postman
 → B11 Lập báo cáo
```

---

## Bước 0. Chuẩn bị môi trường

**Mục tiêu:** có một database kiểm thử **tách biệt** với dữ liệu thật, để test được phép xóa và tạo lại dữ liệu thoải mái.

**Việc cần làm** (PowerShell):

```powershell
# 1. Bật Docker Desktop, chờ đến khi báo "Engine running"
cd d:\codeee
docker compose up -d db_test        # PostgreSQL thread_test, cổng 5434
docker compose ps                   # kiểm tra db_test ở trạng thái healthy

cd backend
npm install                         # cài thư viện (chỉ lần đầu)
```

**Kết quả phải thấy:** `docker compose ps` hiện `db_test ... (healthy)`.

**Ảnh cần chụp:** 📸 Kết quả lệnh `docker compose ps`.

**Giải thích:**
- Database app thật là `thread` (cổng 5433). Database test là `thread_test` (cổng 5434), chạy trên `tmpfs` nên tắt container là dữ liệu mất hết.
- Hàm `assertTestDatabase()` trong `backend/db.js` **từ chối chạy** nếu tên database không kết thúc bằng `test`. Như vậy test không thể vô tình xóa dữ liệu thật. Đây là yêu cầu NFR-03 của đặc tả.

---

## Bước 1. Xác định phạm vi và tiêu chí

**Mục tiêu:** trả lời 3 câu hỏi: kiểm thử cái gì, bằng kỹ thuật nào, thế nào là đạt.

| Câu hỏi | Trả lời |
|---|---|
| Kiểm thử cái gì? | Các hàm thuần (`computeTotals`, `productInput`, `addressInput`, `resolveItem`) và tất cả route API trong `backend/app.js` |
| Không kiểm thử | Giao diện React (thuộc kiểm thử hộp đen/giao diện), thư viện bên ngoài (Express, pg, bcrypt) |
| Kỹ thuật | Phủ nhánh cho mọi hàm; đường cơ sở cho các hàm nghiệp vụ lõi; giá trị biên cho số lượng, giá, điểm đánh giá |
| Tiêu chí đạt | 100% test case pass; độ phủ nhánh của `app.js` ≥ 85%; các hàm lõi (giỏ hàng, tính tiền, checkout) phủ 100% nhánh |

---

## Bước 2. Phân tích mã nguồn, đánh dấu điểm quyết định

**Mục tiêu:** liệt kê mọi chỗ code rẽ nhánh. Mỗi chỗ rẽ nhánh cần ít nhất 2 test: một cho nhánh đúng, một cho nhánh sai.

**Việc cần làm:** mở `backend/app.js` và đánh dấu mọi:

| Loại điểm quyết định | Ví dụ trong code |
|---|---|
| `if` / `else` | `if (!isInt(quantity, 1)) throw fail(400, ...)` |
| Toán tử `??` | `variant.price ?? product.price` |
| Toán tử `\|\|`, `&&` | `req.body \|\| {}`, `sign < 0 && v.stock < it.quantity` |
| Giá trị mặc định | `quantity = 1` |
| Toán tử `? :` | `status === 'refunded' ? 'refunded' : ...` |
| `try` / `catch` | `try { jwt.verify(...) } catch { throw fail(401) }` |
| Vòng lặp | `for (const it of items)` trong `adjustStock` |

**Giải thích:** những chỗ không có chữ `if` như `??`, `||` hay giá trị mặc định **vẫn là nhánh rẽ**. Đây là loại nhánh hay bị bỏ sót nhất.

---

## Bước 3. Vẽ đồ thị luồng điều khiển (CFG) và tính V(G)

**Mục tiêu:** biết chính xác cần **tối thiểu bao nhiêu** test case cho mỗi hàm.

**Ví dụ: hàm `resolveItem()`** ([backend/app.js](../../backend/app.js), dòng 65–74). Hàm này chọn giá và tồn kho khi khách thêm sản phẩm vào giỏ:

```js
function resolveItem(product, variantId) {
  if (product.variants.length) {                                    // D1
    if (!variantId) throw fail(400, 'variantId is required');       // D2
    const variant = product.variants.find((v) => v.id === variantId);
    if (!variant) throw fail(404, 'Variant not found');             // D3
    return { variant, price: variant.price ?? product.price, ... }; // D4
  }
  if (variantId) throw fail(404, 'Variant not found');              // D5
  return { variant: null, price: product.price, stock: product.stock };
}
```

**Đồ thị luồng điều khiển:**

```
                 (1) D1: có biến thể?
               đúng /            \ sai
       (2) D2: thiếu variantId?   (6) D5: có gửi variantId?
        đúng /      \ sai          đúng /        \ sai
   [400]        (3) D3: không    [404]        [trả giá, kho SP]
                 tìm thấy?
             đúng /    \ sai
          [404]     (4) D4: biến thể có giá?
                     có /         \ không
             [giá biến thể]    [giá sản phẩm]
```

**Tính độ phức tạp chu trình** bằng 2 cách, kết quả phải bằng nhau:

| Cách | Công thức | Kết quả |
|---|---|---|
| Đếm điểm quyết định | V(G) = P + 1 = 5 + 1 | **6** |
| Đếm vùng của đồ thị | Số vùng kín + 1 vùng ngoài = 5 + 1 | **6** |

→ Cần **tối thiểu 6 test case** để phủ hết các đường độc lập của `resolveItem`.

**Ảnh cần chụp:** 📸 Đoạn code đã đánh số D1–D5 và hình CFG (vẽ tay hoặc vẽ bằng draw.io).

---

## Bước 4. Xác định đường cơ sở → thiết kế test case

**Mục tiêu:** mỗi đường cơ sở thành **một** test case, có dữ liệu vào và kết quả mong đợi cụ thể.

**Quy tắc chọn đường:** bắt đầu từ một đường bất kỳ. Mỗi đường tiếp theo phải đi qua **ít nhất một nhánh mới** mà các đường trước chưa đi.

**Ví dụ: `resolveItem()`.** Sản phẩm dùng để test có biến thể S (tồn kho 2, không có giá riêng) và M (tồn kho 3, giá 25.5); giá gốc của sản phẩm là 20.

| Đường | Đi qua | Dữ liệu vào | Kết quả mong đợi | Mã test |
|---|---|---|---|---|
| 1 | D1 đúng → D2 đúng | SP có biến thể, `variantId = null` | Lỗi 400 "variantId is required" | WB-022 |
| 2 | D1 đúng → D2 sai → D3 đúng | `variantId = "xl"` | Lỗi 404 "Variant not found" | WB-023 |
| 3 | … → D3 sai → D4 có giá | `variantId = "m"` | price = 25.5, stock = 3 | WB-024 |
| 4 | … → D3 sai → D4 không giá | `variantId = "s"` | price = 20, stock = 2 | WB-025 |
| 5 | D1 sai → D5 đúng | SP thường, `variantId = "s"` | Lỗi 404 | WB-026 |
| 6 | D1 sai → D5 sai | SP thường, `variantId = null` | price = 10, stock = 5 | WB-027 |

**Kết hợp giá trị biên.** Với các điều kiện so sánh số, test thêm giá trị **ngay tại biên** và **ngay ngoài biên**:

| Điều kiện trong code | Giá trị biên đã test |
|---|---|
| `password.length < 6` | 5 ký tự (lỗi) và 6 ký tự (hợp lệ) |
| `existing + quantity > stock` (kho 5) | thêm đúng 5 (hợp lệ), thêm 6 (lỗi), đã có 5 rồi thêm 1 (lỗi) |
| `isInt(rating, 1, 5)` | 6 (lỗi), 4.5 (lỗi) |
| `price < 0` | -0.01 (lỗi), 0 (hợp lệ) |

Làm tương tự cho mọi hàm và route, ta được **200 test case**, phân bố theo yêu cầu như sau:

| Nhóm yêu cầu | Số case | Nhóm yêu cầu | Số case |
|---|---|---|---|
| FR-20 Tính tiền (hàm thuần) | 7 | FR-13/14/15 Giỏ hàng | 25 |
| FR-10 Kiểm tra dữ liệu sản phẩm (hàm thuần) | 11 | FR-16 Hồ sơ & địa chỉ | 7 |
| FR-19 Kiểm tra địa chỉ (hàm thuần) | 3 | FR-17 Yêu thích | 5 |
| FR-13 Chọn biến thể (hàm thuần) | 6 | FR-18 Coupon | 6 |
| FR-36 Health | 1 | FR-19/20/21 Checkout | 16 |
| FR-01 Đăng ký | 7 | FR-22→25 Đơn hàng | 18 |
| FR-02 Đăng nhập | 5 | FR-26/27/28 Đánh giá | 12 |
| FR-05 Middleware xác thực | 7 | FR-29 Hỏi đáp | 5 |
| FR-03/04 Đăng xuất, làm mới phiên | 6 | FR-30/31/32 Hỗ trợ & bản tin | 5 |
| FR-07 Danh sách sản phẩm | 18 | FR-33 Quản lý khách hàng | 3 |
| FR-09 Nổi bật & gợi ý | 6 | FR-35 Thông báo | 2 |
| FR-08 Chi tiết sản phẩm | 3 | FR-34 Thống kê | 1 |
| FR-10/11/12 Quản trị sản phẩm | 15 | **Tổng** | **200** |

---

## Bước 5. Chuẩn bị dữ liệu test (fixture)

**Mục tiêu:** dữ liệu **cố định và biết trước**, để mỗi lần chạy đều cho cùng một kết quả.

Mỗi lần chạy, bộ test tự động thực hiện:
1. `assertTestDatabase()`: kiểm tra tên database kết thúc bằng `test`.
2. `DROP SCHEMA public CASCADE`: xóa sạch database test.
3. `migrate()` + `seed()`: tạo bảng và dữ liệu mẫu.
4. Tạo các fixture riêng:

| Fixture | Giá trị | Dùng để kiểm tra nhánh |
|---|---|---|
| `{P}` WB Simple | giá 10, kho 5, không biến thể | kho sản phẩm, vượt kho, biên = 5 |
| `{V}` WB Variant | giá 20; S: kho 2, không giá; M: kho 3, giá 25.5 | nhánh `??` giá biến thể, kho biến thể được ưu tiên |
| `{Z}` WB Zero | giá 5, kho 0, danh mục riêng | lọc "còn hàng", gợi ý khi danh mục chỉ có 1 SP |
| Customer A / B | 2 tài khoản khách | cô lập dữ liệu (giỏ, đơn, địa chỉ giữa 2 người) |
| Token hết hạn | `exp` ở quá khứ | nhánh `jwt.verify` ném lỗi |
| Token ký sai secret | ký bằng `other-secret` | nhánh chữ ký sai |
| Token "ma" | user id không tồn tại | nhánh `!rows[0]` trong `auth()` |
| Coupon | SAVE10 (hợp lệ), EXPIRED5 (hết hạn), DISABLED20 (tắt), ADMINONLY (của người khác) | 4 nhánh của `findCoupon()` |

---

## Bước 6. Hiện thực test case thành code

**Mục tiêu:** tự động hóa, để chạy lại được bất cứ lúc nào bằng một lệnh.

File: [backend/test/whitebox.test.js](../../backend/test/whitebox.test.js). Có 2 dạng khai báo test:

**Dạng U: gọi hàm trực tiếp** (dùng cho hàm thuần):

```js
U('resolveItem()',                              // hàm được test
  'Biến thể không có giá → ?? giá sản phẩm',    // nhánh được test
  'variantProduct, "s"',                        // dữ liệu vào
  'price=20, stock=2',                          // kết quả mong đợi
  () => {
    const r = resolveItem(VP, 's');
    assert.deepEqual([r.price, r.stock], [20, 2]);
    return 'price=20 stock=2';                  // kết quả thực tế ghi vào CSV
  });
```

**Dạng A: gửi request HTTP** (dùng cho route API):

```js
A('POST /cart',                                         // hàm được test
  'existing(0) + quantity(6) > stock(5)',               // nhánh được test
  ['POST', '/cart', { productId: '{P}', quantity: 6 }, 'cust'],  // dữ liệu vào
  400);                                                 // mã HTTP mong đợi
```

Mỗi test được đánh số tự động `WB-001` → `WB-200`. Riêng test cuối kiểm tra **tổng số đúng bằng 200**.

---

## Bước 7. Thực thi

```powershell
cd d:\codeee\backend
npm test
```

**Kết quả phải thấy** (cuối màn hình):

```
ℹ tests 201        ← 200 test case + 1 test kiểm tra tổng số
ℹ pass 201
ℹ fail 0
```

Đồng thời file [tests/whitebox/test-cases.csv](test-cases.csv) được ghi lại. Mở bằng Excel sẽ thấy 200 dòng với 8 cột:

| ID | Yêu cầu | Đơn vị / hàm | Nhánh / đường đi | Dữ liệu vào | Kết quả mong đợi | Kết quả thực tế | Trạng thái |
|---|---|---|---|---|---|---|---|

**Ảnh cần chụp:**
- 📸 Terminal hiện `pass 201`, `fail 0`.
- 📸 File CSV mở trong Excel, chụp vài dòng đầu.

**Giải thích:** cột "Kết quả thực tế" **không phải gõ tay**. Mỗi lần chạy, bộ test tự ghi lại giá trị mà hệ thống thực sự trả về.

---

## Bước 8. Đo độ phủ

```powershell
npm run test:coverage
```

**Kết quả thực tế** (lần chạy gần nhất):

```
file      | line % | branch % | funcs % | uncovered lines
app.js    |  94.29 |    88.06 |   91.59 | 135-137 141-143 382-387 401 507-510 ...
```

| Chỉ số | Ý nghĩa | Kết quả | Tiêu chí (B1) |
|---|---|---|---|
| line % | Phủ câu lệnh: số dòng đã chạy / tổng số dòng | **94.29%** | |
| branch % | Phủ nhánh: số nhánh đã đi / tổng số nhánh | **88.06%** | ≥ 85% → **Đạt** |
| funcs % | Số hàm đã được gọi / tổng số hàm | **91.59%** | |

**Ảnh cần chụp:** 📸 Bảng độ phủ trong terminal.

---

## Bước 9. Phân tích kết quả và bổ sung test

**Mục tiêu:** với mỗi dòng chưa được phủ, tìm hiểu vì sao và quyết định có cần thêm test không. Đây là bước thể hiện rõ nhất việc **có làm hộp trắng thật**.

### 9.1. Các dòng chưa được phủ và lý do

| Dòng | Code | Lý do chưa phủ | Test đề xuất bổ sung |
|---|---|---|---|
| 135–137, 141–143 | `adjustStock`: sản phẩm/biến thể bị xóa sau khi tạo phiên thanh toán | Cần tình huống hiếm: admin xóa sản phẩm đúng lúc khách đang thanh toán | Tạo session → admin xóa SP → xác nhận → mong đợi 409 |
| 382–387 | `GET /api/reviews`: admin xem danh sách đánh giá | Mới test qua luồng duyệt đánh giá, chưa gọi trực tiếp danh sách | Admin lọc `?status=pending` → 200 |
| 401 | `DELETE /api/reviews/:id` xóa thành công | Mới test nhánh 404 | Admin xóa đánh giá có thật → 200 |
| 507–510 | `GET /api/questions`: admin xem câu hỏi | Chưa gọi | Admin `?unanswered=true` → 200 |
| 547–549, 554–557 | Admin xem/cập nhật liên hệ | Mới test nhánh trạng thái sai | PATCH `in_progress` → 200 |
| 575–580, 584–588 | Admin xem/cập nhật subscriber | Chưa gọi | Tìm kiếm, đổi trạng thái → 200 |
| 592 | Danh sách newsletter | Chưa gọi | GET → 200 |
| 625–626 | Chi tiết khách hàng thành công | Mới test nhánh 404 | GET id có thật → 200 kèm danh sách đơn |
| 670 | Đánh dấu một thông báo đã đọc thành công | Mới test nhánh "của người khác" | Đánh dấu thông báo của chính mình → 200 |

**Nhận xét:** các dòng chưa phủ chủ yếu là **đường thành công của chức năng quản trị** và **một tình huống đồng thời hiếm** (sản phẩm bị xóa giữa chừng). Mọi nhánh của các luồng nghiệp vụ lõi (giỏ hàng, tính tiền, checkout, hủy đơn, đánh giá) đều đã được phủ.

### 9.2. Các lỗi tìm ra nhờ kiểm thử hộp trắng

| # | Phát hiện | Cách phát hiện | Xử lý |
|---|---|---|---|
| 1 | **Code chết:** tham số `lock` trong `findProduct(db, id, lock = false)` không có chỗ nào gọi với `true`, nên nhánh `FOR UPDATE` không bao giờ chạy | Báo cáo độ phủ luôn báo nhánh này đỏ dù đã viết thêm test. Tìm trong code (`grep`) thì không có lời gọi nào | Đã **xóa** tham số. Chạy lại 200 test vẫn pass |
| 2 | **Test pass nhưng đi sai đường:** request P3 trong Postman gửi `not.a.jwt` mà thiếu `Bearer `, nên bị chặn ở bước kiểm tra header chứ không đến khối `catch` | Test vẫn trả 401 (pass), nhưng độ phủ cho thấy khối `catch` chưa chạy | Sửa P3 thành `Bearer not.a.jwt` |
| 3 | **Nhánh ẩn chưa được test:** giá trị mặc định `quantity = 1` và `req.body \|\| {}` | Báo cáo độ phủ đánh dấu nhánh chưa đi ở dòng 282 | Thêm ca B5 (không gửi quantity) và B6 (không gửi body) |

**Bài học:** test pass **chưa chắc** đã kiểm tra đúng chỗ. Phải đối chiếu với báo cáo độ phủ mới biết chắc.

---

## Bước 10. Kiểm thử API bằng Postman

Phần này áp dụng toàn bộ quy trình B2 → B9 cho một API cụ thể là `POST /api/cart`, thực hiện bằng Postman: 12 điểm quyết định, **V(G) = 13**, 13 đường cơ sở và 6 ca biên. Kết quả đạt **100% dòng và 100% nhánh** của luồng giỏ hàng.

Hướng dẫn chi tiết từng bước: [tests/postman/HUONG_DAN_HOP_TRANG.md](../postman/HUONG_DAN_HOP_TRANG.md).

```powershell
cd d:\codeee\backend
npm run postman:manual    # mở Postman → Import → Run collection → quay lại nhấn Enter
```

**Ảnh cần chụp:**
- 📸 Màn hình Collection Runner của Postman với tất cả request xanh.
- 📸 File `tests/postman/coverage/index.html` (độ phủ) mở trong trình duyệt.

---

## Bước 11. Lập báo cáo

### Danh sách cần nộp

- [ ] Bảng test case: `tests/whitebox/test-cases.csv` (200 dòng, có kết quả thực tế)
- [ ] Ví dụ phân tích chi tiết: code + CFG + V(G) + bảng đường cơ sở (`resolveItem`, `POST /api/cart`)
- [ ] Ảnh kết quả chạy test: `pass 201 / fail 0`
- [ ] Ảnh bảng độ phủ và giải thích các dòng chưa phủ (bảng 9.1)
- [ ] Các lỗi tìm được (bảng 9.2)
- [ ] Ảnh Postman Runner và báo cáo độ phủ HTML
- [ ] Mã nguồn test: `backend/test/whitebox.test.js`, collection Postman

### Bố cục báo cáo gợi ý

1. Giới thiệu: đối tượng, phạm vi, công cụ (B0, B1)
2. Cơ sở lý thuyết: phủ câu lệnh/nhánh, CFG, độ phức tạp McCabe
3. Phân tích và thiết kế: B2 → B5 (kèm ví dụ `resolveItem`)
4. Thực hiện: B6, B7 (kèm ảnh chụp)
5. Kết quả độ phủ và phân tích: B8, B9
6. Kiểm thử API bằng Postman: B10
7. Kết luận và hướng phát triển: bổ sung các test trong bảng 9.1

---

## Câu hỏi thầy có thể hỏi

| Câu hỏi | Gợi ý trả lời |
|---|---|
| Hộp trắng khác hộp đen chỗ nào? | Hộp trắng thiết kế test từ **mã nguồn** và đo **độ phủ code**. Hộp đen thiết kế test từ **đặc tả**, không nhìn code |
| Vì sao `resolveItem` cần đúng 6 test? | Có 5 điểm quyết định nên V(G) = 5 + 1 = 6, tức 6 đường độc lập. Ít hơn 6 thì chắc chắn còn nhánh chưa đi |
| Phủ 100% có nghĩa là không có lỗi không? | Không. Phủ 100% chỉ có nghĩa mọi dòng đã chạy, chưa chắc mọi tổ hợp dữ liệu đều đúng. Hộp trắng cũng không phát hiện được **chức năng bị thiếu**, nên cần kết hợp với hộp đen |
| Kết quả thực tế lấy ở đâu? | Bộ test tự ghi giá trị hệ thống thực sự trả về vào cột "Kết quả thực tế" mỗi lần chạy, không gõ tay |
| Sao không chạy test trên database thật? | Vì test xóa và tạo lại dữ liệu. Có `assertTestDatabase()` chặn nếu tên database không kết thúc bằng `test` (NFR-03) |
| Branch coverage 88%, 12% còn lại là gì? | Xem bảng 9.1: chủ yếu đường thành công của chức năng quản trị và tình huống sản phẩm bị xóa giữa lúc thanh toán; đã có đề xuất test bổ sung |
| `??` có tính là nhánh không? | Có. `a ?? b` rẽ 2 hướng (a có giá trị hoặc không), nên cần 2 test (WB-024, WB-025) |
| Tìm được lỗi gì không? | Có 3 phát hiện (bảng 9.2), nổi bật nhất là **code chết** (tham số `lock`) đã bị xóa |
