import { useCallback, useEffect, useState } from 'react';
import { NavLink, Route, Routes } from 'react-router-dom';
import { api, date, money, STATUS_VI } from '../api.js';
import { useApp } from '../App.jsx';
import { OrderView } from './checkout.jsx';

// Loads `path` and exposes reload + a runner that toasts success/error.
function useList(path) {
  const { toast } = useApp();
  const [data, setData] = useState(null);
  const reload = useCallback(() => api(path).then(setData).catch((e) => toast(e.message, 'error')), [path, toast]);
  useEffect(() => { reload(); }, [reload]);
  const run = async (fn, msg) => { try { await fn(); toast(msg); await reload(); } catch (e) { toast(e.message, 'error'); } };
  return [data, run, reload];
}

const Status = ({ s }) => <span className={`status ${s}`}>{STATUS_VI[s] || s}</span>;

function Dashboard() {
  const [a] = useList('/analytics');
  if (!a) return <p>Đang tải…</p>;
  const max = Math.max(1, ...a.sales.map((d) => d.revenue));
  return (
    <div>
      <div className="stats">
        <div className="stat"><span>Khách hàng</span><strong>{a.users}</strong></div>
        <div className="stat"><span>Sản phẩm</span><strong>{a.products}</strong></div>
        <div className="stat"><span>Đơn hợp lệ</span><strong>{a.orders}</strong></div>
        <div className="stat"><span>Doanh thu</span><strong>{money(a.revenue)}</strong></div>
      </div>
      <h3>Doanh thu 14 ngày</h3>
      <div className="bars" role="img" aria-label="Biểu đồ doanh thu 14 ngày">
        {a.sales.map((d) => (
          <div key={d.date} className="bar" title={`${d.date}: ${money(d.revenue)} (${d.orders} đơn)`}>
            <div style={{ height: `${(d.revenue / max) * 100}%` }} /><span>{d.date.slice(8)}</span>
          </div>
        ))}
      </div>
      <div className="two-col">
        <div><h3>Đơn theo trạng thái</h3>{a.byStatus.map((s) => <p key={s.status}><Status s={s.status} /> {s.count}</p>)}</div>
        <div><h3>Sắp hết hàng</h3>{a.lowStock.length ? a.lowStock.map((p) => <p key={p.id}>{p.name}: <strong>{p.stock}</strong></p>) : <p className="muted">Không có.</p>}</div>
      </div>
    </div>
  );
}

const BLANK = { name: '', description: '', price: '0', stock: '0', lowStockThreshold: '5', image: '/images/tee-black.svg', category: 'men', isFeatured: false, variants: '[]' };

