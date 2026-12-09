import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, date, money, STATUS_VI } from '../api.js';
import { useApp } from '../App.jsx';
import { ADDRESS_FIELDS, formatAddress } from './account.jsx';

export function Cart() {
  const { user, toast, refresh } = useApp();
  const navigate = useNavigate();
  const [cart, setCart] = useState(null);
  const [addressId, setAddressId] = useState(user.addresses[0]?.id || 'new');
  const [address, setAddress] = useState({ name: user.name, line1: '', line2: '', city: '', state: '', postalCode: '', country: 'VN' });
  const [code, setCode] = useState('');
  const [coupon, setCoupon] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { api('/cart').then(setCart).catch((e) => toast(e.message, 'error')); }, [toast]);
  const update = async (fn) => { try { setCart(await fn()); refresh(); } catch (e) { toast(e.message, 'error'); } };
  const variantQs = (i) => (i.variant_id ? `?variantId=${encodeURIComponent(i.variant_id)}` : '');

  const applyCoupon = async () => {
    try {
      setCoupon(await api('/coupons/validate', { method: 'POST', body: { code } }));
      toast('Đã áp dụng coupon');
    } catch (e) { setCoupon(null); toast(e.message, 'error'); }
  };

  const checkout = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const chosen = addressId === 'new' ? address : user.addresses.find((a) => a.id === addressId);
      const session = await api('/payments/create-checkout-session', { method: 'POST', body: { address: chosen, couponCode: coupon?.code } });
      navigate(`/checkout/success?session_id=${session.sessionId}`);
    } catch (err) { toast(err.message, 'error'); } finally { setBusy(false); }
  };

  if (!cart) return <p className="page">Đang tải…</p>;
  if (!cart.items.length) return <section className="page"><h1>Giỏ hàng</h1><p>Giỏ hàng trống. <Link to="/shop">Tiếp tục mua sắm</Link></p></section>;
  const discount = coupon ? Math.round(cart.subtotal * 100 * coupon.discount_percent / 100) / 100 : 0;

  return (
    <section className="page">
      <h1>Giỏ hàng</h1>
      <div className="two-col wide-left">
        <div>
          <table>
            <thead><tr><th>Sản phẩm</th><th>Đơn giá</th><th>Số lượng</th><th>Thành tiền</th><th /></tr></thead>
            <tbody>
              {cart.items.map((i) => (
                <tr key={i.product_id + (i.variant_id || '')}>
                  <td className="row"><img src={i.image} alt="" className="thumb" /><span><Link to={`/products/${i.product_id}`}>{i.name}</Link>{i.variant_name && <span className="muted"> · {i.variant_name}</span>}{i.quantity > i.available && <em className="error small"> Chỉ còn {i.available}</em>}</span></td>
                  <td>{money(i.price)}</td>
                  <td><input type="number" min="1" max={i.available} defaultValue={i.quantity} aria-label="Số lượng" style={{ width: 70 }}
                    onBlur={(e) => { const q = parseInt(e.target.value, 10); if (q !== i.quantity) update(() => api(`/cart/${i.product_id}`, { method: 'PUT', body: { quantity: q, variantId: i.variant_id } })); }} /></td>
                  <td>{money(i.line_total)}</td>
                  <td><button className="btn ghost small" onClick={() => update(() => api(`/cart/${i.product_id}${variantQs(i)}`, { method: 'DELETE' }))}>Xóa</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form className="box form" onSubmit={checkout}>
          <h3>Thanh toán</h3>
          <label>Địa chỉ giao hàng
            <select value={addressId} onChange={(e) => setAddressId(e.target.value)}>
              {user.addresses.map((a) => <option key={a.id} value={a.id}>{formatAddress(a)}</option>)}
              <option value="new">+ Nhập địa chỉ mới</option>
            </select>
          </label>
          {addressId === 'new' && ADDRESS_FIELDS.map(([k, label]) => (
            <label key={k}>{label}<input required={k !== 'line2'} value={address[k]} onChange={(e) => setAddress({ ...address, [k]: e.target.value })} /></label>
          ))}
          <div className="row">
            <input placeholder="Mã coupon" aria-label="Mã coupon" value={code} onChange={(e) => setCode(e.target.value)} />
            <button type="button" className="btn ghost" onClick={applyCoupon}>Áp dụng</button>
          </div>
          <dl className="totals">
            <dt>Tạm tính</dt><dd>{money(cart.subtotal)}</dd>
            {coupon && <><dt>Giảm ({coupon.code} −{coupon.discount_percent}%)</dt><dd>−{money(discount)}</dd></>}
            <dt><strong>Tổng</strong></dt><dd><strong>{money(cart.subtotal - discount)}</strong></dd>
          </dl>
          <button className="btn" disabled={busy}>{busy ? 'Đang xử lý…' : 'Đặt hàng (thanh toán mô phỏng)'}</button>
          <p className="muted small">Đây là thanh toán mô phỏng, không thu tiền thật và không cần thẻ.</p>
        </form>
      </div>
    </section>
  );
}

// Simulated payment page: the user confirms, then the API turns the session into an order.
export function CheckoutSuccess() {
  const [params] = useSearchParams();
  const { toast, refresh } = useApp();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sessionId = params.get('session_id');
  const done = useRef(false);

  const confirm = async () => {
    if (done.current) return;
    done.current = true;
    setBusy(true);
    try {
      setOrder(await api('/payments/checkout-success', { method: 'POST', body: { sessionId } }));
      refresh();
      toast('Thanh toán thành công');
    } catch (e) { setError(e.message); done.current = false; } finally { setBusy(false); }
  };

  if (order) {
    return (
      <section className="page narrow">
        <h1>Cảm ơn bạn!</h1>
        <p>Đơn hàng <strong>#{order.id.slice(0, 8)}</strong> đã được tạo, tổng {money(order.total)}.</p>
        <Link className="btn" to={`/orders/${order.id}`}>Xem đơn hàng</Link>
      </section>
    );
  }
  return (
    <section className="page narrow">
      <h1>Xác nhận thanh toán mô phỏng</h1>
      <p>Nhấn xác nhận để hoàn tất thanh toán giả lập cho phiên <code>{sessionId?.slice(0, 8)}</code>.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row">
        <button className="btn" disabled={busy || !sessionId} onClick={confirm}>Xác nhận thanh toán</button>
        <Link className="btn ghost" to="/checkout/cancel">Hủy</Link>
      </div>
    </section>
  );
}

export function CheckoutCancel() {
  return <section className="page narrow"><h1>Đã hủy thanh toán</h1><p>Giỏ hàng của bạn vẫn được giữ nguyên.</p><Link className="btn" to="/cart">Về giỏ hàng</Link></section>;
}

export function Orders() {
  const [orders, setOrders] = useState(null);
  useEffect(() => { api('/orders').then(setOrders).catch(() => setOrders([])); }, []);
  return (
    <section className="page">
      <h1>Đơn hàng của tôi</h1>
      {orders?.length === 0 && <p className="muted">Bạn chưa có đơn hàng.</p>}
      {orders?.length > 0 && (
        <table>
          <thead><tr><th>Mã</th><th>Ngày</th><th>Trạng thái</th><th>Tổng</th></tr></thead>
          <tbody>{orders.map((o) => (
            <tr key={o.id}><td><Link to={`/orders/${o.id}`}>#{o.id.slice(0, 8)}</Link></td><td>{date(o.created_at)}</td><td><span className={`status ${o.status}`}>{STATUS_VI[o.status]}</span></td><td>{money(o.total)}</td></tr>
          ))}</tbody>
        </table>
      )}
    </section>
  );
}

export function OrderDetail() {
  const { id } = useParams();
  const { toast } = useApp();
  const [order, setOrder] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { api(`/orders/${id}`).then(setOrder).catch((e) => setError(e.message)); }, [id]);
  const cancel = async () => {
    if (!window.confirm('Hủy đơn hàng này?')) return;
    try { setOrder(await api(`/orders/${id}/cancel`, { method: 'POST' })); toast('Đã hủy đơn và hoàn tiền'); } catch (e) { toast(e.message, 'error'); }
  };
  if (error) return <p className="page error">{error}</p>;
  if (!order) return <p className="page">Đang tải…</p>;
  return <section className="page"><OrderView order={order} />{order.status === 'processing' && <button className="btn danger" onClick={cancel}>Hủy đơn</button>}</section>;
}

export function OrderView({ order }) {
  const steps = ['processing', 'shipped', 'delivered'];
  return (
    <div>
      <h1>Đơn hàng #{order.id.slice(0, 8)}</h1>
      <p className="muted">{date(order.created_at)} · Thanh toán: {STATUS_VI[order.payment_status]}</p>
      {order.status === 'cancelled' || order.status === 'refunded'
        ? <p><span className={`status ${order.status}`}>{STATUS_VI[order.status]}</span></p>
        : <ol className="steps">{steps.map((s) => <li key={s} className={steps.indexOf(s) <= steps.indexOf(order.status) ? 'done' : ''}>{STATUS_VI[s]}</li>)}</ol>}
      {order.tracking_number && <p>Vận đơn: <strong>{order.tracking_number}</strong> ({order.carrier || 'N/A'})</p>}
      <p>Giao đến: {formatAddress(order.address)}</p>
      <table>
        <thead><tr><th>Sản phẩm</th><th>Đơn giá</th><th>SL</th><th>Thành tiền</th></tr></thead>
        <tbody>{order.products.map((p) => (
          <tr key={p.productId + (p.variantId || '')}><td>{p.name}{p.variantName && ` · ${p.variantName}`}</td><td>{money(p.price)}</td><td>{p.quantity}</td><td>{money(p.price * p.quantity)}</td></tr>
        ))}</tbody>
      </table>
      <dl className="totals">
        <dt>Tạm tính</dt><dd>{money(order.subtotal)}</dd>
        {order.discount > 0 && <><dt>Giảm giá ({order.coupon_code})</dt><dd>−{money(order.discount)}</dd></>}
        <dt><strong>Tổng</strong></dt><dd><strong>{money(order.total)}</strong></dd>
      </dl>
    </div>
  );
}
