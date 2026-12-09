const bcrypt = require('bcryptjs');
const { pool, tx } = require('./db');

// Demo accounts are for local use only; change them before any shared deployment.
const ADMIN = { name: 'Store Admin', email: 'admin@threadtheory.local', password: 'admin123', role: 'admin' };
const CUSTOMER = { name: 'Demo Customer', email: 'customer@threadtheory.local', password: 'customer123', role: 'customer' };

const sizes = (prefix, stocks, price) => ['S', 'M', 'L', 'XL'].map((s, i) => ({ id: `${prefix}-${s.toLowerCase()}`, name: s, stock: stocks[i], ...(price && s === 'XL' && { price }) }));

const PRODUCTS = [
  ['Essential Cotton Tee', 'Heavyweight 220gsm organic cotton tee with a relaxed fit and ribbed collar.', 24, 0, 'tee-black', 'men', true, sizes('ect', [12, 20, 15, 6], 26)],
  ['Linen Camp Shirt', 'Breathable European linen with a camp collar and boxy cut for warm days.', 58, 0, 'shirt-sand', 'men', true, sizes('lcs', [5, 9, 8, 3])],
  ['Selvedge Straight Jeans', '13.5oz Japanese selvedge denim, straight leg, raw indigo.', 98, 0, 'jeans-indigo', 'men', false, sizes('ssj', [4, 10, 10, 2])],
  ['Waxed Field Jacket', 'Water-resistant waxed cotton jacket with corduroy collar and four pockets.', 165, 0, 'jacket-olive', 'men', true, sizes('wfj', [2, 5, 4, 1])],
  ['Merino Crew Sweater', 'Fine-gauge merino wool crewneck that layers under anything.', 89, 0, 'sweater-rust', 'women', true, sizes('mcs', [6, 8, 6, 2])],
  ['Pleated Midi Skirt', 'Fluid satin midi skirt with soft knife pleats and an elastic waist.', 72, 0, 'skirt-plum', 'women', false, sizes('pms', [7, 9, 5, 0])],
  ['Wrap Linen Dress', 'Ankle-length linen wrap dress with tie waist and side pockets.', 120, 0, 'dress-sage', 'women', true, sizes('wld', [3, 6, 4, 2])],
  ['Oversized Hoodie', 'Brushed-back fleece hoodie with dropped shoulders and kangaroo pocket.', 68, 0, 'hoodie-grey', 'women', false, sizes('ohd', [10, 14, 12, 8])],
  ['Canvas Tote Bag', '16oz canvas tote with leather handles and an inner zip pocket.', 35, 40, 'tote-natural', 'accessories', false, []],
  ['Wool Beanie', 'Rib-knit lambswool beanie, one size.', 22, 3, 'beanie-rust', 'accessories', true, []],
  ['Leather Belt', 'Full-grain vegetable-tanned leather belt with brass buckle.', 45, 18, 'belt-brown', 'accessories', false, []],
  ['Baseball Cap', 'Six-panel washed twill cap with adjustable strap.', 28, 0, 'cap-black', 'accessories', false, []],
];

async function seed() {
  if ((await pool.query('SELECT count(*) FROM users')).rows[0].count > 0) return;
  await tx(async (c) => {
    const ids = {};
    for (const u of [ADMIN, CUSTOMER]) {
      const { rows } = await c.query('INSERT INTO users (name, email, password_hash, role) VALUES ($1,$2,$3,$4) RETURNING id',
        [u.name, u.email, await bcrypt.hash(u.password, 10), u.role]);
      ids[u.role] = rows[0].id;
    }
    for (const [name, description, price, stock, image, category, featured, variants] of PRODUCTS) {
      await c.query(
        'INSERT INTO products (name, description, price, stock, image, category, is_featured, variants) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
        [name, description, price, stock, `/images/${image}.svg`, category, featured, JSON.stringify(variants)]);
    }
    await c.query(
      `INSERT INTO coupons (code, discount_percent, expires_at, is_active, user_id) VALUES
       ('SAVE10', 10, now() + interval '1 year', true, $1),
       ('SAVE25', 25, now() + interval '1 year', true, $1),
       ('EXPIRED5', 5, now() - interval '1 day', true, $1),
       ('DISABLED20', 20, now() + interval '1 year', false, $1),
       ('ADMINONLY', 15, now() + interval '1 year', true, $2)`, [ids.customer, ids.admin]);
    await c.query("INSERT INTO subscribers (email) VALUES ('newsletter@example.com'), ('fan@example.com')");
  });
  console.log('seed data inserted');
}

module.exports = { seed, ADMIN, CUSTOMER };
