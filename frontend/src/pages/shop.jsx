import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, date, money } from '../api.js';
import { useApp } from '../App.jsx';

const CAT_VI = { men: 'Nam', women: 'Nữ', accessories: 'Phụ kiện' };
const totalStock = (p) => (p.variants.length ? p.variants.reduce((s, v) => s + v.stock, 0) : p.stock);

export function ProductCard({ p }) {
  return (
    <Link to={`/products/${p.id}`} className="card">
      <img src={p.image} alt={p.name} loading="lazy" />
      <div className="card-body">
        <span className="muted small">{CAT_VI[p.category] || p.category}</span>
        <strong>{p.name}</strong>
        <span>{money(p.price)}{totalStock(p) === 0 && <em className="tag">Hết hàng</em>}</span>
      </div>
    </Link>
  );
}

export function Home() {
  const [featured, setFeatured] = useState([]);
  useEffect(() => { api('/products/featured').then(setFeatured).catch(() => {}); }, []);
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">Bộ sưu tập Đông 2026</p>
          <h1>Mặc ít hơn,<br />mặc tốt hơn.</h1>
          <p>Chất liệu tự nhiên, đường may bền và phom dáng không lỗi mốt.</p>
          <Link to="/shop" className="btn">Mua sắm ngay</Link>
        </div>
        <img src="/images/jacket-olive.svg" alt="" />
      </section>
      <section className="page">
        <div className="cats">
          {Object.entries(CAT_VI).map(([k, v]) => <Link key={k} to={`/shop?category=${k}`} className="cat">{v}</Link>)}
        </div>
        <h2>Nổi bật</h2>
        <div className="grid">{featured.map((p) => <ProductCard key={p.id} p={p} />)}</div>
      </section>
    </>
  );
}

