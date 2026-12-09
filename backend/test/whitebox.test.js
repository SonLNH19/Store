// White-box suite: 200 cases, each aimed at one branch/path in app.js.
// Runs against the isolated thread_test DB and writes tests/whitebox/test-cases.csv with actual results.
process.env.DATABASE_URL ||= 'postgres://thread:thread@localhost:5434/thread_test';
process.env.JWT_SECRET = 'wb-secret';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { pool, migrate, assertTestDatabase } = require('../db');
const { seed } = require('../seed');
const { app, computeTotals, productInput, addressInput, resolveItem } = require('../app');

let base;
let server;
const tok = {};
const ids = { RANDOM: crypto.randomUUID() };
const cases = [];
let group = '';

const WHO = {
  none: 'không token', admin: 'admin', cust: 'customer A', cust2: 'customer B', newUser: 'user mới đăng ký', old: 'token trước refresh', refreshed: 'token sau refresh',
  expired: 'token hết hạn', forged: 'token ký sai secret', ghost: 'token của user không tồn tại', garbage: 'chuỗi token rác',
};
const ADDRESS = { name: 'WB Tester', line1: '1 Le Loi', city: 'HCM', state: 'HCM', postalCode: '700000', country: 'VN' };
const PRODUCT = { name: 'WB New', description: 'd', image: '/images/cap-black.svg', category: 'WBNEW', price: 12.5, stock: 3 };

const fill = (s) => s.replace(/\{(\w+)\}/g, (_, k) => {
  if (!(k in ids)) throw new Error(`fixture ${k} missing`);
  return ids[k];
});

