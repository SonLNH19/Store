const crypto = require('crypto');
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { pool, tx } = require('./db');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

// ---------- helpers ----------
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USER_COLS = 'id, name, email, role, addresses, created_at';
const ORDER_STATUSES = ['processing', 'shipped', 'delivered', 'refunded', 'cancelled'];
const TRANSITIONS = { processing: ['shipped'], shipped: ['delivered'], delivered: ['refunded'] };

const fail = (status, message) => Object.assign(new Error(message), { status });
const str = (v) => typeof v === 'string' && v.trim().length > 0;
const isInt = (v, min, max = Infinity) => Number.isInteger(v) && v >= min && v <= max;
const isEmail = (v) => typeof v === 'string' && EMAIL.test(v.trim());
const cents = (n) => Math.round(n * 100);

const notify = (db, userId, type, title, message, metadata = {}) =>
  db.query('INSERT INTO notifications (user_id, type, title, message, metadata) VALUES ($1,$2,$3,$4,$5)', [userId, type, title, message, metadata]);
const notifyAdmins = (db, type, title, message, metadata = {}) =>
  db.query("INSERT INTO notifications (user_id, type, title, message, metadata) SELECT id,$1,$2,$3,$4 FROM users WHERE role = 'admin'", [type, title, message, metadata]);

function sign(user) {
  return jwt.sign({ sub: user.id, role: user.role, jti: crypto.randomUUID() }, JWT_SECRET, { expiresIn: '1d' });
}

async function auth(req, res, next) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  if (!m) throw fail(401, 'Authentication required');
  let payload;
  try {
    payload = jwt.verify(m[1], JWT_SECRET);
  } catch {
    throw fail(401, 'Invalid or expired token');
  }
  if ((await pool.query('SELECT 1 FROM revoked_tokens WHERE jti = $1', [payload.jti])).rowCount) throw fail(401, 'Token has been revoked');
  const { rows } = await pool.query(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [payload.sub]);
  if (!rows[0]) throw fail(401, 'User no longer exists');
  req.user = rows[0];
  req.token = payload;
  next();
}

function admin(req, res, next) {
  if (req.user.role !== 'admin') throw fail(403, 'Admin access required');
  next();
}

async function findProduct(db, id) {
  if (!UUID.test(String(id))) throw fail(404, 'Product not found');
  const { rows } = await db.query('SELECT * FROM products WHERE id = $1', [id]);
  if (!rows[0]) throw fail(404, 'Product not found');
  return rows[0];
}

// Resolves the purchasable unit: variant stock/price win over product stock/price.
function resolveItem(product, variantId) {
  if (product.variants.length) {
    if (!variantId) throw fail(400, 'variantId is required for this product');
    const variant = product.variants.find((v) => v.id === variantId);
    if (!variant) throw fail(404, 'Variant not found');
    return { variant, price: variant.price ?? product.price, stock: variant.stock };
  }
  if (variantId) throw fail(404, 'Variant not found');
  return { variant: null, price: product.price, stock: product.stock };
}

function productInput(b) {
  b = b || {};
  if (!str(b.name) || !str(b.description) || !str(b.image) || !str(b.category)) throw fail(400, 'name, description, image and category are required');
  if (typeof b.price !== 'number' || !Number.isFinite(b.price) || b.price < 0) throw fail(400, 'price must be a non-negative number');
  if (!isInt(b.stock, 0)) throw fail(400, 'stock must be a non-negative integer');
  const low = b.lowStockThreshold ?? 5;
  if (!isInt(low, 0)) throw fail(400, 'lowStockThreshold must be a non-negative integer');
  const variants = b.variants ?? [];
  const validVariant = (v) => v && typeof v === 'object' && str(v.id) && str(v.name) && isInt(v.stock, 0) &&
    (v.price === undefined || v.price === null || (typeof v.price === 'number' && Number.isFinite(v.price) && v.price >= 0));
  if (!Array.isArray(variants) || !variants.every(validVariant)) throw fail(400, 'variants must be an array of { id, name, stock, price? }');
  if (new Set(variants.map((v) => v.id)).size !== variants.length) throw fail(400, 'variant ids must be unique');
  return [b.name.trim(), b.description.trim(), b.price, b.stock, low, b.image.trim(), b.category.trim().toLowerCase(), b.isFeatured === true,
    JSON.stringify(variants.map(({ id, name, stock, price }) => ({ id, name, stock, ...(price != null && { price }) })))];
}

function addressInput(a) {
  a = a || {};
  for (const f of ['name', 'line1', 'city', 'state', 'postalCode', 'country']) if (!str(a[f])) throw fail(400, `address.${f} is required`);
  const clean = { name: a.name.trim(), line1: a.line1.trim(), city: a.city.trim(), state: a.state.trim(), postalCode: a.postalCode.trim(), country: a.country.trim() };
  if (str(a.line2)) clean.line2 = a.line2.trim();
  return clean;
}