export function Shop() {
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const set = (key, value) => {
    const next = new URLSearchParams(params);
    value ? next.set(key, value) : next.delete(key);
    if (key !== 'page') next.delete('page');
    setParams(next);
  };
  useEffect(() => {
    setError('');
    api(`/products?${params}`).then(setData).catch((e) => setError(e.message));
  }, [params]);

  return (
    <section className="page shop">
      <aside className="filters">
        <h3>Bộ lọc</h3>
        <label>Tìm kiếm<input defaultValue={params.get('search') || ''} key={params.get('search')} onKeyDown={(e) => e.key === 'Enter' && set('search', e.target.value)} placeholder="Nhấn Enter" /></label>
        <label>Danh mục
          <select value={params.get('category') || ''} onChange={(e) => set('category', e.target.value)}>
            <option value="">Tất cả</option>
            {data?.categories.map((c) => <option key={c} value={c}>{CAT_VI[c] || c}</option>)}
          </select>
        </label>
        <label>Giá từ<input type="number" min="0" defaultValue={params.get('minPrice') || ''} onBlur={(e) => set('minPrice', e.target.value)} /></label>
        <label>Giá đến<input type="number" min="0" defaultValue={params.get('maxPrice') || ''} onBlur={(e) => set('maxPrice', e.target.value)} /></label>
        <label className="check"><input type="checkbox" checked={params.get('inStock') === 'true'} onChange={(e) => set('inStock', e.target.checked ? 'true' : '')} /> Còn hàng</label>
        <label>Sắp xếp
          <select value={params.get('sort') || 'newest'} onChange={(e) => set('sort', e.target.value)}>
            <option value="newest">Mới nhất</option>
            <option value="price_asc">Giá tăng dần</option>
            <option value="price_desc">Giá giảm dần</option>
            <option value="name">Tên A–Z</option>
          </select>
        </label>
      </aside>
      <div>
        {error && <p className="error">{error}</p>}
        {data && <p className="muted">{data.total} sản phẩm</p>}
        {data?.products.length === 0 && <p>Không có sản phẩm phù hợp.</p>}
        <div className="grid">{data?.products.map((p) => <ProductCard key={p.id} p={p} />)}</div>
        {data && data.totalPages > 1 && (
          <div className="pager">
            {Array.from({ length: data.totalPages }, (_, i) => i + 1).map((n) => (
              <button key={n} className={n === data.page ? 'btn small' : 'btn ghost small'} onClick={() => set('page', String(n))}>{n}</button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Stars({ value }) {
  return <span className="stars" aria-label={`${value} sao`}>{'★'.repeat(Math.round(value))}{'☆'.repeat(5 - Math.round(value))}</span>;
}

export function ProductPage() {
  const { id } = useParams();
  const { user, toast, refresh } = useApp();
  const navigate = useNavigate();
  const [p, setP] = useState(null);
  const [error, setError] = useState('');
  const [variantId, setVariantId] = useState('');
  const [qty, setQty] = useState(1);
  const [reviews, setReviews] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [recs, setRecs] = useState([]);
  const [review, setReview] = useState({ rating: 5, title: '', comment: '' });
  const [question, setQuestion] = useState('');

  const loadExtras = () => {
    api(`/account/reviews/${id}`).then(setReviews).catch(() => {});
    api(`/questions/${id}`).then(setQuestions).catch(() => {});
  };
  useEffect(() => {
    setP(null); setError(''); setVariantId(''); setQty(1);
    api(`/products/${id}`).then(setP).catch((e) => setError(e.status === 404 ? 'Sản phẩm không tồn tại.' : e.message));
    api(`/products/recommendations?productId=${id}`).then(setRecs).catch(() => {});
    loadExtras();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <p className="page error">{error}</p>;
  if (!p) return <p className="page">Đang tải…</p>;
  const variant = p.variants.find((v) => v.id === variantId);
  const stock = p.variants.length ? variant?.stock ?? null : p.stock;
  const price = variant?.price ?? p.price;

  const guard = () => { if (!user) { navigate('/login'); return false; } return true; };
  const addToCart = async () => {
    if (!guard()) return;
    try {
      await api('/cart', { method: 'POST', body: { productId: p.id, variantId: variantId || null, quantity: qty } });
      toast('Đã thêm vào giỏ hàng');
      refresh();
    } catch (e) { toast(e.message, 'error'); }
  };
  const toggleWish = async () => {
    if (!guard()) return;
    try {
      const r = await api(`/account/wishlist/${p.id}`, { method: 'POST' });
      toast(r.inWishlist ? 'Đã thêm vào yêu thích' : 'Đã bỏ khỏi yêu thích');
    } catch (e) { toast(e.message, 'error'); }
  };
  const submitReview = async (e) => {
    e.preventDefault();
    try {
      await api(`/account/reviews/${p.id}`, { method: 'POST', body: { ...review, rating: Number(review.rating) } });
      toast('Đã gửi đánh giá, chờ quản trị viên duyệt');
      setReview({ rating: 5, title: '', comment: '' });
    } catch (e) { toast(e.message, 'error'); }
  };
  const submitQuestion = async (e) => {
    e.preventDefault();
    try {
      await api(`/questions/${p.id}`, { method: 'POST', body: { question } });
      toast('Đã gửi câu hỏi');
      setQuestion('');
      loadExtras();
    } catch (e) { toast(e.message, 'error'); }
  };

  return (
    <section className="page">
      <div className="product">
        <img src={p.image} alt={p.name} />
        <div>
          <p className="muted">{CAT_VI[p.category] || p.category}</p>
          <h1>{p.name}</h1>
          <p className="price">{money(price)}</p>
          {reviews?.count > 0 && <p><Stars value={reviews.average} /> {reviews.average} ({reviews.count} đánh giá)</p>}
          <p>{p.description}</p>
          {p.variants.length > 0 && (
            <div className="variants" role="radiogroup" aria-label="Kích cỡ">
              {p.variants.map((v) => (
                <button key={v.id} role="radio" aria-checked={v.id === variantId} disabled={v.stock === 0}
                  className={v.id === variantId ? 'chip active' : 'chip'} onClick={() => setVariantId(v.id)}>{v.name}</button>
              ))}
            </div>
          )}
          <p className="muted">{stock === null ? 'Chọn kích cỡ để xem tồn kho' : stock > 0 ? `Còn ${stock} sản phẩm` : 'Hết hàng'}</p>
          <div className="row">
            <input type="number" min="1" max={stock || 1} value={qty} aria-label="Số lượng" onChange={(e) => setQty(Math.max(1, parseInt(e.target.value, 10) || 1))} style={{ width: 80 }} />
            <button className="btn" disabled={stock === 0 || (p.variants.length > 0 && !variant)} onClick={addToCart}>
              {p.variants.length > 0 && !variant ? 'Chọn kích cỡ' : stock === 0 ? 'Hết hàng' : 'Thêm vào giỏ'}
            </button>
            <button className="btn ghost" onClick={toggleWish} aria-label="Yêu thích">♡ Yêu thích</button>
          </div>
        </div>
      </div>

      <div className="two-col">
        <div>
          <h2>Đánh giá</h2>
          {reviews?.reviews.length === 0 && <p className="muted">Chưa có đánh giá.</p>}
          {reviews?.reviews.map((r) => (
            <div key={r.id} className="box">
              <Stars value={r.rating} /> <strong>{r.title}</strong>
              <p>{r.comment}</p>
              <p className="muted small">{r.user_name} · {date(r.created_at)}</p>
            </div>
          ))}
          {user && (
            <form onSubmit={submitReview} className="form box">
              <h3>Viết đánh giá</h3>
              <label>Điểm
                <select value={review.rating} onChange={(e) => setReview({ ...review, rating: e.target.value })}>
                  {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} sao</option>)}
                </select>
              </label>
              <label>Tiêu đề<input value={review.title} onChange={(e) => setReview({ ...review, title: e.target.value })} /></label>
              <label>Nhận xét<textarea required value={review.comment} onChange={(e) => setReview({ ...review, comment: e.target.value })} /></label>
              <button className="btn">Gửi đánh giá</button>
              <p className="muted small">Chỉ khách đã mua sản phẩm mới được đánh giá.</p>
            </form>
          )}
        </div>
        <div>
          <h2>Hỏi đáp</h2>
          {questions.length === 0 && <p className="muted">Chưa có câu hỏi.</p>}
          {questions.map((q) => (
            <div key={q.id} className="box">
              <p><strong>H:</strong> {q.question} <span className="muted small">— {q.user_name}</span></p>
              <p>{q.answer ? <><strong>Đ:</strong> {q.answer}</> : <em className="muted">Chưa có trả lời</em>}</p>
            </div>
          ))}
          {user && (
            <form onSubmit={submitQuestion} className="form box">
              <label>Đặt câu hỏi<textarea required value={question} onChange={(e) => setQuestion(e.target.value)} /></label>
              <button className="btn">Gửi câu hỏi</button>
            </form>
          )}
        </div>
      </div>

      {recs.length > 0 && <><h2>Có thể bạn thích</h2><div className="grid">{recs.map((r) => <ProductCard key={r.id} p={r} />)}</div></>}
    </section>
  );
}
