import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, date } from '../api.js';
import { useApp } from '../App.jsx';
import { ProductCard } from './shop.jsx';

function AuthForm({ mode }) {
  const { login, toast } = useApp();
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState('');
  const signup = mode === 'signup';
  const submit = async (e) => {
    e.preventDefault();
    setError('');
    try {
      const data = await api(signup ? '/auth/signup' : '/auth/login', { method: 'POST', body: signup ? form : { email: form.email, password: form.password } });
      login(data);
      toast(signup ? 'Tạo tài khoản thành công' : `Xin chào ${data.user.name}`);
      navigate(data.user.role === 'admin' ? '/admin' : '/');
    } catch (err) { setError(err.message); }
  };
  const field = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) });
  return (
    <section className="page narrow">
      <h1>{signup ? 'Tạo tài khoản' : 'Đăng nhập'}</h1>
      <form onSubmit={submit} className="form">
        {signup && <label>Họ tên<input required {...field('name')} /></label>}
        <label>Email<input type="email" required autoComplete="email" {...field('email')} /></label>
        <label>Mật khẩu<input type="password" required minLength={signup ? 6 : undefined} autoComplete={signup ? 'new-password' : 'current-password'} {...field('password')} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="btn">{signup ? 'Đăng ký' : 'Đăng nhập'}</button>
      </form>
      <p>{signup ? <>Đã có tài khoản? <Link to="/login">Đăng nhập</Link></> : <>Chưa có tài khoản? <Link to="/signup">Đăng ký</Link></>}</p>
    </section>
  );
}
export const Login = () => <AuthForm mode="login" />;
export const Signup = () => <AuthForm mode="signup" />;

const EMPTY_ADDRESS = { name: '', line1: '', line2: '', city: '', state: '', postalCode: '', country: 'VN' };
export const ADDRESS_FIELDS = [['name', 'Người nhận'], ['line1', 'Địa chỉ'], ['line2', 'Địa chỉ 2 (tùy chọn)'], ['city', 'Thành phố'], ['state', 'Tỉnh/Bang'], ['postalCode', 'Mã bưu chính'], ['country', 'Quốc gia']];
export const formatAddress = (a) => [a.name, a.line1, a.line2, a.city, a.state, a.postalCode, a.country].filter(Boolean).join(', ');

export function Account() {
  const { user, setUser, toast, refresh } = useApp();
  const [tab, setTab] = useState('profile');
  const [name, setName] = useState(user.name);
  const [address, setAddress] = useState(EMPTY_ADDRESS);
  const [wishlist, setWishlist] = useState([]);
  const [notes, setNotes] = useState({ notifications: [], unread: 0 });
  const [coupons, setCoupons] = useState([]);

  const loadNotes = () => api('/notifications').then(setNotes).then(refresh).catch(() => {});
  useEffect(() => {
    if (tab === 'wishlist') api('/account/wishlist').then(setWishlist).catch(() => {});
    if (tab === 'notifications') loadNotes();
    if (tab === 'coupons') api('/coupons').then(setCoupons).catch(() => {});
  }, [tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn, msg) => { try { await fn(); toast(msg); } catch (e) { toast(e.message, 'error'); } };
  const saveName = (e) => { e.preventDefault(); run(async () => setUser(await api('/account/profile', { method: 'PUT', body: { name } })), 'Đã cập nhật hồ sơ'); };
  const addAddress = (e) => {
    e.preventDefault();
    run(async () => { setUser({ ...user, addresses: await api('/account/addresses', { method: 'POST', body: address }) }); setAddress(EMPTY_ADDRESS); }, 'Đã thêm địa chỉ');
  };
  const removeAddress = (id) => run(async () => setUser({ ...user, addresses: await api(`/account/addresses/${id}`, { method: 'DELETE' }) }), 'Đã xóa địa chỉ');

  const TABS = { profile: 'Hồ sơ', addresses: 'Địa chỉ', wishlist: 'Yêu thích', coupons: 'Coupon', notifications: `Thông báo${notes.unread ? ` (${notes.unread})` : ''}` };
  return (
    <section className="page">
      <h1>Tài khoản</h1>
      <div className="tabs" role="tablist">
        {Object.entries(TABS).map(([k, v]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'tab active' : 'tab'} onClick={() => setTab(k)}>{v}</button>)}
      </div>

      {tab === 'profile' && (
        <form onSubmit={saveName} className="form narrow">
          <label>Email<input value={user.email} disabled /></label>
          <label>Họ tên<input required value={name} onChange={(e) => setName(e.target.value)} /></label>
          <p className="muted small">Thành viên từ {date(user.created_at)}</p>
          <button className="btn">Lưu</button>
        </form>
      )}

      {tab === 'addresses' && (
        <div className="two-col">
          <div>
            {user.addresses.length === 0 && <p className="muted">Chưa có địa chỉ.</p>}
            {user.addresses.map((a) => (
              <div key={a.id} className="box row between">
                <span>{formatAddress(a)}</span>
                <button className="btn ghost small" onClick={() => removeAddress(a.id)}>Xóa</button>
              </div>
            ))}
          </div>
          <form onSubmit={addAddress} className="form box">
            <h3>Thêm địa chỉ</h3>
            {ADDRESS_FIELDS.map(([k, label]) => (
              <label key={k}>{label}<input required={k !== 'line2'} value={address[k]} onChange={(e) => setAddress({ ...address, [k]: e.target.value })} /></label>
            ))}
            <button className="btn">Thêm</button>
          </form>
        </div>
      )}

      {tab === 'wishlist' && (wishlist.length ? <div className="grid">{wishlist.map((p) => <ProductCard key={p.id} p={p} />)}</div> : <p className="muted">Danh sách yêu thích trống.</p>)}

      {tab === 'coupons' && (
        coupons.length ? (
          <table><thead><tr><th>Mã</th><th>Giảm</th><th>Hết hạn</th></tr></thead>
            <tbody>{coupons.map((c) => <tr key={c.code}><td><code>{c.code}</code></td><td>{c.discount_percent}%</td><td>{date(c.expires_at)}</td></tr>)}</tbody>
          </table>
        ) : <p className="muted">Bạn chưa có coupon khả dụng.</p>
      )}

      {tab === 'notifications' && (
        <div>
          <button className="btn ghost small" onClick={() => run(async () => { await api('/notifications/read-all', { method: 'PATCH' }); await loadNotes(); }, 'Đã đánh dấu tất cả đã đọc')}>Đánh dấu tất cả đã đọc</button>
          {notes.notifications.length === 0 && <p className="muted">Không có thông báo.</p>}
          {notes.notifications.map((n) => (
            <div key={n.id} className={`box row between ${n.is_read ? 'read' : ''}`}>
              <div><strong>{n.title}</strong><p>{n.message}</p><p className="muted small">{date(n.created_at)}</p></div>
              {!n.is_read && <button className="btn ghost small" onClick={() => run(async () => { await api(`/notifications/${n.id}/read`, { method: 'PATCH' }); await loadNotes(); }, 'Đã đọc')}>Đã đọc</button>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