async function loadCart(db, userId) {
  const { rows } = await db.query(
    `SELECT c.product_id, c.variant_id, c.quantity, p.name, p.image, p.price, p.stock, p.variants
     FROM cart_items c JOIN products p ON p.id = c.product_id WHERE c.user_id = $1 ORDER BY p.name, c.variant_id`, [userId]);
  const items = rows.map((r) => {
    const variant = r.variant_id ? r.variants.find((v) => v.id === r.variant_id) : null;
    const price = variant ? variant.price ?? r.price : r.price;
    return {
      product_id: r.product_id, variant_id: r.variant_id || null, variant_name: variant?.name || null, name: r.name, image: r.image,
      quantity: r.quantity, price, available: variant ? variant.stock : r.stock, line_total: cents(price) * r.quantity / 100,
    };
  });
  return { items, subtotal: items.reduce((s, i) => s + cents(i.price) * i.quantity, 0) / 100 };
}

async function findCoupon(db, userId, code) {
  if (!str(code)) throw fail(400, 'Coupon code is required');
  const { rows } = await db.query(
    'SELECT * FROM coupons WHERE upper(code) = upper($1) AND user_id = $2 AND is_active AND expires_at > now()', [code.trim(), userId]);
  if (!rows[0]) throw fail(400, 'Invalid, expired or unassigned coupon');
  return rows[0];
}

// Pure money rule (FR-20): sum(price*qty) in cents, percentage discount rounded to cents.
function computeTotals(items, discountPercent = 0) {
  const subtotal = items.reduce((s, i) => s + cents(i.price) * i.quantity, 0);
  const discount = Math.round(subtotal * discountPercent / 100);
  return { subtotal: subtotal / 100, discount: discount / 100, total: (subtotal - discount) / 100 };
}

// sign = -1 takes stock (checkout), +1 returns it (cancel). Rows locked in id order to avoid deadlocks.
async function adjustStock(c, items, sign) {
  for (const it of [...items].sort((a, b) => a.productId.localeCompare(b.productId))) {
    const p = (await c.query('SELECT stock, variants FROM products WHERE id = $1 FOR UPDATE', [it.productId])).rows[0];
    if (!p) {
      if (sign < 0) throw fail(409, `${it.name} is no longer available`);
      continue;
    }
    if (it.variantId) {
      const v = p.variants.find((x) => x.id === it.variantId);
      if (!v) {
        if (sign < 0) throw fail(409, `${it.name} is no longer available`);
        continue;
      }
      if (sign < 0 && v.stock < it.quantity) throw fail(409, `Not enough stock for ${it.name}`);
      v.stock += sign * it.quantity;
      await c.query('UPDATE products SET variants = $2 WHERE id = $1', [it.productId, JSON.stringify(p.variants)]);
    } else {
      if (sign < 0 && p.stock < it.quantity) throw fail(409, `Not enough stock for ${it.name}`);
      await c.query('UPDATE products SET stock = stock + $2 WHERE id = $1', [it.productId, sign * it.quantity]);
    }
  }
}

// ---------- health & auth ----------
app.get('/api/health', async (req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'ok', database: 'connected' });
});

