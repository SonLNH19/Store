import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom';
import { api, getToken, setToken } from './api.js';
import { Home, ProductPage, Shop } from './pages/shop.jsx';
import { Account, Login, Signup } from './pages/account.jsx';
import { Cart, CheckoutCancel, CheckoutSuccess, OrderDetail, Orders } from './pages/checkout.jsx';
import { Contact, Faq, Shipping, Unsubscribe } from './pages/support.jsx';
import Admin from './pages/admin.jsx';

const Ctx = createContext(null);
export const useApp = () => useContext(Ctx);

function Header() {
  const { user, cartCount, unread, logout } = useApp();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <header className="header">
      <Link to="/" className="logo">Thread<span>Theory</span></Link>
      <nav>
        <NavLink to="/shop">Cửa hàng</NavLink>
        <NavLink to="/shop?category=men">Nam</NavLink>
        <NavLink to="/shop?category=women">Nữ</NavLink>
        <NavLink to="/shop?category=accessories">Phụ kiện</NavLink>
        <NavLink to="/contact">Hỗ trợ</NavLink>
      </nav>
      <form className="search" onSubmit={(e) => { e.preventDefault(); navigate(`/shop?search=${encodeURIComponent(q)}`); }}>
        <input aria-label="Tìm sản phẩm" placeholder="Tìm sản phẩm…" value={q} onChange={(e) => setQ(e.target.value)} />
      </form>
      <div className="header-actions">
        {user ? (
          <>
            {user.role === 'admin' && <NavLink to="/admin">Quản trị</NavLink>}
            <NavLink to="/account">{user.name}{unread > 0 && <b className="badge">{unread}</b>}</NavLink>
            <NavLink to="/orders">Đơn hàng</NavLink>
            <button className="link" onClick={async () => { await logout(); navigate('/'); }}>Đăng xuất</button>
          </>
        ) : (
          <>
            <NavLink to="/login">Đăng nhập</NavLink>
            <NavLink to="/signup" className="btn small">Đăng ký</NavLink>
          </>
        )}
        <NavLink to="/cart" className="cart-link" aria-label={`Giỏ hàng, ${cartCount} sản phẩm`}>🛒 Giỏ hàng{cartCount > 0 && <b className="badge">{cartCount}</b>}</NavLink>
      </div>
    </header>
  );
}

function Footer() {
  const { toast } = useApp();
  const [email, setEmail] = useState('');
  const subscribe = async (e) => {
    e.preventDefault();
    try {
      await api('/support/subscribe', { method: 'POST', body: { email } });
      toast('Đã đăng ký nhận bản tin');
      setEmail('');
    } catch (err) { toast(err.message, 'error'); }
  };
  return (
    <footer className="footer">
      <div>
        <div className="logo">Thread<span>Theory</span></div>
        <p className="muted">Quần áo bền vững, cắt may tối giản.</p>
      </div>
      <div className="footer-links">
        <Link to="/faq">FAQ</Link>
        <Link to="/shipping">Vận chuyển & đổi trả</Link>
        <Link to="/contact">Liên hệ</Link>
        <Link to="/unsubscribe">Hủy đăng ký bản tin</Link>
      </div>
      <form onSubmit={subscribe} className="row">
        <input type="email" required placeholder="Email nhận bản tin" aria-label="Email nhận bản tin" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button className="btn">Đăng ký</button>
      </form>
    </footer>
  );
}

function RequireAuth({ role, children }) {
  const { user, ready } = useApp();
  if (!ready) return <p className="page">Đang tải…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (role && user.role !== role) return <p className="page">Bạn không có quyền truy cập trang này.</p>;
  return children;
}

export default function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);
  const [cartCount, setCartCount] = useState(0);
  const [unread, setUnread] = useState(0);
  const [toasts, setToasts] = useState([]);

  const toast = useCallback((text, type = 'ok') => {
    const id = Math.random();
    setToasts((t) => [...t, { id, text, type }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500);
  }, []);

  const refresh = useCallback(async () => {
    if (!getToken()) return;
    const [cart, notes] = await Promise.all([api('/cart'), api('/notifications')]).catch(() => [null, null]);
    if (cart) setCartCount(cart.items.reduce((s, i) => s + i.quantity, 0));
    if (notes) setUnread(notes.unread);
  }, []);

  useEffect(() => {
    if (!getToken()) return setReady(true);
    // Rotate this tab's token on load (FR-04); a bad/revoked token just signs the tab out.
    api('/auth/refresh-token', { method: 'POST' })
      .then(({ token, user }) => { setToken(token); setUser(user); })
      .catch(() => setToken(null))
      .finally(() => setReady(true));
  }, []);
  useEffect(() => { if (user) refresh(); }, [user, refresh]);

  const login = ({ token, user }) => { setToken(token); setUser(user); };
  const logout = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    setToken(null);
    setUser(null);
    setCartCount(0);
    setUnread(0);
  };

  return (
    <Ctx.Provider value={{ user, setUser, ready, login, logout, cartCount, unread, refresh, toast }}>
      <Header />
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/products/:id" element={<ProductPage />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signup" element={<Signup />} />
          <Route path="/account" element={<RequireAuth><Account /></RequireAuth>} />
          <Route path="/cart" element={<RequireAuth><Cart /></RequireAuth>} />
          <Route path="/checkout/success" element={<RequireAuth><CheckoutSuccess /></RequireAuth>} />
          <Route path="/checkout/cancel" element={<CheckoutCancel />} />
          <Route path="/orders" element={<RequireAuth><Orders /></RequireAuth>} />
          <Route path="/orders/:id" element={<RequireAuth><OrderDetail /></RequireAuth>} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/faq" element={<Faq />} />
          <Route path="/shipping" element={<Shipping />} />
          <Route path="/unsubscribe" element={<Unsubscribe />} />
          <Route path="/admin/*" element={<RequireAuth role="admin"><Admin /></RequireAuth>} />
          <Route path="*" element={<p className="page">Không tìm thấy trang.</p>} />
        </Routes>
      </main>
      <Footer />
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className={`toast ${t.type}`}>{t.text}</div>)}
      </div>
    </Ctx.Provider>
  );
}