async function call(method, p, body, who = 'none') {
  const headers = {};
  if (body != null) headers['Content-Type'] = 'application/json';
  if (typeof who === 'object') headers.Authorization = who.header;
  else if (tok[who]) headers.Authorization = `Bearer ${tok[who]}`;
  const res = await fetch(`${base}/api${fill(p)}`, { method, headers, body: body == null ? undefined : typeof body === 'string' ? body : fill(JSON.stringify(body)) });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const G = (name) => { group = name; };
// Unit case: calls a function directly.
const U = (unit, branch, input, expected, fn) => cases.push({ group, unit, branch, input, expected, fn });
// API case: one request, asserts status (+ optional body check).
const A = (unit, branch, [method, p, body, who = 'none'], status, note = '', check) => cases.push({
  group, unit, branch,
  input: `${method} /api${p}${body != null ? ` body=${typeof body === 'string' ? body : JSON.stringify(body)}` : ''} [${typeof who === 'object' ? who.label : WHO[who]}]`,
  expected: `HTTP ${status}${note ? `; ${note}` : ''}`,
  fn: async () => {
    const r = await call(method, p, body, who);
    assert.equal(r.status, status, `HTTP ${r.status} ${JSON.stringify(r.body)}`);
    if (check) await check(r.body);
    return `HTTP ${r.status}${r.body?.message ? ` "${r.body.message}"` : ''}${note ? `; ${note}` : ''}`;
  },
});

function throwsHttp(fn, status, re) {
  try {
    fn();
  } catch (e) {
    assert.equal(e.status, status, e.message);
    if (re) assert.match(e.message, re);
    return `throw ${e.status}: ${e.message}`;
  }
  return assert.fail('Không ném lỗi');
}
const stockOf = async (id) => (await pool.query('SELECT stock, variants, price FROM products WHERE id=$1', [id])).rows[0];
const variantStock = async (id, v) => (await stockOf(id)).variants.find((x) => x.id === v).stock;
async function placeOrder(who, items) {
  for (const it of items) {
    const r = await call('POST', '/cart', it, who);
    assert.equal(r.status, 201, JSON.stringify(r.body));
  }
  const s = await call('POST', '/payments/create-checkout-session', { address: ADDRESS }, who);
  assert.equal(s.status, 201, JSON.stringify(s.body));
  const o = await call('POST', '/payments/checkout-success', { sessionId: s.body.sessionId }, who);
  assert.equal(o.status, 200, JSON.stringify(o.body));
  return o.body;
}

// ======================= 1. Hàm thuần (unit) =======================
G('FR-20 Tính tiền');
U('computeTotals()', 'items rỗng → reduce trả 0', '[] , 0%', 'subtotal=0, discount=0, total=0', () => {
  assert.deepEqual(computeTotals([]), { subtotal: 0, discount: 0, total: 0 });
  return '0 / 0 / 0';
});
U('computeTotals()', 'Không coupon (discountPercent mặc định 0)', '[{price:10, qty:3}]', 'total=30', () => {
  assert.deepEqual(computeTotals([{ price: 10, quantity: 3 }]), { subtotal: 30, discount: 0, total: 30 });
  return '30 / 0 / 30';
});
U('computeTotals()', 'Có coupon 10%', '[{price:10, qty:3}], 10%', 'discount=3, total=27', () => {
  assert.deepEqual(computeTotals([{ price: 10, quantity: 3 }], 10), { subtotal: 30, discount: 3, total: 27 });
  return '30 / 3 / 27';
});
U('computeTotals()', 'Math.round làm tròn giảm giá đến cent', '[{price:19.99, qty:3}], 15%', 'subtotal=59.97, discount=9.00, total=50.97', () => {
  assert.deepEqual(computeTotals([{ price: 19.99, quantity: 3 }], 15), { subtotal: 59.97, discount: 9, total: 50.97 });
  return '59.97 / 9 / 50.97';
});
U('computeTotals()', 'Tính bằng cent tránh lỗi số thực', '[{price:0.1, qty:3}]', 'total=0.3 (không phải 0.30000000000000004)', () => {
  assert.equal(computeTotals([{ price: 0.1, quantity: 3 }]).total, 0.3);
  return '0.3';
});
U('computeTotals()', 'Biên trên coupon 100%', '[{price:10, qty:1}], 100%', 'total=0', () => {
  assert.equal(computeTotals([{ price: 10, quantity: 1 }], 100).total, 0);
  return '0';
});
U('computeTotals()', 'Nửa cent làm tròn lên', '[{price:0.05, qty:1}], 50%', 'discount=0.03, total=0.02', () => {
  assert.deepEqual(computeTotals([{ price: 0.05, quantity: 1 }], 50), { subtotal: 0.05, discount: 0.03, total: 0.02 });
  return '0.05 / 0.03 / 0.02';
});

G('FR-10 Kiểm tra dữ liệu sản phẩm');
U('productInput()', 'b = b || {} với body undefined → thiếu trường bắt buộc', 'undefined', 'throw 400 "name, description, image and category are required"', () => throwsHttp(() => productInput(undefined), 400, /required/));
U('productInput()', 'typeof price !== number', '{...PRODUCT, price:"10"}', 'throw 400 price', () => throwsHttp(() => productInput({ ...PRODUCT, price: '10' }), 400, /price/));
U('productInput()', 'price < 0 (biên ngay dưới 0)', '{...PRODUCT, price:-0.01}', 'throw 400 price', () => throwsHttp(() => productInput({ ...PRODUCT, price: -0.01 }), 400, /price/));
U('productInput()', 'price = 0 (biên hợp lệ)', '{...PRODUCT, price:0}', 'Không lỗi, price=0', () => {
  assert.equal(productInput({ ...PRODUCT, price: 0 })[2], 0);
  return 'price=0';
});
U('productInput()', 'stock không phải số nguyên', '{...PRODUCT, stock:1.5}', 'throw 400 stock', () => throwsHttp(() => productInput({ ...PRODUCT, stock: 1.5 }), 400, /stock/));
U('productInput()', 'lowStockThreshold bỏ trống → ?? 5', '{...PRODUCT} (không có lowStockThreshold)', 'low_stock_threshold = 5', () => {
  assert.equal(productInput(PRODUCT)[4], 5);
  return '5';
});
U('productInput()', 'variants không phải mảng', '{...PRODUCT, variants:"abc"}', 'throw 400 variants', () => throwsHttp(() => productInput({ ...PRODUCT, variants: 'abc' }), 400, /variants/));
U('productInput()', 'validVariant: stock âm', 'variants:[{id:"a",name:"A",stock:-1}]', 'throw 400 variants', () => throwsHttp(() => productInput({ ...PRODUCT, variants: [{ id: 'a', name: 'A', stock: -1 }] }), 400, /variants/));
U('productInput()', 'Trùng id biến thể (Set.size khác length)', 'variants:[{id:"a"..},{id:"a"..}]', 'throw 400 "variant ids must be unique"', () => throwsHttp(() => productInput({ ...PRODUCT, variants: [{ id: 'a', name: 'A', stock: 1 }, { id: 'a', name: 'B', stock: 1 }] }), 400, /unique/));
U('productInput()', 'variant.price = null được chấp nhận và bị bỏ khỏi JSON', 'variants:[{id:"a",name:"A",stock:1,price:null}]', 'variants JSON không có key price', () => {
  const v = JSON.parse(productInput({ ...PRODUCT, variants: [{ id: 'a', name: 'A', stock: 1, price: null }] })[8]);
  assert.deepEqual(v, [{ id: 'a', name: 'A', stock: 1 }]);
  return JSON.stringify(v);
});
U('productInput()', 'trim tên, lowercase danh mục; isFeatured chỉ nhận boolean true', '{...PRODUCT, name:"  X  ", category:" MEN ", isFeatured:"true"}', 'name="X", category="men", isFeatured=false', () => {
  const v = productInput({ ...PRODUCT, name: '  X  ', category: ' MEN ', isFeatured: 'true' });
  assert.equal(v[0], 'X');
  assert.equal(v[6], 'men');
  assert.equal(v[7], false);
  return `${v[0]} / ${v[6]} / ${v[7]}`;
});

G('FR-19 Kiểm tra địa chỉ');
U('addressInput()', 'a = a || {} → trường đầu tiên thiếu là name', 'undefined', 'throw 400 "address.name is required"', () => throwsHttp(() => addressInput(undefined), 400, /address\.name/));
U('addressInput()', 'Vòng lặp trường bắt buộc dừng ở postalCode', '{...ADDRESS, postalCode:undefined}', 'throw 400 "address.postalCode is required"', () => throwsHttp(() => addressInput({ ...ADDRESS, postalCode: undefined }), 400, /postalCode/));
U('addressInput()', 'line2 chỉ có khoảng trắng → không thêm key line2', '{...ADDRESS, line2:"   "}', 'Không có line2', () => {
  const a = addressInput({ ...ADDRESS, line2: '   ' });
  assert.equal('line2' in a, false);
  return JSON.stringify(a);
});

G('FR-13 Chọn biến thể / tồn kho');
const VP = { price: 20, stock: 0, variants: [{ id: 's', name: 'S', stock: 2 }, { id: 'm', name: 'M', stock: 3, price: 25.5 }] };
U('resolveItem()', 'Sản phẩm có biến thể nhưng không gửi variantId', 'variantProduct, null', 'throw 400 "variantId is required"', () => throwsHttp(() => resolveItem(VP, null), 400, /variantId/));
U('resolveItem()', 'variantId không có trong danh sách', 'variantProduct, "xl"', 'throw 404 "Variant not found"', () => throwsHttp(() => resolveItem(VP, 'xl'), 404, /Variant/));
U('resolveItem()', 'Biến thể có giá riêng → dùng giá biến thể', 'variantProduct, "m"', 'price=25.5, stock=3', () => {
  const r = resolveItem(VP, 'm');
  assert.deepEqual([r.price, r.stock], [25.5, 3]);
  return 'price=25.5 stock=3';
});
U('resolveItem()', 'Biến thể không có giá → ?? giá sản phẩm', 'variantProduct, "s"', 'price=20, stock=2', () => {
  const r = resolveItem(VP, 's');
  assert.deepEqual([r.price, r.stock], [20, 2]);
  return 'price=20 stock=2';
});
U('resolveItem()', 'Sản phẩm không biến thể nhưng gửi variantId', 'simpleProduct, "s"', 'throw 404', () => throwsHttp(() => resolveItem({ price: 10, stock: 5, variants: [] }, 's'), 404));
U('resolveItem()', 'Sản phẩm không biến thể → dùng tồn kho sản phẩm', 'simpleProduct, null', 'price=10, stock=5', () => {
  const r = resolveItem({ price: 10, stock: 5, variants: [] }, null);
  assert.deepEqual([r.price, r.stock, r.variant], [10, 5, null]);
  return 'price=10 stock=5';
});

// ======================= 2. Xác thực =======================
G('FR-36 Health');
A('GET /health', 'pool.query SELECT 1 thành công', ['GET', '/health'], 200, 'status="ok"', (b) => assert.equal(b.status, 'ok'));

G('FR-01 Đăng ký');
A('POST /auth/signup', '!str(name)', ['POST', '/auth/signup', { email: 'a@b.co', password: '123456' }], 400);
A('POST /auth/signup', '!isEmail(email): sai định dạng', ['POST', '/auth/signup', { name: 'A', email: 'abc', password: '123456' }], 400);
A('POST /auth/signup', 'password.length < 6 (biên 5)', ['POST', '/auth/signup', { name: 'A', email: 'five@wb.test', password: '12345' }], 400);
A('POST /auth/signup', 'Hợp lệ, password đúng 6 ký tự (biên); email chuẩn hóa chữ thường', ['POST', '/auth/signup', { name: 'New User', email: 'WB.New@Example.COM', password: '123456' }], 201,
  'email="wb.new@example.com", không trả password_hash', (b) => {
    assert.equal(b.user.email, 'wb.new@example.com');
    assert.equal('password_hash' in b.user, false);
    tok.newUser = b.token;
  });
U('POST /auth/signup', 'bcrypt.hash trước khi INSERT', 'SELECT password_hash của wb.new@example.com', 'Bắt đầu bằng $2 và khác "123456"', async () => {
  const h = (await pool.query("SELECT password_hash FROM users WHERE email='wb.new@example.com'")).rows[0].password_hash;
  assert.match(h, /^\$2[aby]\$/);
  return h.slice(0, 7) + '…';
});
A('POST /auth/signup', 'INSERT lỗi 23505 → 409 (email trùng khác hoa/thường)', ['POST', '/auth/signup', { name: 'Dup', email: 'wb.NEW@example.com', password: '123456' }], 409);
A('GET /coupons', 'Đăng ký tạo coupon WELCOME-xxxx cho user', ['GET', '/coupons', null, 'newUser'], 200, 'có mã WELCOME-', (b) => assert.ok(b.some((c) => /^WELCOME-/.test(c.code))));

G('FR-02 Đăng nhập');
A('POST /auth/login', 'Thiếu password', ['POST', '/auth/login', { email: 'customer@threadtheory.local' }], 400);
A('POST /auth/login', 'bcrypt.compare sai', ['POST', '/auth/login', { email: 'customer@threadtheory.local', password: 'wrong-pass' }], 401);
A('POST /auth/login', '!rows[0]: email không tồn tại', ['POST', '/auth/login', { email: 'nobody@wb.test', password: 'whatever' }], 401);
A('POST /auth/login', 'Email viết hoa được lowercase trước khi tìm', ['POST', '/auth/login', { email: 'CUSTOMER@THREADTHEORY.LOCAL', password: 'customer123' }], 200, 'không trả password_hash',
  (b) => assert.equal('password_hash' in b.user, false));
A('express.json()', 'Body JSON hỏng → body-parser 400', ['POST', '/auth/login', '{bad json'], 400);

G('FR-05 Hồ sơ / middleware auth');
A('auth()', 'Không có header Authorization', ['GET', '/auth/profile'], 401);
A('auth()', 'Header không khớp /^Bearer (.+)$/', ['GET', '/auth/profile', null, { header: 'Basic abc', label: 'Basic auth' }], 401);
A('auth()', 'jwt.verify ném lỗi: chuỗi rác', ['GET', '/auth/profile', null, 'garbage'], 401);
A('auth()', 'jwt.verify ném lỗi: sai chữ ký', ['GET', '/auth/profile', null, 'forged'], 401);
A('auth()', 'jwt.verify ném lỗi: hết hạn', ['GET', '/auth/profile', null, 'expired'], 401);
A('auth()', 'Token hợp lệ nhưng user không còn tồn tại', ['GET', '/auth/profile', null, 'ghost'], 401);
A('GET /auth/profile', 'Token hợp lệ → trả req.user', ['GET', '/auth/profile', null, 'cust'], 200, 'role="customer"', (b) => assert.equal(b.role, 'customer'));

G('FR-03/04 Đăng xuất & làm mới phiên');
U('POST /auth/refresh-token', 'Token hợp lệ → thu hồi jti cũ, cấp token mới', 'POST /api/auth/refresh-token [user mới đăng ký]', 'HTTP 200; token mới khác token cũ', async () => {
  tok.old = tok.newUser;
  const r = await call('POST', '/auth/refresh-token', null, 'old');
  assert.equal(r.status, 200);
  assert.notEqual(r.body.token, tok.old);
  tok.refreshed = r.body.token;
  return 'HTTP 200; token mới';
});
A('auth()', 'jti nằm trong revoked_tokens (token trước refresh)', ['GET', '/auth/profile', null, 'old'], 401);
A('auth()', 'Token sau refresh dùng được', ['GET', '/auth/profile', null, 'refreshed'], 200);
A('POST /auth/logout', 'Ghi jti vào revoked_tokens', ['POST', '/auth/logout', null, 'refreshed'], 200);
A('auth()', 'Token đã logout bị từ chối', ['GET', '/auth/profile', null, 'refreshed'], 401);
A('POST /auth/refresh-token', 'Không refresh được token đã thu hồi', ['POST', '/auth/refresh-token', null, 'refreshed'], 401);

// ======================= 3. Danh mục sản phẩm =======================
G('FR-07 Danh sách sản phẩm');
A('GET /products', 'Không tham số: page=1, limit=12, where rỗng', ['GET', '/products'], 200, 'total=15, totalPages=2, 12 sản phẩm', (b) => {
  assert.deepEqual([b.page, b.limit, b.total, b.totalPages, b.products.length], [1, 12, 15, 2, 12]);
});
A('GET /products', 'search ILIKE không phân biệt hoa thường', ['GET', '/products?search=MERINO'], 200, 'có "Merino Crew Sweater"', (b) => assert.ok(b.products.some((p) => p.name === 'Merino Crew Sweater')));
A('GET /products', 'search không khớp → total 0 nhưng totalPages tối thiểu 1', ['GET', '/products?search=zzzz'], 200, 'total=0, totalPages=1', (b) => assert.deepEqual([b.total, b.totalPages], [0, 1]));
A('GET /products', 'category được lowercase', ['GET', '/products?category=WBTEST'], 200, '2 sản phẩm wbtest', (b) => {
  assert.equal(b.total, 2);
  assert.ok(b.products.every((p) => p.category === 'wbtest'));
});
A('GET /products', 'minPrice hợp lệ → price >= ?', ['GET', '/products?minPrice=100'], 200, 'mọi giá ≥ 100', (b) => assert.ok(b.products.length && b.products.every((p) => p.price >= 100)));
A('GET /products', 'maxPrice hợp lệ → price <= ?', ['GET', '/products?maxPrice=25'], 200, 'mọi giá ≤ 25', (b) => assert.ok(b.products.length && b.products.every((p) => p.price <= 25)));
A('GET /products', 'minPrice không phải số → !Number.isFinite', ['GET', '/products?minPrice=abc'], 400);
A('GET /products', 'maxPrice âm → n < 0', ['GET', '/products?maxPrice=-1'], 400);
A('GET /products', "minPrice = '' → continue (bỏ qua)", ['GET', '/products?minPrice='], 200, 'total=15', (b) => assert.equal(b.total, 15));
A('GET /products', 'inStock=true loại sản phẩm stock 0 không biến thể', ['GET', '/products?inStock=true&category=wbsolo'], 200, 'total=0', (b) => assert.equal(b.total, 0));
A('GET /products', 'inStock=true giữ sản phẩm stock 0 nhưng biến thể còn hàng (EXISTS)', ['GET', '/products?inStock=true&category=wbtest'], 200, 'có WB Variant', (b) => assert.ok(b.products.some((p) => p.id === ids.V)));
A('GET /products', 'sort=price_asc', ['GET', '/products?sort=price_asc&limit=50'], 200, 'giá không giảm', (b) => assert.ok(b.products.every((p, i, a) => !i || a[i - 1].price <= p.price)));
A('GET /products', 'sort=price_desc', ['GET', '/products?sort=price_desc&limit=50'], 200, 'giá không tăng', (b) => assert.ok(b.products.every((p, i, a) => !i || a[i - 1].price >= p.price)));
A('GET /products', 'sort=name', ['GET', '/products?sort=name&category=wbtest'], 200, '["WB Simple","WB Variant"]', (b) => assert.deepEqual(b.products.map((p) => p.name), ['WB Simple', 'WB Variant']));
A('GET /products', 'sort không thuộc SORTS', ['GET', '/products?sort=bogus'], 400);
A('GET /products', 'page=0 → max(1,…); limit=1000 → min(50,…)', ['GET', '/products?page=0&limit=1000'], 200, 'page=1, limit=50', (b) => assert.deepEqual([b.page, b.limit], [1, 50]));
A('GET /products', 'page vượt quá số trang → OFFSET lớn', ['GET', '/products?page=999'], 200, 'products=[]', (b) => assert.equal(b.products.length, 0));
A('GET /products', 'categories DISTINCT', ['GET', '/products'], 200, 'có wbtest và wbsolo', (b) => assert.ok(b.categories.includes('wbtest') && b.categories.includes('wbsolo')));

G('FR-09 Nổi bật & gợi ý');
A('GET /products/featured', 'WHERE is_featured', ['GET', '/products/featured'], 200, 'mọi sản phẩm is_featured=true', (b) => assert.ok(b.length && b.every((p) => p.is_featured)));
A('GET /products/recommendations', 'productId hợp lệ, cùng danh mục, loại chính nó', ['GET', '/products/recommendations?productId={P}'], 200, 'chỉ có WB Variant', (b) => assert.deepEqual(b.map((p) => p.id), [ids.V]));
A('GET /products/recommendations', 'Danh mục không còn sản phẩm khác → rows rỗng → fallback ngẫu nhiên', ['GET', '/products/recommendations?productId={Z}'], 200, '4 sản phẩm', (b) => assert.equal(b.length, 4));
A('GET /products/recommendations', 'productId không phải UUID → bỏ qua nhánh if', ['GET', '/products/recommendations?productId=abc'], 200, '4 sản phẩm', (b) => assert.equal(b.length, 4));
A('GET /products/category/:category', 'Tham số được lowercase', ['GET', '/products/category/WBTEST'], 200, '2 sản phẩm', (b) => assert.equal(b.length, 2));
A('GET /products/category/:category', 'Danh mục không tồn tại', ['GET', '/products/category/unknown'], 200, '[]', (b) => assert.deepEqual(b, []));

G('FR-08 Chi tiết sản phẩm');
A('findProduct()', 'UUID hợp lệ, tồn tại', ['GET', '/products/{V}'], 200, '2 biến thể', (b) => assert.equal(b.variants.length, 2));
A('findProduct()', '!UUID.test(id)', ['GET', '/products/abc'], 404);
A('findProduct()', 'UUID hợp lệ nhưng !rows[0]', ['GET', '/products/{RANDOM}'], 404);

// ======================= 4. Quản trị sản phẩm =======================
G('FR-10/11/12 Quản trị sản phẩm');
A('POST /products', 'auth(): không token', ['POST', '/products', PRODUCT], 401);
A('admin()', "req.user.role !== 'admin'", ['POST', '/products', PRODUCT, 'cust'], 403);
A('POST /products', 'productInput ném 400: thiếu name', ['POST', '/products', { ...PRODUCT, name: '' }, 'admin'], 400);
A('POST /products', 'productInput ném 400: biến thể sai kiểu', ['POST', '/products', { ...PRODUCT, variants: [{ id: 'a' }] }, 'admin'], 400);
A('POST /products', 'Hợp lệ → INSERT', ['POST', '/products', PRODUCT, 'admin'], 201, 'category="wbnew", is_featured=false', (b) => {
  assert.equal(b.category, 'wbnew');
  assert.equal(b.is_featured, false);
  ids.NEW = b.id;
});
A('PUT /products/:id', 'admin(): customer', ['PUT', '/products/{NEW}', PRODUCT, 'cust'], 403);
A('PUT /products/:id', 'Kiểm tra body trước khi tìm sản phẩm', ['PUT', '/products/{NEW}', { ...PRODUCT, stock: -1 }, 'admin'], 400);
A('PUT /products/:id', 'Body hợp lệ nhưng sản phẩm không tồn tại', ['PUT', '/products/{RANDOM}', PRODUCT, 'admin'], 404);
A('PUT /products/:id', 'Hợp lệ → UPDATE', ['PUT', '/products/{NEW}', { ...PRODUCT, price: 15 }, 'admin'], 200, 'price=15', (b) => assert.equal(b.price, 15));
A('PATCH /products/:id/feature', 'isFeatured không phải boolean → đảo trạng thái', ['PATCH', '/products/{NEW}/feature', {}, 'admin'], 200, 'is_featured=true', (b) => assert.equal(b.is_featured, true));
A('PATCH /products/:id/feature', 'isFeatured boolean → đặt giá trị cụ thể', ['PATCH', '/products/{NEW}/feature', { isFeatured: false }, 'admin'], 200, 'is_featured=false', (b) => assert.equal(b.is_featured, false));
A('PATCH /products/:id/feature', 'Sản phẩm không tồn tại', ['PATCH', '/products/{RANDOM}/feature', {}, 'admin'], 404);
A('DELETE /products/:id', 'admin(): customer', ['DELETE', '/products/{NEW}', null, 'cust'], 403);
A('DELETE /products/:id', 'Xóa thành công', ['DELETE', '/products/{NEW}', null, 'admin'], 200);
A('DELETE /products/:id', 'Xóa lần 2 → findProduct 404', ['DELETE', '/products/{NEW}', null, 'admin'], 404);

// ======================= 5. Giỏ hàng =======================
G('FR-13/14/15 Giỏ hàng');
A('GET /cart', 'auth(): không token', ['GET', '/cart'], 401);
A('loadCart()', 'Giỏ rỗng → items [] và subtotal 0', ['GET', '/cart', null, 'cust'], 200, 'items=[], subtotal=0', (b) => assert.deepEqual(b, { items: [], subtotal: 0 }));
A('POST /cart', '!isInt(quantity,1): quantity = 0 (biên)', ['POST', '/cart', { productId: '{P}', quantity: 0 }, 'cust'], 400);
A('POST /cart', '!isInt: quantity = 1.5', ['POST', '/cart', { productId: '{P}', quantity: 1.5 }, 'cust'], 400);
A('POST /cart', '!isInt: quantity là chuỗi "2"', ['POST', '/cart', { productId: '{P}', quantity: '2' }, 'cust'], 400);
A('POST /cart', 'findProduct: productId không phải UUID', ['POST', '/cart', { productId: 'x', quantity: 1 }, 'cust'], 404);
A('POST /cart', 'resolveItem: sản phẩm biến thể thiếu variantId', ['POST', '/cart', { productId: '{V}', quantity: 1 }, 'cust'], 400);
A('POST /cart', 'resolveItem: variantId không tồn tại', ['POST', '/cart', { productId: '{V}', variantId: 'xl', quantity: 1 }, 'cust'], 404);
A('POST /cart', 'resolveItem: sản phẩm thường nhưng gửi variantId', ['POST', '/cart', { productId: '{P}', variantId: 's', quantity: 1 }, 'cust'], 404);
A('POST /cart', 'existing(0) + quantity(6) > stock(5)', ['POST', '/cart', { productId: '{P}', quantity: 6 }, 'cust'], 400);
A('POST /cart', 'Thêm mới (INSERT)', ['POST', '/cart', { productId: '{P}', quantity: 2 }, 'cust'], 201, 'subtotal=20', (b) => assert.equal(b.subtotal, 20));
A('POST /cart', 'ON CONFLICT cộng dồn; existing+qty = stock (biên)', ['POST', '/cart', { productId: '{P}', quantity: 3 }, 'cust'], 201, 'quantity=5', (b) => assert.equal(b.items[0].quantity, 5));
A('POST /cart', 'existing(5) + 1 > stock(5)', ['POST', '/cart', { productId: '{P}', quantity: 1 }, 'cust'], 400);
A('POST /cart', 'Biến thể có giá riêng', ['POST', '/cart', { productId: '{V}', variantId: 'm', quantity: 1 }, 'cust'], 201, 'giá dòng M = 25.5', (b) => assert.equal(b.items.find((i) => i.variant_id === 'm').price, 25.5));
A('POST /cart', 'Biến thể không có giá → giá sản phẩm', ['POST', '/cart', { productId: '{V}', variantId: 's', quantity: 1 }, 'cust'], 201, 'giá dòng S = 20', (b) => assert.equal(b.items.find((i) => i.variant_id === 's').price, 20));
A('POST /cart', 'Tồn kho biến thể được ưu tiên: 1 + 2 > stock S(2)', ['POST', '/cart', { productId: '{V}', variantId: 's', quantity: 2 }, 'cust'], 400);
A('loadCart()', 'Nhiều dòng, subtotal tính theo cent', ['GET', '/cart', null, 'cust'], 200, '3 dòng, subtotal=95.5', (b) => assert.deepEqual([b.items.length, b.subtotal], [3, 95.5]));
A('PUT /cart/:productId', '!isInt(quantity,1)', ['PUT', '/cart/{P}', { quantity: 0 }, 'cust'], 400);
A('PUT /cart/:productId', '!inCart.rowCount: sản phẩm không trong giỏ', ['PUT', '/cart/{Z}', { quantity: 1 }, 'cust'], 404);
A('PUT /cart/:productId', 'quantity > stock', ['PUT', '/cart/{P}', { quantity: 6 }, 'cust'], 400);
A('PUT /cart/:productId', 'Cập nhật hợp lệ', ['PUT', '/cart/{P}', { quantity: 4 }, 'cust'], 200, 'subtotal=85.5', (b) => assert.equal(b.subtotal, 85.5));
A('loadCart()', 'Cô lập: WHERE user_id của customer B', ['GET', '/cart', null, 'cust2'], 200, 'items=[]', (b) => assert.equal(b.items.length, 0));
A('PUT /cart/:productId', 'Cô lập: customer B sửa dòng của A → không thấy', ['PUT', '/cart/{P}', { quantity: 1 }, 'cust2'], 404);
A('DELETE /cart/:productId', 'Xóa dòng biến thể theo ?variantId', ['DELETE', '/cart/{V}?variantId=s', null, 'cust'], 200, 'còn 2 dòng, subtotal=65.5', (b) => assert.deepEqual([b.items.length, b.subtotal], [2, 65.5]));
U('DELETE /cart', 'Cô lập: customer B xóa giỏ của mình không ảnh hưởng A', 'DELETE /api/cart [customer B] rồi GET /api/cart [customer A]', 'Giỏ A vẫn 2 dòng', async () => {
  assert.equal((await call('DELETE', '/cart', null, 'cust2')).status, 200);
  const r = await call('GET', '/cart', null, 'cust');
  assert.equal(r.body.items.length, 2);
  return 'HTTP 200; giỏ A còn 2 dòng';
});

// ======================= 6. Tài khoản =======================
G('FR-16 Hồ sơ & địa chỉ');
A('PUT /account/profile', '!str(name): chỉ khoảng trắng', ['PUT', '/account/profile', { name: '   ' }, 'cust'], 400);
A('PUT /account/profile', 'Hợp lệ → trim', ['PUT', '/account/profile', { name: '  WB Customer  ' }, 'cust'], 200, 'name="WB Customer"', (b) => assert.equal(b.name, 'WB Customer'));
A('POST /account/addresses', 'addressInput: thiếu city', ['POST', '/account/addresses', { ...ADDRESS, city: '' }, 'cust'], 400);
A('POST /account/addresses', 'Hợp lệ → nối vào JSONB, sinh id', ['POST', '/account/addresses', ADDRESS, 'cust'], 201, '1 địa chỉ có id', (b) => {
  assert.equal(b.length, 1);
  ids.ADDR = b[0].id;
});
A('DELETE /account/addresses/:id', 'rest.length === addresses.length → không tìm thấy', ['DELETE', '/account/addresses/{RANDOM}', null, 'cust'], 404);
A('DELETE /account/addresses/:id', 'Cô lập: B xóa địa chỉ của A', ['DELETE', '/account/addresses/{ADDR}', null, 'cust2'], 404);
A('DELETE /account/addresses/:id', 'Xóa thành công', ['DELETE', '/account/addresses/{ADDR}', null, 'cust'], 200, '[]', (b) => assert.deepEqual(b, []));

G('FR-17 Yêu thích');
A('POST /account/wishlist/:productId', 'DELETE rowCount 0 → INSERT (bật)', ['POST', '/account/wishlist/{P}', null, 'cust'], 200, 'inWishlist=true', (b) => assert.equal(b.inWishlist, true));
A('GET /account/wishlist', 'JOIN sản phẩm theo user', ['GET', '/account/wishlist', null, 'cust'], 200, 'chứa WB Simple', (b) => assert.ok(b.some((p) => p.id === ids.P)));
A('POST /account/wishlist/:productId', 'DELETE rowCount 1 → tắt', ['POST', '/account/wishlist/{P}', null, 'cust'], 200, 'inWishlist=false', (b) => assert.equal(b.inWishlist, false));
A('POST /account/wishlist/:productId', 'findProduct 404', ['POST', '/account/wishlist/abc', null, 'cust'], 404);
A('GET /account/wishlist', 'Cô lập theo user', ['GET', '/account/wishlist', null, 'cust2'], 200, '[]', (b) => assert.deepEqual(b, []));

// ======================= 7. Coupon =======================
G('FR-18 Coupon');
A('GET /coupons', 'Lọc is_active AND expires_at > now()', ['GET', '/coupons', null, 'cust'], 200, 'có SAVE10, không có EXPIRED5/DISABLED20', (b) => {
  const codes = b.map((c) => c.code);
  assert.ok(codes.includes('SAVE10') && !codes.includes('EXPIRED5') && !codes.includes('DISABLED20'));
});
A('findCoupon()', '!str(code)', ['POST', '/coupons/validate', {}, 'cust'], 400);
A('findCoupon()', 'upper(code) so khớp không phân biệt hoa thường', ['POST', '/coupons/validate', { code: 'save10' }, 'cust'], 200, 'discount_percent=10', (b) => assert.equal(b.discount_percent, 10));
A('findCoupon()', 'expires_at <= now()', ['POST', '/coupons/validate', { code: 'EXPIRED5' }, 'cust'], 400);
A('findCoupon()', 'is_active = false', ['POST', '/coupons/validate', { code: 'DISABLED20' }, 'cust'], 400);
A('findCoupon()', 'user_id khác người dùng hiện tại', ['POST', '/coupons/validate', { code: 'ADMINONLY' }, 'cust'], 400);

// ======================= 8. Checkout =======================
G('FR-19/20/21 Checkout');
A('create-checkout-session', 'addressInput(undefined)', ['POST', '/payments/create-checkout-session', {}, 'cust'], 400);
A('create-checkout-session', 'Địa chỉ thiếu country', ['POST', '/payments/create-checkout-session', { address: { ...ADDRESS, country: ' ' } }, 'cust'], 400);
A('create-checkout-session', '!cart.items.length', ['POST', '/payments/create-checkout-session', { address: ADDRESS }, 'cust2'], 400, '"Cart is empty"');
A('create-checkout-session', 'couponCode có nhưng không hợp lệ', ['POST', '/payments/create-checkout-session', { address: ADDRESS, couponCode: 'NOPE' }, 'cust'], 400);
A('create-checkout-session', 'Coupon thuộc tài khoản khác', ['POST', '/payments/create-checkout-session', { address: ADDRESS, couponCode: 'ADMINONLY' }, 'cust'], 400);
U('create-checkout-session', 'cart.items.find(quantity > available): tồn kho giảm sau khi thêm giỏ', 'UPDATE stock P=3 (giỏ có 4) rồi tạo session [customer A]', 'HTTP 400 "Not enough stock"', async () => {
  await pool.query('UPDATE products SET stock=3 WHERE id=$1', [ids.P]);
  try {
    const r = await call('POST', '/payments/create-checkout-session', { address: ADDRESS }, 'cust');
    assert.equal(r.status, 400);
    assert.match(r.body.message, /Not enough stock/);
    return `HTTP 400 "${r.body.message}"`;
  } finally {
    await pool.query('UPDATE products SET stock=5 WHERE id=$1', [ids.P]);
  }
});
A('create-checkout-session', 'Hợp lệ + coupon SAVE10: 4×10 + 25.5 = 65.5, giảm 6.55', ['POST', '/payments/create-checkout-session', { address: ADDRESS, couponCode: 'SAVE10' }, 'cust'], 201,
  'subtotal=65.5, discount=6.55, total=58.95', (b) => {
    assert.deepEqual([b.subtotal, b.discount, b.total], [65.5, 6.55, 58.95]);
    ids.S1 = b.sessionId;
  });
A('checkout-success', '!UUID.test(sessionId)', ['POST', '/payments/checkout-success', { sessionId: 'abc' }, 'cust'], 400);
A('checkout-success', 'Session không tồn tại', ['POST', '/payments/checkout-success', { sessionId: '{RANDOM}' }, 'cust'], 404);
A('checkout-success', 'Session của user khác (WHERE user_id)', ['POST', '/payments/checkout-success', { sessionId: '{S1}' }, 'cust2'], 404);
A('checkout-success', 'Tạo đơn trong giao dịch', ['POST', '/payments/checkout-success', { sessionId: '{S1}' }, 'cust'], 200, 'status=processing, payment=paid, total=58.95', (b) => {
  assert.deepEqual([b.status, b.payment_status, b.total], ['processing', 'paid', 58.95]);
  ids.O1 = b.id;
});
U('adjustStock(-1)', 'Trừ tồn kho sản phẩm thường và biến thể', 'SELECT stock P, variants V sau khi đặt', 'P: 5→1, V.M: 3→2', async () => {
  assert.equal((await stockOf(ids.P)).stock, 1);
  assert.equal(await variantStock(ids.V, 'm'), 2);
  return 'P=1, V.M=2';
});
A('checkout-success', 'DELETE cart_items sau khi tạo đơn', ['GET', '/cart', null, 'cust'], 200, 'giỏ rỗng', (b) => assert.equal(b.items.length, 0));
U('checkout-success', 's.order_id đã có → trả lại đơn cũ (idempotent)', 'POST /api/payments/checkout-success lần 2 {S1}', 'Cùng order id, tồn kho P vẫn 1', async () => {
  const r = await call('POST', '/payments/checkout-success', { sessionId: ids.S1 }, 'cust');
  assert.equal(r.status, 200);
  assert.equal(r.body.id, ids.O1);
  assert.equal((await stockOf(ids.P)).stock, 1);
  return 'HTTP 200; cùng đơn, stock không đổi';
});
U('orders.products snapshot', 'Đơn lưu giá tại thời điểm đặt', 'UPDATE price P=99 rồi GET /api/orders/{O1}', 'Giá P trong đơn vẫn 10', async () => {
  await pool.query('UPDATE products SET price=99 WHERE id=$1', [ids.P]);
  try {
    const r = await call('GET', `/orders/${ids.O1}`, null, 'cust');
    assert.equal(r.body.products.find((p) => p.productId === ids.P).price, 10);
    return 'price=10';
  } finally {
    await pool.query('UPDATE products SET price=10 WHERE id=$1', [ids.P]);
  }
});
U('adjustStock(-1)', 'Hết hàng lúc xác nhận → 409 và ROLLBACK', 'B thêm P×1, tạo session, đặt stock P=0, xác nhận', 'HTTP 409, B không có đơn nào', async () => {
  assert.equal((await call('POST', '/cart', { productId: ids.P, quantity: 1 }, 'cust2')).status, 201);
  const s = await call('POST', '/payments/create-checkout-session', { address: ADDRESS }, 'cust2');
  await pool.query('UPDATE products SET stock=0 WHERE id=$1', [ids.P]);
  try {
    const r = await call('POST', '/payments/checkout-success', { sessionId: s.body.sessionId }, 'cust2');
    assert.equal(r.status, 409);
    assert.equal((await call('GET', '/orders', null, 'cust2')).body.length, 0);
    return `HTTP 409 "${r.body.message}"; không tạo đơn`;
  } finally {
    await pool.query('UPDATE products SET stock=1 WHERE id=$1', [ids.P]);
    await call('DELETE', '/cart', null, 'cust2');
  }
});

// ======================= 9. Đơn hàng =======================
G('FR-22/23/24/25 Đơn hàng');
A('GET /orders', 'WHERE user_id = người gọi', ['GET', '/orders', null, 'cust'], 200, '1 đơn', (b) => assert.equal(b.length, 1));
A('GET /orders/admin', 'admin(): customer', ['GET', '/orders/admin', null, 'cust'], 403);
A('GET /orders/admin', 'Admin xem toàn hệ thống', ['GET', '/orders/admin', null, 'admin'], 200, 'có user_email', (b) => assert.ok(b.length && b[0].user_email));
A('GET /orders/admin', 'status lọc không hợp lệ', ['GET', '/orders/admin?status=bogus', null, 'admin'], 400);
A('findOrder()', 'Không phải chủ đơn, không phải admin', ['GET', '/orders/{O1}', null, 'cust2'], 403);
A('findOrder()', 'role admin được xem đơn của người khác', ['GET', '/orders/{O1}', null, 'admin'], 200);
A('findOrder()', '!UUID.test(id)', ['GET', '/orders/abc', null, 'cust'], 404);
A('PATCH /orders/:id/status', 'admin(): customer', ['PATCH', '/orders/{O1}/status', { status: 'shipped' }, 'cust'], 403);
A('PATCH /orders/:id/status', 'status không thuộc ORDER_STATUSES', ['PATCH', '/orders/{O1}/status', { status: 'lost' }, 'admin'], 400);
A('PATCH /orders/:id/status', 'Chuyển nhảy bước processing → delivered', ['PATCH', '/orders/{O1}/status', { status: 'delivered' }, 'admin'], 400);
A('PATCH /orders/:id/status', 'processing → shipped, ship=true lưu vận đơn', ['PATCH', '/orders/{O1}/status', { status: 'shipped', trackingNumber: ' VN123 ', carrier: 'GHN' }, 'admin'], 200,
  'tracking="VN123", carrier="GHN"', (b) => assert.deepEqual([b.status, b.tracking_number, b.carrier], ['shipped', 'VN123', 'GHN']));
A('POST /orders/:id/cancel', "o.status !== 'processing'", ['POST', '/orders/{O1}/cancel', null, 'cust'], 400);
A('PATCH /orders/:id/status', 'shipped → delivered; ship=false, COALESCE giữ vận đơn', ['PATCH', '/orders/{O1}/status', { status: 'delivered', trackingNumber: 'IGNORED' }, 'admin'], 200,
  'tracking vẫn "VN123"', (b) => assert.deepEqual([b.status, b.tracking_number], ['delivered', 'VN123']));
A('PATCH /orders/:id/status', "delivered → refunded → payment_status='refunded'", ['PATCH', '/orders/{O1}/status', { status: 'refunded' }, 'admin'], 200, 'payment_status=refunded', (b) => assert.equal(b.payment_status, 'refunded'));
A('PATCH /orders/:id/status', 'TRANSITIONS[refunded] undefined → [] (trạng thái cuối)', ['PATCH', '/orders/{O1}/status', { status: 'processing' }, 'admin'], 400);
U('POST /orders/:id/cancel', 'findOrder ép role customer: người khác hủy → 403', 'A đặt O2 (P×1); B hủy O2', 'HTTP 403', async () => {
  ids.O2 = (await placeOrder('cust', [{ productId: ids.P, quantity: 1 }])).id;
  const r = await call('POST', `/orders/${ids.O2}/cancel`, null, 'cust2');
  assert.equal(r.status, 403);
  return 'HTTP 403';
});
U('POST /orders/:id/cancel', 'Chủ đơn hủy đơn processing → adjustStock(+1) hoàn kho', 'POST /api/orders/{O2}/cancel [customer A]', 'cancelled + refunded; stock P 0→1', async () => {
  assert.equal((await stockOf(ids.P)).stock, 0);
  const r = await call('POST', `/orders/${ids.O2}/cancel`, null, 'cust');
  assert.equal(r.status, 200);
  assert.deepEqual([r.body.status, r.body.payment_status], ['cancelled', 'refunded']);
  assert.equal((await stockOf(ids.P)).stock, 1);
  return 'HTTP 200; cancelled/refunded; stock=1';
});
A('POST /orders/:id/cancel', 'Hủy lần 2: status cancelled', ['POST', '/orders/{O2}/cancel', null, 'cust'], 400);

// ======================= 10. Đánh giá =======================
G('FR-26/27/28 Đánh giá');
A('GET /account/reviews/:productId', 'Chưa có đánh giá approved → average 0', ['GET', '/account/reviews/{P}'], 200, 'count=0, average=0', (b) => assert.deepEqual([b.count, b.average], [0, 0]));
A('POST /account/reviews/:productId', 'auth(): không token', ['POST', '/account/reviews/{P}', { rating: 5, comment: 'x' }], 401);
A('POST /account/reviews/:productId', 'rating ngoài [1,5] (biên 6)', ['POST', '/account/reviews/{P}', { rating: 6, comment: 'x' }, 'cust'], 400);
A('POST /account/reviews/:productId', 'rating không nguyên 4.5', ['POST', '/account/reviews/{P}', { rating: 4.5, comment: 'x' }, 'cust'], 400);
A('POST /account/reviews/:productId', 'Chưa từng mua → bought.rowCount 0', ['POST', '/account/reviews/{P}', { rating: 5, comment: 'x' }, 'cust2'], 403);
A('POST /account/reviews/:productId', 'Chỉ có đơn refunded/cancelled chứa sản phẩm → không tính', ['POST', '/account/reviews/{P}', { rating: 5, comment: 'x' }, 'cust'], 403);
U('POST /account/reviews/:productId', 'Có đơn processing chứa sản phẩm → INSERT pending', 'A đặt O3 (V size M) rồi đánh giá V 5 sao', 'HTTP 201, status=pending', async () => {
  await placeOrder('cust', [{ productId: ids.V, variantId: 'm', quantity: 1 }]);
  const r = await call('POST', `/account/reviews/${ids.V}`, { rating: 5, title: 'Great', comment: 'Fits well' }, 'cust');
  assert.equal(r.status, 201);
  assert.equal(r.body.status, 'pending');
  ids.REV = r.body.id;
  return 'HTTP 201; pending';
});
A('POST /account/reviews/:productId', 'UNIQUE(product_id,user_id) → 23505 → 409', ['POST', '/account/reviews/{V}', { rating: 4, comment: 'again' }, 'cust'], 409);
A('GET /account/reviews/:productId', "Chỉ lấy status='approved' (đánh giá pending bị ẩn)", ['GET', '/account/reviews/{V}'], 200, 'count=0', (b) => assert.equal(b.count, 0));
U('PATCH /reviews/:id', 'Admin duyệt → xuất hiện công khai', 'PATCH /api/reviews/{REV} {status:"approved"} rồi GET công khai', 'count=1, average=5', async () => {
  assert.equal((await call('PATCH', `/reviews/${ids.REV}`, { status: 'approved' }, 'admin')).status, 200);
  const r = await call('GET', `/account/reviews/${ids.V}`);
  assert.deepEqual([r.body.count, r.body.average], [1, 5]);
  return 'count=1, average=5';
});
A('PATCH /reviews/:id', 'status không thuộc pending/approved/rejected', ['PATCH', '/reviews/{REV}', { status: 'bad' }, 'admin'], 400);
A('DELETE /reviews/:id', 'rowCount 0 → 404', ['DELETE', '/reviews/{RANDOM}', null, 'admin'], 404);

// ======================= 11. Hỏi đáp =======================
G('FR-29 Hỏi đáp');
A('POST /questions/:productId', 'auth(): không token', ['POST', '/questions/{P}', { question: 'Size?' }], 401);
A('POST /questions/:productId', '!str(question)', ['POST', '/questions/{P}', { question: ' ' }, 'cust'], 400);
A('POST /questions/:productId', 'Hợp lệ → INSERT', ['POST', '/questions/{P}', { question: 'Có size XXL không?' }, 'cust'], 201, 'answer=null', (b) => {
  assert.equal(b.answer, null);
  ids.QQ = b.id;
});
A('PATCH /questions/:id/answer', '!str(answer)', ['PATCH', '/questions/{QQ}/answer', { answer: '' }, 'admin'], 400);
U('PATCH /questions/:id/answer', 'Admin trả lời → answered_at, công khai thấy câu trả lời', 'PATCH answer rồi GET /api/questions/{P}', 'answer hiển thị', async () => {
  const r = await call('PATCH', `/questions/${ids.QQ}/answer`, { answer: 'Chưa có ạ' }, 'admin');
  assert.equal(r.status, 200);
  assert.ok(r.body.answered_at);
  const pub = await call('GET', `/questions/${ids.P}`);
  assert.equal(pub.body[0].answer, 'Chưa có ạ');
  return 'HTTP 200; answer công khai';
});

// ======================= 12. Hỗ trợ =======================
G('FR-30/31/32 Hỗ trợ & bản tin');
A('POST /support/contact', '!isEmail(email)', ['POST', '/support/contact', { name: 'A', email: 'bad', subject: 'S', message: 'M' }], 400);
A('POST /support/contact', 'Hợp lệ → status mặc định new', ['POST', '/support/contact', { name: 'A', email: 'A@WB.test', subject: 'Hỏi', message: 'Nội dung' }], 201, 'status=new, email lowercase', (b) => {
  assert.deepEqual([b.status, b.email], ['new', 'a@wb.test']);
});
A('PATCH /support/contact/:id', 'status không thuộc new/in_progress/resolved', ['PATCH', '/support/contact/{RANDOM}', { status: 'done' }, 'admin'], 400);
A('POST /support/unsubscribe', 'UPDATE không có dòng → 404', ['POST', '/support/unsubscribe', { email: 'never@wb.test' }], 404);
U('POST /support/newsletters', 'recipient_count = count(subscribed)', 'subscribe x@wb.test; unsubscribe fan@example.com; tạo newsletter', 'recipient_count = số subscriber đang subscribed', async () => {
  assert.equal((await call('POST', '/support/subscribe', { email: 'x@wb.test' })).status, 201);
  assert.equal((await call('POST', '/support/unsubscribe', { email: 'fan@example.com' })).status, 200);
  const n = await call('POST', '/support/newsletters', { subject: 'Sale', content: '<p>Hi</p>' }, 'admin');
  const expected = (await pool.query("SELECT count(*) FROM subscribers WHERE status='subscribed'")).rows[0].count;
  assert.equal(n.status, 201);
  assert.equal(n.body.recipient_count, expected);
  return `HTTP 201; recipient_count=${n.body.recipient_count}`;
});

// ======================= 13. Quản trị khách hàng, thông báo, thống kê =======================
G('FR-33 Quản lý khách hàng');
A('GET /account/admin/customers', 'search ILIKE tên/email', ['GET', '/account/admin/customers?search=cust2', null, 'admin'], 200, '1 kết quả cust2@wb.test', (b) => {
  assert.deepEqual(b.map((c) => c.email), ['cust2@wb.test']);
});
A('findCustomer()', 'UUID hợp lệ nhưng không phải customer', ['GET', '/account/admin/customers/{RANDOM}', null, 'admin'], 404);
U('POST /account/admin/customers/:id/reset-password', 'Đặt mật khẩu tạm → đăng nhập được bằng mật khẩu đó', 'reset cho customer B rồi login', 'Login HTTP 200', async () => {
  const id = (await pool.query("SELECT id FROM users WHERE email='cust2@wb.test'")).rows[0].id;
  const r = await call('POST', `/account/admin/customers/${id}/reset-password`, null, 'admin');
  assert.equal(r.status, 200);
  const l = await call('POST', '/auth/login', { email: 'cust2@wb.test', password: r.body.temporaryPassword });
  assert.equal(l.status, 200);
  return 'HTTP 200; login bằng mật khẩu tạm OK';
});

G('FR-35 Thông báo');
U('PATCH /notifications/:id/read', 'WHERE user_id: không đánh dấu được thông báo của người khác', 'B đánh dấu một thông báo của A', 'HTTP 404', async () => {
  const id = (await pool.query("SELECT n.id FROM notifications n JOIN users u ON u.id=n.user_id WHERE u.email='customer@threadtheory.local' LIMIT 1")).rows[0].id;
  const r = await call('PATCH', `/notifications/${id}/read`, null, 'cust2');
  assert.equal(r.status, 404);
  return 'HTTP 404';
});
U('PATCH /notifications/read-all', 'Đánh dấu tất cả → unread = 0', 'PATCH read-all rồi GET /api/notifications [customer A]', 'updated ≥ 1, unread = 0', async () => {
  const r = await call('PATCH', '/notifications/read-all', null, 'cust');
  assert.ok(r.body.updated >= 1);
  assert.equal((await call('GET', '/notifications', null, 'cust')).body.unread, 0);
  return `updated=${r.body.updated}, unread=0`;
});

G('FR-34 Thống kê');
A('GET /analytics', 'Đơn cancelled không tính; doanh thu bỏ cancelled/refunded', ['GET', '/analytics', null, 'admin'], 200, 'users=3, orders=2, revenue=25.5', (b) => {
  assert.deepEqual([b.users, b.orders, b.revenue], [3, 2, 25.5]);
});

// ======================= runner =======================
before(async () => {
  assertTestDatabase();
  await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  await migrate();
  await seed();
  server = app.listen(0);
  base = `http://localhost:${server.address().port}`;

  const login = async (email, password) => (await call('POST', '/auth/login', { email, password })).body.token;
  tok.admin = await login('admin@threadtheory.local', 'admin123');
  tok.cust = await login('customer@threadtheory.local', 'customer123');
  tok.cust2 = (await call('POST', '/auth/signup', { name: 'Customer B', email: 'cust2@wb.test', password: 'secret2' })).body.token;

  const insert = (name, price, stock, category, variants = []) => pool.query(
    'INSERT INTO products (name, description, price, stock, image, category, variants) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [name, 'fixture', price, stock, '/images/tee-black.svg', category, JSON.stringify(variants)]).then((r) => r.rows[0].id);
  ids.P = await insert('WB Simple', 10, 5, 'wbtest');
  ids.V = await insert('WB Variant', 20, 0, 'wbtest', VP.variants);
  ids.Z = await insert('WB Zero', 5, 0, 'wbsolo');

  const custId = (await pool.query("SELECT id FROM users WHERE email='customer@threadtheory.local'")).rows[0].id;
  tok.expired = jwt.sign({ sub: custId, role: 'customer', jti: crypto.randomUUID(), exp: Math.floor(Date.now() / 1000) - 60 }, 'wb-secret');
  tok.forged = jwt.sign({ sub: custId, role: 'admin', jti: crypto.randomUUID() }, 'other-secret');
  tok.ghost = jwt.sign({ sub: crypto.randomUUID(), role: 'customer', jti: crypto.randomUUID() }, 'wb-secret');
  tok.garbage = 'not.a.jwt';
});

cases.forEach((c, i) => {
  c.id = `WB-${String(i + 1).padStart(3, '0')}`;
  test(`${c.id} [${c.unit}] ${c.branch}`, async () => {
    try {
      c.actual = await c.fn();
      c.result = 'Pass';
    } catch (e) {
      c.actual = e.message.split('\n')[0];
      c.result = 'Fail';
      throw e;
    }
  });
});

test('Bộ test có đúng 200 case', () => assert.equal(cases.length, 200));

after(async () => {
  server?.close();
  await pool.end();
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['ID', 'Yêu cầu', 'Đơn vị / hàm', 'Nhánh / đường đi kiểm thử', 'Dữ liệu vào', 'Kết quả mong đợi', 'Kết quả thực tế', 'Trạng thái'];
  const rows = cases.map((c) => [c.id, c.group, c.unit, c.branch, c.input, c.expected, c.actual, c.result || 'Not run']);
  const dir = path.join(__dirname, '..', '..', 'tests', 'whitebox');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'test-cases.csv'), `﻿${[head, ...rows].map((r) => r.map(esc).join(',')).join('\r\n')}\r\n`);
});