app.post('/api/auth/signup', async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!str(name)) throw fail(400, 'Name is required');
  if (!isEmail(email)) throw fail(400, 'A valid email is required');
  if (typeof password !== 'string' || password.length < 6) throw fail(400, 'Password must be at least 6 characters');
  const hash = await bcrypt.hash(password, 10);
  const user = await tx(async (c) => {
    const { rows } = await c.query(`INSERT INTO users (name, email, password_hash) VALUES ($1,$2,$3) RETURNING ${USER_COLS}`,
      [name.trim(), email.trim().toLowerCase(), hash]).catch((e) => {
      throw e.code === '23505' ? fail(409, 'Email is already registered') : e;
    });
    const code = `WELCOME-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    await c.query("INSERT INTO coupons (code, discount_percent, expires_at, user_id) VALUES ($1, 10, now() + interval '30 days', $2)", [code, rows[0].id]);
    await notify(c, rows[0].id, 'welcome', 'Welcome to Thread Theory', `Use coupon ${code} for 10% off your first order.`, { code });
    return rows[0];
  });
  res.status(201).json({ token: sign(user), user });
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body || {};
  if (!str(email) || typeof password !== 'string' || !password) throw fail(400, 'Email and password are required');
  const { rows } = await pool.query('SELECT * FROM users WHERE email = $1', [email.trim().toLowerCase()]);
  if (!rows[0] || !(await bcrypt.compare(password, rows[0].password_hash))) throw fail(401, 'Invalid email or password');
  const { password_hash, ...user } = rows[0];
  res.json({ token: sign(user), user });
});

app.post('/api/auth/logout', auth, async (req, res) => {
  await pool.query('INSERT INTO revoked_tokens (jti, expires_at) VALUES ($1, to_timestamp($2)) ON CONFLICT DO NOTHING', [req.token.jti, req.token.exp]);
  res.json({ message: 'Logged out' });
});

app.post('/api/auth/refresh-token', auth, async (req, res) => {
  await pool.query('INSERT INTO revoked_tokens (jti, expires_at) VALUES ($1, to_timestamp($2)) ON CONFLICT DO NOTHING', [req.token.jti, req.token.exp]);
  res.json({ token: sign(req.user), user: req.user });
});

app.get('/api/auth/profile', auth, (req, res) => res.json(req.user));

// ---------- products ----------
const SORTS = { newest: 'created_at DESC', price_asc: 'price ASC', price_desc: 'price DESC', name: 'name ASC' };

app.get('/api/products', async (req, res) => {
  const q = req.query;
  const where = [];
  const params = [];
  const add = (sql, value) => {
    params.push(value);
    where.push(sql.replaceAll('?', `$${params.length}`));
  };
  if (str(q.search)) add('(name ILIKE ? OR description ILIKE ?)', `%${q.search.trim()}%`);
  if (str(q.category)) add('category = ?', q.category.trim().toLowerCase());
  for (const [key, op] of [['minPrice', '>='], ['maxPrice', '<=']]) {
    if (q[key] === undefined || q[key] === '') continue;
    const n = Number(q[key]);
    if (!Number.isFinite(n) || n < 0) throw fail(400, `${key} must be a non-negative number`);
    add(`price ${op} ?`, n);
  }
  if (q.inStock === 'true') where.push("(stock > 0 OR EXISTS (SELECT 1 FROM jsonb_array_elements(variants) v WHERE (v->>'stock')::int > 0))");
  if (q.sort !== undefined && !SORTS[q.sort]) throw fail(400, `sort must be one of ${Object.keys(SORTS).join(', ')}`);
  const page = Math.max(1, parseInt(q.page, 10) || 1);
  const limit = Math.min(50, Math.max(1, parseInt(q.limit, 10) || 12));
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = (await pool.query(`SELECT count(*) FROM products ${w}`, params)).rows[0].count;
  const { rows } = await pool.query(`SELECT * FROM products ${w} ORDER BY ${SORTS[q.sort || 'newest']}, id LIMIT ${limit} OFFSET ${(page - 1) * limit}`, params);
  const categories = (await pool.query('SELECT DISTINCT category FROM products ORDER BY 1')).rows.map((r) => r.category);
  res.json({ products: rows, page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)), categories });
});

app.get('/api/products/featured', async (req, res) => {
  res.json((await pool.query('SELECT * FROM products WHERE is_featured ORDER BY created_at DESC LIMIT 8')).rows);
});

app.get('/api/products/recommendations', async (req, res) => {
  const id = req.query.productId;
  if (id && UUID.test(id)) {
    const { rows } = await pool.query(
      'SELECT * FROM products WHERE category = (SELECT category FROM products WHERE id = $1) AND id <> $1 ORDER BY random() LIMIT 4', [id]);
    if (rows.length) return res.json(rows);
  }
  res.json((await pool.query('SELECT * FROM products ORDER BY random() LIMIT 4')).rows);
});

app.get('/api/products/category/:category', async (req, res) => {
  res.json((await pool.query('SELECT * FROM products WHERE category = $1 ORDER BY created_at DESC', [req.params.category.toLowerCase()])).rows);
});

app.get('/api/products/:id', async (req, res) => res.json(await findProduct(pool, req.params.id)));

app.post('/api/products', auth, admin, async (req, res) => {
  const { rows } = await pool.query(
    `INSERT INTO products (name, description, price, stock, low_stock_threshold, image, category, is_featured, variants)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, productInput(req.body));
  res.status(201).json(rows[0]);
});

app.put('/api/products/:id', auth, admin, async (req, res) => {
  const values = productInput(req.body);
  await findProduct(pool, req.params.id);
  const { rows } = await pool.query(
    `UPDATE products SET name=$1, description=$2, price=$3, stock=$4, low_stock_threshold=$5, image=$6, category=$7, is_featured=$8, variants=$9
     WHERE id = $10 RETURNING *`, [...values, req.params.id]);
  res.json(rows[0]);
});

app.patch('/api/products/:id/feature', auth, admin, async (req, res) => {
  const p = await findProduct(pool, req.params.id);
  const next = typeof req.body?.isFeatured === 'boolean' ? req.body.isFeatured : !p.is_featured;
  res.json((await pool.query('UPDATE products SET is_featured = $2 WHERE id = $1 RETURNING *', [p.id, next])).rows[0]);
});

app.delete('/api/products/:id', auth, admin, async (req, res) => {
  const p = await findProduct(pool, req.params.id);
  await pool.query('DELETE FROM products WHERE id = $1', [p.id]);
  res.json({ message: 'Product deleted' });
});

// ---------- cart ----------
app.get('/api/cart', auth, async (req, res) => res.json(await loadCart(pool, req.user.id)));