function Products() {
  const [data, run] = useList('/products?limit=50');
  const { toast } = useApp();
  const [form, setForm] = useState(null);
  const edit = (p) => setForm(p ? {
    id: p.id, name: p.name, description: p.description, price: String(p.price), stock: String(p.stock), lowStockThreshold: String(p.low_stock_threshold),
    image: p.image, category: p.category, isFeatured: p.is_featured, variants: JSON.stringify(p.variants, null, 1),
  } : BLANK);
  const save = (e) => {
    e.preventDefault();
    let variants;
    try { variants = JSON.parse(form.variants || '[]'); } catch { return toast('Biến thể phải là JSON hợp lệ', 'error'); }
    const body = { ...form, price: Number(form.price), stock: Number(form.stock), lowStockThreshold: Number(form.lowStockThreshold), variants };
    run(async () => {
      await api(form.id ? `/products/${form.id}` : '/products', { method: form.id ? 'PUT' : 'POST', body });
      setForm(null);
    }, form.id ? 'Đã cập nhật sản phẩm' : 'Đã tạo sản phẩm');
  };
  const f = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) });
  return (
    <div>
      <button className="btn" onClick={() => edit(null)}>+ Sản phẩm mới</button>
      {form && (
        <form className="form box" onSubmit={save}>
          <h3>{form.id ? 'Sửa sản phẩm' : 'Tạo sản phẩm'}</h3>
          <div className="grid-form">
            <label>Tên<input required {...f('name')} /></label>
            <label>Danh mục<input required {...f('category')} /></label>
            <label>Giá ($)<input type="number" step="0.01" min="0" required {...f('price')} /></label>
            <label>Tồn kho<input type="number" step="1" min="0" required {...f('stock')} /></label>
            <label>Ngưỡng tồn kho thấp<input type="number" step="1" min="0" {...f('lowStockThreshold')} /></label>
            <label>Ảnh (URL)<input required {...f('image')} /></label>
          </div>
          <label>Mô tả<textarea required {...f('description')} /></label>
          <label>Biến thể (JSON: [{'{'}"id":"m","name":"M","stock":5,"price":30{'}'}])<textarea rows={4} {...f('variants')} /></label>
          <label className="check"><input type="checkbox" checked={form.isFeatured} onChange={(e) => setForm({ ...form, isFeatured: e.target.checked })} /> Nổi bật</label>
          <div className="row"><button className="btn">Lưu</button><button type="button" className="btn ghost" onClick={() => setForm(null)}>Hủy</button></div>
        </form>
      )}
      <table>
        <thead><tr><th /><th>Tên</th><th>Danh mục</th><th>Giá</th><th>Tồn kho</th><th>Nổi bật</th><th /></tr></thead>
        <tbody>{data?.products.map((p) => (
          <tr key={p.id}>
            <td><img src={p.image} alt="" className="thumb" /></td><td>{p.name}</td><td>{p.category}</td><td>{money(p.price)}</td>
            <td>{p.variants.length ? p.variants.map((v) => `${v.name}:${v.stock}`).join(' ') : p.stock}</td>
            <td><input type="checkbox" aria-label="Nổi bật" checked={p.is_featured} onChange={() => run(() => api(`/products/${p.id}/feature`, { method: 'PATCH', body: {} }), 'Đã đổi trạng thái nổi bật')} /></td>
            <td className="row">
              <button className="btn ghost small" onClick={() => edit(p)}>Sửa</button>
              <button className="btn danger small" onClick={() => window.confirm(`Xóa ${p.name}?`) && run(() => api(`/products/${p.id}`, { method: 'DELETE' }), 'Đã xóa sản phẩm')}>Xóa</button>
            </td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

const NEXT = { processing: 'shipped', shipped: 'delivered', delivered: 'refunded' };
function Orders() {
  const [filter, setFilter] = useState('');
  const [orders, run] = useList(`/orders/admin${filter ? `?status=${filter}` : ''}`);
  const [open, setOpen] = useState(null);
  const [ship, setShip] = useState({ trackingNumber: '', carrier: '' });
  const advance = (o) => run(async () => {
    const updated = await api(`/orders/${o.id}/status`, { method: 'PATCH', body: { status: NEXT[o.status], ...(NEXT[o.status] === 'shipped' ? ship : {}) } });
    setOpen(updated);
  }, 'Đã cập nhật trạng thái');
  return (
    <div>
      <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Lọc trạng thái">
        <option value="">Tất cả trạng thái</option>
        {Object.keys(NEXT).concat('refunded', 'cancelled').map((s) => <option key={s} value={s}>{STATUS_VI[s]}</option>)}
      </select>
      {open && (
        <div className="box">
          <OrderView order={open} />
          {NEXT[open.status] && (
            <div className="row">
              {NEXT[open.status] === 'shipped' && <>
                <input placeholder="Mã vận đơn" value={ship.trackingNumber} onChange={(e) => setShip({ ...ship, trackingNumber: e.target.value })} />
                <input placeholder="Đơn vị vận chuyển" value={ship.carrier} onChange={(e) => setShip({ ...ship, carrier: e.target.value })} />
              </>}
              <button className="btn" onClick={() => advance(open)}>Chuyển sang “{STATUS_VI[NEXT[open.status]]}”</button>
            </div>
          )}
          <button className="btn ghost small" onClick={() => setOpen(null)}>Đóng</button>
        </div>
      )}
      <table>
        <thead><tr><th>Mã</th><th>Khách</th><th>Ngày</th><th>Trạng thái</th><th>Tổng</th></tr></thead>
        <tbody>{orders?.map((o) => (
          <tr key={o.id}><td><button className="link" onClick={() => setOpen(o)}>#{o.id.slice(0, 8)}</button></td><td>{o.user_email}</td><td>{date(o.created_at)}</td><td><Status s={o.status} /></td><td>{money(o.total)}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}

function Customers() {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [list] = useList(`/account/admin/customers${q ? `?search=${encodeURIComponent(q)}` : ''}`);
  const { toast } = useApp();
  const [detail, setDetail] = useState(null);
  const open = (id) => api(`/account/admin/customers/${id}`).then(setDetail).catch((e) => toast(e.message, 'error'));
  const reset = async (id) => {
    if (!window.confirm('Đặt lại mật khẩu cho khách hàng này?')) return;
    try { const r = await api(`/account/admin/customers/${id}/reset-password`, { method: 'POST' }); window.prompt('Mật khẩu tạm thời (gửi cho khách hàng):', r.temporaryPassword); } catch (e) { toast(e.message, 'error'); }
  };
  return (
    <div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); setQ(search); }}><input placeholder="Tìm tên hoặc email" value={search} onChange={(e) => setSearch(e.target.value)} /><button className="btn ghost">Tìm</button></form>
      {detail && (
        <div className="box">
          <h3>{detail.name} — {detail.email}</h3>
          <p className="muted">Tham gia {date(detail.created_at)} · {detail.addresses.length} địa chỉ · {detail.orders.length} đơn</p>
          <button className="btn ghost small" onClick={() => reset(detail.id)}>Đặt lại mật khẩu</button> <button className="btn ghost small" onClick={() => setDetail(null)}>Đóng</button>
        </div>
      )}
      <table>
        <thead><tr><th>Tên</th><th>Email</th><th>Số đơn</th><th>Đã chi</th><th /></tr></thead>
        <tbody>{list?.map((c) => <tr key={c.id}><td>{c.name}</td><td>{c.email}</td><td>{c.order_count}</td><td>{money(c.total_spent)}</td><td><button className="btn ghost small" onClick={() => open(c.id)}>Chi tiết</button></td></tr>)}</tbody>
      </table>
    </div>
  );
}

function Reviews() {
  const [filter, setFilter] = useState('pending');
  const [list, run] = useList(`/reviews${filter ? `?status=${filter}` : ''}`);
  return (
    <div>
      <select value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Lọc đánh giá">
        <option value="">Tất cả</option><option value="pending">Chờ duyệt</option><option value="approved">Đã duyệt</option><option value="rejected">Từ chối</option>
      </select>
      {list?.length === 0 && <p className="muted">Không có đánh giá.</p>}
      {list?.map((r) => (
        <div key={r.id} className="box">
          <p><strong>{r.product_name}</strong> · {'★'.repeat(r.rating)} · <Status s={r.status} /></p>
          <p><strong>{r.title}</strong> {r.comment}</p>
          <p className="muted small">{r.user_name} ({r.user_email}) · {date(r.created_at)}</p>
          <div className="row">
            {['approved', 'rejected', 'pending'].filter((s) => s !== r.status).map((s) => <button key={s} className="btn ghost small" onClick={() => run(() => api(`/reviews/${r.id}`, { method: 'PATCH', body: { status: s } }), 'Đã cập nhật')}>{STATUS_VI[s]}</button>)}
            <button className="btn danger small" onClick={() => run(() => api(`/reviews/${r.id}`, { method: 'DELETE' }), 'Đã xóa')}>Xóa</button>
          </div>
        </div>
      ))}
    </div>
  );
}

function Questions() {
  const [list, run] = useList('/questions');
  const [answers, setAnswers] = useState({});
  return (
    <div>
      {list?.length === 0 && <p className="muted">Chưa có câu hỏi.</p>}
      {list?.map((q) => (
        <div key={q.id} className="box">
          <p><strong>{q.product_name}</strong> — {q.question} <span className="muted small">({q.user_name})</span></p>
          {q.answer && <p><strong>Đ:</strong> {q.answer}</p>}
          <form className="row" onSubmit={(e) => { e.preventDefault(); run(() => api(`/questions/${q.id}/answer`, { method: 'PATCH', body: { answer: answers[q.id] } }), 'Đã trả lời'); }}>
            <input required placeholder={q.answer ? 'Sửa câu trả lời' : 'Trả lời'} value={answers[q.id] || ''} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
            <button className="btn small">Gửi</button>
          </form>
        </div>
      ))}
    </div>
  );
}

function Contacts() {
  const [list, run] = useList('/support/contact');
  return (
    <table>
      <thead><tr><th>Ngày</th><th>Người gửi</th><th>Chủ đề / Nội dung</th><th>Trạng thái</th></tr></thead>
      <tbody>{list?.map((c) => (
        <tr key={c.id}>
          <td>{date(c.created_at)}</td><td>{c.name}<br /><span className="muted small">{c.email}</span></td><td><strong>{c.subject}</strong><br />{c.message}</td>
          <td><select value={c.status} aria-label="Trạng thái" onChange={(e) => run(() => api(`/support/contact/${c.id}`, { method: 'PATCH', body: { status: e.target.value } }), 'Đã cập nhật')}>
            {['new', 'in_progress', 'resolved'].map((s) => <option key={s} value={s}>{STATUS_VI[s]}</option>)}
          </select></td>
        </tr>
      ))}</tbody>
    </table>
  );
}

function Subscribers() {
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [list, run] = useList(`/support/subscribers${q ? `?search=${encodeURIComponent(q)}` : ''}`);
  const [letters, runLetter] = useList('/support/newsletters');
  const [nl, setNl] = useState({ subject: '', content: '' });
  return (
    <div className="two-col">
      <div>
        <form className="row" onSubmit={(e) => { e.preventDefault(); setQ(search); }}><input placeholder="Tìm email" value={search} onChange={(e) => setSearch(e.target.value)} /><button className="btn ghost">Tìm</button></form>
        <table>
          <thead><tr><th>Email</th><th>Trạng thái</th><th /></tr></thead>
          <tbody>{list?.map((s) => (
            <tr key={s.id}><td>{s.email}</td><td><Status s={s.status} /></td>
              <td><button className="btn ghost small" onClick={() => run(() => api(`/support/subscribers/${s.id}`, { method: 'PATCH', body: { status: s.status === 'subscribed' ? 'unsubscribed' : 'subscribed' } }), 'Đã cập nhật')}>{s.status === 'subscribed' ? 'Hủy' : 'Kích hoạt'}</button></td></tr>
          ))}</tbody>
        </table>
      </div>
      <div>
        <form className="form box" onSubmit={(e) => { e.preventDefault(); runLetter(async () => { await api('/support/newsletters', { method: 'POST', body: nl }); setNl({ subject: '', content: '' }); }, 'Đã tạo newsletter (mô phỏng, không gửi email)'); }}>
          <h3>Newsletter mô phỏng</h3>
          <label>Tiêu đề<input required value={nl.subject} onChange={(e) => setNl({ ...nl, subject: e.target.value })} /></label>
          <label>Nội dung HTML<textarea required rows={5} value={nl.content} onChange={(e) => setNl({ ...nl, content: e.target.value })} /></label>
          <button className="btn">Tạo chiến dịch</button>
        </form>
        {letters?.map((n) => <p key={n.id}><strong>{n.subject}</strong> — {n.recipient_count} người nhận · <span className="muted small">{date(n.created_at)}</span></p>)}
      </div>
    </div>
  );
}

const SECTIONS = [['', 'Tổng quan', Dashboard], ['products', 'Sản phẩm', Products], ['orders', 'Đơn hàng', Orders], ['customers', 'Khách hàng', Customers],
  ['reviews', 'Đánh giá', Reviews], ['questions', 'Hỏi đáp', Questions], ['contacts', 'Liên hệ', Contacts], ['subscribers', 'Bản tin', Subscribers]];

export default function Admin() {
  return (
    <section className="page">
      <h1>Quản trị</h1>
      <div className="tabs">{SECTIONS.map(([path, label]) => <NavLink key={path} end to={`/admin/${path}`} className="tab">{label}</NavLink>)}</div>
      <Routes>{SECTIONS.map(([path, , C]) => <Route key={path} path={path || '/'} element={<C />} />)}</Routes>
    </section>
  );
}