app.post('/api/cart', auth, async (req, res) => {
  const { productId, variantId = null, quantity = 1 } = req.body || {};
  if (!isInt(quantity, 1)) throw fail(400, 'quantity must be a positive integer');
  const product = await findProduct(pool, productId);
  const { stock } = resolveItem(product, variantId);
  const existing = (await pool.query('SELECT quantity FROM cart_items WHERE user_id=$1 AND product_id=$2 AND variant_id=$3',
    [req.user.id, product.id, variantId || ''])).rows[0]?.quantity || 0;
  if (existing + quantity > stock) throw fail(400, `Only ${stock} in stock`);
  await pool.query(
    `INSERT INTO cart_items (user_id, product_id, variant_id, quantity) VALUES ($1,$2,$3,$4)
     ON CONFLICT (user_id, product_id, variant_id) DO UPDATE SET quantity = cart_items.quantity + EXCLUDED.quantity`,
    [req.user.id, product.id, variantId || '', quantity]);
  res.status(201).json(await loadCart(pool, req.user.id));
});

app.put('/api/cart/:productId', auth, async (req, res) => {
  const { quantity, variantId = null } = req.body || {};
  if (!isInt(quantity, 1)) throw fail(400, 'quantity must be a positive integer');
  const product = await findProduct(pool, req.params.productId);
  const inCart = await pool.query('SELECT 1 FROM cart_items WHERE user_id=$1 AND product_id=$2 AND variant_id=$3', [req.user.id, product.id, variantId || '']);
  if (!inCart.rowCount) throw fail(404, 'Item is not in your cart');
  const { stock } = resolveItem(product, variantId);
  if (quantity > stock) throw fail(400, `Only ${stock} in stock`);
  await pool.query('UPDATE cart_items SET quantity=$4 WHERE user_id=$1 AND product_id=$2 AND variant_id=$3', [req.user.id, product.id, variantId || '', quantity]);
  res.json(await loadCart(pool, req.user.id));
});

app.delete('/api/cart/:productId', auth, async (req, res) => {
  const r = await pool.query('DELETE FROM cart_items WHERE user_id=$1 AND product_id::text=$2 AND variant_id=$3',
    [req.user.id, req.params.productId, req.query.variantId || '']);
  if (!r.rowCount) throw fail(404, 'Item is not in your cart');
  res.json(await loadCart(pool, req.user.id));
});

app.delete('/api/cart', auth, async (req, res) => {
  await pool.query('DELETE FROM cart_items WHERE user_id=$1', [req.user.id]);
  res.json({ items: [], subtotal: 0 });
});

// ---------- account ----------
app.get('/api/account/profile', auth, (req, res) => res.json(req.user));

app.put('/api/account/profile', auth, async (req, res) => {
  if (!str(req.body?.name)) throw fail(400, 'Name is required');
  res.json((await pool.query(`UPDATE users SET name=$2 WHERE id=$1 RETURNING ${USER_COLS}`, [req.user.id, req.body.name.trim()])).rows[0]);
});

app.get('/api/account/addresses', auth, (req, res) => res.json(req.user.addresses));

app.post('/api/account/addresses', auth, async (req, res) => {
  const address = { id: crypto.randomUUID(), ...addressInput(req.body) };
  const { rows } = await pool.query('UPDATE users SET addresses = addresses || $2::jsonb WHERE id=$1 RETURNING addresses', [req.user.id, JSON.stringify([address])]);
  res.status(201).json(rows[0].addresses);
});

app.delete('/api/account/addresses/:id', auth, async (req, res) => {
  const rest = req.user.addresses.filter((a) => a.id !== req.params.id);
  if (rest.length === req.user.addresses.length) throw fail(404, 'Address not found');
  await pool.query('UPDATE users SET addresses=$2 WHERE id=$1', [req.user.id, JSON.stringify(rest)]);
  res.json(rest);
});

app.get('/api/account/wishlist', auth, async (req, res) => {
  res.json((await pool.query('SELECT p.* FROM wishlist w JOIN products p ON p.id = w.product_id WHERE w.user_id=$1 ORDER BY w.created_at DESC', [req.user.id])).rows);
});

app.post('/api/account/wishlist/:productId', auth, async (req, res) => {
  const p = await findProduct(pool, req.params.productId);
  const removed = await pool.query('DELETE FROM wishlist WHERE user_id=$1 AND product_id=$2', [req.user.id, p.id]);
  if (!removed.rowCount) await pool.query('INSERT INTO wishlist (user_id, product_id) VALUES ($1,$2)', [req.user.id, p.id]);
  res.json({ productId: p.id, inWishlist: !removed.rowCount });
});

// ---------- reviews ----------
app.get('/api/account/reviews/:productId', async (req, res) => {
  const p = await findProduct(pool, req.params.productId);
  const { rows } = await pool.query(
    "SELECT r.id, r.rating, r.title, r.comment, r.created_at, u.name AS user_name FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.product_id=$1 AND r.status='approved' ORDER BY r.created_at DESC", [p.id]);
  const average = rows.length ? Math.round(rows.reduce((s, r) => s + r.rating, 0) / rows.length * 10) / 10 : 0;
  res.json({ reviews: rows, average, count: rows.length });
});

app.post('/api/account/reviews/:productId', auth, async (req, res) => {
  const p = await findProduct(pool, req.params.productId);
  const { rating, title, comment } = req.body || {};
  if (!isInt(rating, 1, 5)) throw fail(400, 'rating must be an integer from 1 to 5');
  if (!str(comment)) throw fail(400, 'comment is required');
  const bought = await pool.query(
    "SELECT 1 FROM orders WHERE user_id=$1 AND status NOT IN ('cancelled','refunded') AND products @> $2::jsonb LIMIT 1",
    [req.user.id, JSON.stringify([{ productId: p.id }])]);
  if (!bought.rowCount) throw fail(403, 'You can only review products you have purchased');
  const { rows } = await pool.query(
    'INSERT INTO reviews (product_id, user_id, rating, title, comment) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [p.id, req.user.id, rating, str(title) ? title.trim() : null, comment.trim()]).catch((e) => {
    throw e.code === '23505' ? fail(409, 'You have already reviewed this product') : e;
  });
  await notifyAdmins(pool, 'review', 'New review pending', `${req.user.name} reviewed ${p.name}`, { reviewId: rows[0].id });
  res.status(201).json(rows[0]);
});

app.get('/api/reviews', auth, admin, async (req, res) => {
  const { status } = req.query;
  if (status && !['pending', 'approved', 'rejected'].includes(status)) throw fail(400, 'Invalid status filter');
  const { rows } = await pool.query(
    `SELECT r.*, u.name AS user_name, u.email AS user_email, p.name AS product_name FROM reviews r
     JOIN users u ON u.id=r.user_id JOIN products p ON p.id=r.product_id WHERE ($1::text IS NULL OR r.status=$1) ORDER BY r.created_at DESC`, [status || null]);
  res.json(rows);
});

app.patch('/api/reviews/:id', auth, admin, async (req, res) => {
  const { status } = req.body || {};
  if (!['pending', 'approved', 'rejected'].includes(status)) throw fail(400, 'status must be pending, approved or rejected');
  if (!UUID.test(req.params.id)) throw fail(404, 'Review not found');
  const { rows } = await pool.query('UPDATE reviews SET status=$2 WHERE id=$1 RETURNING *', [req.params.id, status]);
  if (!rows[0]) throw fail(404, 'Review not found');
  res.json(rows[0]);
});

app.delete('/api/reviews/:id', auth, admin, async (req, res) => {
  if (!UUID.test(req.params.id) || !(await pool.query('DELETE FROM reviews WHERE id=$1', [req.params.id])).rowCount) throw fail(404, 'Review not found');
  res.json({ message: 'Review deleted' });
});

// ---------- coupons & payments ----------
app.get('/api/coupons', auth, async (req, res) => {
  res.json((await pool.query('SELECT code, discount_percent, expires_at FROM coupons WHERE user_id=$1 AND is_active AND expires_at > now() ORDER BY expires_at', [req.user.id])).rows);
});

app.post('/api/coupons/validate', auth, async (req, res) => {
  const c = await findCoupon(pool, req.user.id, req.body?.code);
  res.json({ valid: true, code: c.code, discount_percent: c.discount_percent, expires_at: c.expires_at });
});

app.post('/api/payments/create-checkout-session', auth, async (req, res) => {
  const { address, couponCode } = req.body || {};
  const cleanAddress = addressInput(address);
  const cart = await loadCart(pool, req.user.id);
  if (!cart.items.length) throw fail(400, 'Cart is empty');
  const short = cart.items.find((i) => i.quantity > i.available);
  if (short) throw fail(400, `Not enough stock for ${short.name}`);
  const coupon = str(couponCode) ? await findCoupon(pool, req.user.id, couponCode) : null;
  const totals = computeTotals(cart.items, coupon?.discount_percent || 0);
  const snapshot = cart.items.map((i) => ({
    productId: i.product_id, variantId: i.variant_id, name: i.name, variantName: i.variant_name, image: i.image, price: i.price, quantity: i.quantity,
  }));
  const { rows } = await pool.query(
    'INSERT INTO checkout_sessions (user_id, products, subtotal, discount, total, coupon_code, address) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
    [req.user.id, JSON.stringify(snapshot), totals.subtotal, totals.discount, totals.total, coupon?.code || null, cleanAddress]);
  res.status(201).json({ sessionId: rows[0].id, ...totals, url: `/checkout/success?session_id=${rows[0].id}` });
});

app.post('/api/payments/checkout-success', auth, async (req, res) => {
  const { sessionId } = req.body || {};
  if (!UUID.test(String(sessionId))) throw fail(400, 'A valid sessionId is required');
  const order = await tx(async (c) => {
    const s = (await c.query('SELECT * FROM checkout_sessions WHERE id=$1 AND user_id=$2 FOR UPDATE', [sessionId, req.user.id])).rows[0];
    if (!s) throw fail(404, 'Checkout session not found');
    if (s.order_id) return (await c.query('SELECT * FROM orders WHERE id=$1', [s.order_id])).rows[0];
    await adjustStock(c, s.products, -1);
    const o = (await c.query(
      `INSERT INTO orders (user_id, products, subtotal, discount, total, coupon_code, address, payment_status) VALUES ($1,$2,$3,$4,$5,$6,$7,'paid') RETURNING *`,
      [req.user.id, JSON.stringify(s.products), s.subtotal, s.discount, s.total, s.coupon_code, s.address])).rows[0];
    await c.query('UPDATE checkout_sessions SET order_id=$2 WHERE id=$1', [s.id, o.id]);
    await c.query('DELETE FROM cart_items WHERE user_id=$1', [req.user.id]);
    await notify(c, req.user.id, 'order', 'Order placed', `Your order #${o.id.slice(0, 8)} is being processed.`, { orderId: o.id });
    await notifyAdmins(c, 'order', 'New order', `${req.user.email} placed an order of $${o.total.toFixed(2)}`, { orderId: o.id });
    return o;
  });
  res.json(order);
});

// ---------- orders ----------
app.get('/api/orders', auth, async (req, res) => {
  res.json((await pool.query('SELECT * FROM orders WHERE user_id=$1 ORDER BY created_at DESC', [req.user.id])).rows);
});

app.get('/api/orders/admin', auth, admin, async (req, res) => {
  const { status } = req.query;
  if (status && !ORDER_STATUSES.includes(status)) throw fail(400, 'Invalid status filter');
  const { rows } = await pool.query(
    'SELECT o.*, u.name AS user_name, u.email AS user_email FROM orders o JOIN users u ON u.id=o.user_id WHERE ($1::text IS NULL OR o.status=$1) ORDER BY o.created_at DESC',
    [status || null]);
  res.json(rows);
});

async function findOrder(db, id, user, lock = false) {
  if (!UUID.test(id)) throw fail(404, 'Order not found');
  const o = (await db.query(`SELECT * FROM orders WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id])).rows[0];
  if (!o) throw fail(404, 'Order not found');
  if (o.user_id !== user.id && user.role !== 'admin') throw fail(403, 'You do not have access to this order');
  return o;
}

app.get('/api/orders/:id', auth, async (req, res) => res.json(await findOrder(pool, req.params.id, req.user)));

app.post('/api/orders/:id/cancel', auth, async (req, res) => {
  const order = await tx(async (c) => {
    const o = await findOrder(c, req.params.id, { ...req.user, role: 'customer' }, true); // only the owner may cancel
    if (o.status !== 'processing') throw fail(400, `Order is ${o.status} and can no longer be cancelled`);
    await adjustStock(c, o.products, 1);
    const updated = (await c.query("UPDATE orders SET status='cancelled', payment_status='refunded', updated_at=now() WHERE id=$1 RETURNING *", [o.id])).rows[0];
    await notify(c, o.user_id, 'order', 'Order cancelled', `Order #${o.id.slice(0, 8)} was cancelled and refunded.`, { orderId: o.id });
    return updated;
  });
  res.json(order);
});

app.patch('/api/orders/:id/status', auth, admin, async (req, res) => {
  const { status, trackingNumber, carrier } = req.body || {};
  if (!ORDER_STATUSES.includes(status)) throw fail(400, `status must be one of ${ORDER_STATUSES.join(', ')}`);
  const order = await tx(async (c) => {
    const o = await findOrder(c, req.params.id, req.user, true);
    if (!(TRANSITIONS[o.status] || []).includes(status)) throw fail(400, `Cannot change status from ${o.status} to ${status}`);
    const ship = status === 'shipped';
    const updated = (await c.query(
      'UPDATE orders SET status=$2, tracking_number=COALESCE($3, tracking_number), carrier=COALESCE($4, carrier), updated_at=now() WHERE id=$1 RETURNING *',
      [o.id, status, ship && str(trackingNumber) ? trackingNumber.trim() : null, ship && str(carrier) ? carrier.trim() : null])).rows[0];
    if (status === 'refunded') await c.query("UPDATE orders SET payment_status='refunded' WHERE id=$1", [o.id]);
    await notify(c, o.user_id, 'order', `Order ${status}`, `Order #${o.id.slice(0, 8)} is now ${status}.`, { orderId: o.id });
    return { ...updated, payment_status: status === 'refunded' ? 'refunded' : updated.payment_status };
  });
  res.json(order);
});

// ---------- questions ----------
app.get('/api/questions', auth, admin, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT q.*, u.name AS user_name, p.name AS product_name FROM questions q JOIN users u ON u.id=q.user_id JOIN products p ON p.id=q.product_id
     WHERE ($1::boolean IS NOT TRUE OR q.answer IS NULL) ORDER BY q.created_at DESC`, [req.query.unanswered === 'true']);
  res.json(rows);
});

app.get('/api/questions/:productId', async (req, res) => {
  const p = await findProduct(pool, req.params.productId);
  res.json((await pool.query('SELECT q.id, q.question, q.answer, q.answered_at, q.created_at, u.name AS user_name FROM questions q JOIN users u ON u.id=q.user_id WHERE q.product_id=$1 ORDER BY q.created_at DESC', [p.id])).rows);
});

app.post('/api/questions/:productId', auth, async (req, res) => {
  const p = await findProduct(pool, req.params.productId);
  if (!str(req.body?.question)) throw fail(400, 'question is required');
  const { rows } = await pool.query('INSERT INTO questions (product_id, user_id, question) VALUES ($1,$2,$3) RETURNING *', [p.id, req.user.id, req.body.question.trim()]);
  await notifyAdmins(pool, 'question', 'New product question', `${req.user.name} asked about ${p.name}`, { questionId: rows[0].id });
  res.status(201).json(rows[0]);
});

app.patch('/api/questions/:id/answer', auth, admin, async (req, res) => {
  if (!str(req.body?.answer)) throw fail(400, 'answer is required');
  if (!UUID.test(req.params.id)) throw fail(404, 'Question not found');
  const { rows } = await pool.query('UPDATE questions SET answer=$2, answered_at=now() WHERE id=$1 RETURNING *', [req.params.id, req.body.answer.trim()]);
  if (!rows[0]) throw fail(404, 'Question not found');
  await notify(pool, rows[0].user_id, 'question', 'Your question was answered', rows[0].answer, { questionId: rows[0].id, productId: rows[0].product_id });
  res.json(rows[0]);
});

// ---------- support ----------
app.post('/api/support/contact', async (req, res) => {
  const { name, email, subject, message } = req.body || {};
  if (!str(name) || !str(subject) || !str(message)) throw fail(400, 'name, subject and message are required');
  if (!isEmail(email)) throw fail(400, 'A valid email is required');
  const { rows } = await pool.query('INSERT INTO contacts (name, email, subject, message) VALUES ($1,$2,$3,$4) RETURNING *',
    [name.trim(), email.trim().toLowerCase(), subject.trim(), message.trim()]);
  await notifyAdmins(pool, 'contact', 'New contact message', subject.trim(), { contactId: rows[0].id });
  res.status(201).json(rows[0]);
});

app.get('/api/support/contact', auth, admin, async (req, res) => {
  const { status } = req.query;
  if (status && !['new', 'in_progress', 'resolved'].includes(status)) throw fail(400, 'Invalid status filter');
  res.json((await pool.query('SELECT * FROM contacts WHERE ($1::text IS NULL OR status=$1) ORDER BY created_at DESC', [status || null])).rows);
});

app.patch('/api/support/contact/:id', auth, admin, async (req, res) => {
  if (!['new', 'in_progress', 'resolved'].includes(req.body?.status)) throw fail(400, 'status must be new, in_progress or resolved');
  if (!UUID.test(req.params.id)) throw fail(404, 'Contact not found');
  const { rows } = await pool.query('UPDATE contacts SET status=$2 WHERE id=$1 RETURNING *', [req.params.id, req.body.status]);
  if (!rows[0]) throw fail(404, 'Contact not found');
  res.json(rows[0]);
});

app.post('/api/support/subscribe', async (req, res) => {
  if (!isEmail(req.body?.email)) throw fail(400, 'A valid email is required');
  const { rows } = await pool.query(
    "INSERT INTO subscribers (email) VALUES ($1) ON CONFLICT (email) DO UPDATE SET status='subscribed' RETURNING *", [req.body.email.trim().toLowerCase()]);
  res.status(201).json(rows[0]);
});

app.post('/api/support/unsubscribe', async (req, res) => {
  if (!isEmail(req.body?.email)) throw fail(400, 'A valid email is required');
  const { rows } = await pool.query("UPDATE subscribers SET status='unsubscribed' WHERE email=$1 RETURNING *", [req.body.email.trim().toLowerCase()]);
  if (!rows[0]) throw fail(404, 'Email is not subscribed');
  res.json(rows[0]);
});

app.get('/api/support/subscribers', auth, admin, async (req, res) => {
  const { search, status } = req.query;
  if (status && !['subscribed', 'unsubscribed'].includes(status)) throw fail(400, 'Invalid status filter');
  const { rows } = await pool.query(
    'SELECT * FROM subscribers WHERE ($1::text IS NULL OR email ILIKE $1) AND ($2::text IS NULL OR status=$2) ORDER BY created_at DESC',
    [str(search) ? `%${search.trim()}%` : null, status || null]);
  res.json(rows);
});

app.patch('/api/support/subscribers/:id', auth, admin, async (req, res) => {
  if (!['subscribed', 'unsubscribed'].includes(req.body?.status)) throw fail(400, 'status must be subscribed or unsubscribed');
  if (!UUID.test(req.params.id)) throw fail(404, 'Subscriber not found');
  const { rows } = await pool.query('UPDATE subscribers SET status=$2 WHERE id=$1 RETURNING *', [req.params.id, req.body.status]);
  if (!rows[0]) throw fail(404, 'Subscriber not found');
  res.json(rows[0]);
});

app.get('/api/support/newsletters', auth, admin, async (req, res) => {
  res.json((await pool.query('SELECT * FROM newsletters ORDER BY created_at DESC')).rows);
});

app.post('/api/support/newsletters', auth, admin, async (req, res) => {
  const { subject, content } = req.body || {};
  if (!str(subject) || !str(content)) throw fail(400, 'subject and content are required');
  const { rows } = await pool.query(
    "INSERT INTO newsletters (subject, content, recipient_count) SELECT $1, $2, count(*) FROM subscribers WHERE status='subscribed' RETURNING *",
    [subject.trim(), content]);
  res.status(201).json(rows[0]);
});

// ---------- admin: customers & analytics ----------
app.get('/api/account/admin/customers', auth, admin, async (req, res) => {
  const s = str(req.query.search) ? `%${req.query.search.trim()}%` : null;
  const { rows } = await pool.query(
    `SELECT u.id, u.name, u.email, u.created_at, count(o.id) FILTER (WHERE o.status <> 'cancelled') AS order_count,
       COALESCE(sum(o.total) FILTER (WHERE o.status NOT IN ('cancelled','refunded')), 0) AS total_spent
     FROM users u LEFT JOIN orders o ON o.user_id = u.id
     WHERE u.role='customer' AND ($1::text IS NULL OR u.name ILIKE $1 OR u.email ILIKE $1)
     GROUP BY u.id ORDER BY u.created_at DESC`, [s]);
  res.json(rows);
});

async function findCustomer(id) {
  if (!UUID.test(id)) throw fail(404, 'Customer not found');
  const u = (await pool.query(`SELECT ${USER_COLS} FROM users WHERE id=$1 AND role='customer'`, [id])).rows[0];
  if (!u) throw fail(404, 'Customer not found');
  return u;
}

app.get('/api/account/admin/customers/:id', auth, admin, async (req, res) => {
  const u = await findCustomer(req.params.id);
  const orders = (await pool.query('SELECT * FROM orders WHERE user_id=$1 ORDER BY created_at DESC', [u.id])).rows;
  res.json({ ...u, orders });
});

// Simulated reset: no email service, so the temporary password is returned to the admin once.
app.post('/api/account/admin/customers/:id/reset-password', auth, admin, async (req, res) => {
  const u = await findCustomer(req.params.id);
  const temporaryPassword = crypto.randomBytes(6).toString('base64url');
  await pool.query('UPDATE users SET password_hash=$2 WHERE id=$1', [u.id, await bcrypt.hash(temporaryPassword, 10)]);
  await notify(pool, u.id, 'account', 'Password reset', 'An administrator reset your password. Please sign in with the temporary password you were given.');
  res.json({ message: 'Password reset', temporaryPassword });
});

app.get('/api/analytics', auth, admin, async (req, res) => {
  const one = async (sql) => (await pool.query(sql)).rows[0];
  const totals = await one(`SELECT
    (SELECT count(*) FROM users WHERE role='customer') AS users,
    (SELECT count(*) FROM products) AS products,
    (SELECT count(*) FROM orders WHERE status <> 'cancelled') AS orders,
    (SELECT COALESCE(sum(total), 0) FROM orders WHERE status NOT IN ('cancelled','refunded')) AS revenue`);
  const byStatus = (await pool.query('SELECT status, count(*) AS count FROM orders GROUP BY status')).rows;
  const sales = (await pool.query(
    `SELECT to_char(d, 'YYYY-MM-DD') AS date, COALESCE(sum(o.total), 0) AS revenue, count(o.id) AS orders
     FROM generate_series(current_date - 13, current_date, interval '1 day') d
     LEFT JOIN orders o ON o.created_at::date = d::date AND o.status NOT IN ('cancelled','refunded')
     GROUP BY d ORDER BY d`)).rows;
  const lowStock = (await pool.query('SELECT id, name, stock, low_stock_threshold FROM products WHERE jsonb_array_length(variants)=0 AND stock <= low_stock_threshold ORDER BY stock')).rows;
  res.json({ ...totals, byStatus, sales, lowStock });
});

// ---------- notifications ----------
app.get('/api/notifications', auth, async (req, res) => {
  const { rows } = await pool.query('SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 50', [req.user.id]);
  res.json({ notifications: rows, unread: rows.filter((n) => !n.is_read).length });
});

app.patch('/api/notifications/read-all', auth, async (req, res) => {
  const r = await pool.query('UPDATE notifications SET is_read=true WHERE user_id=$1 AND NOT is_read', [req.user.id]);
  res.json({ updated: r.rowCount });
});

app.patch('/api/notifications/:id/read', auth, async (req, res) => {
  if (!UUID.test(req.params.id)) throw fail(404, 'Notification not found');
  const { rows } = await pool.query('UPDATE notifications SET is_read=true WHERE id=$1 AND user_id=$2 RETURNING *', [req.params.id, req.user.id]);
  if (!rows[0]) throw fail(404, 'Notification not found');
  res.json(rows[0]);
});

// ---------- errors ----------
app.use('/api', (req, res) => res.status(404).json({ message: 'Endpoint not found' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || (['23514', '22P02', '23502'].includes(err.code) ? 400 : err.code === '23505' ? 409 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ message: status >= 500 ? 'Internal server error' : err.message });
});

module.exports = { app, computeTotals, productInput, addressInput, resolveItem };
