import { useState } from 'react';
import { api } from '../api.js';
import { useApp } from '../App.jsx';

export function Contact() {
  const { user, toast } = useApp();
  const [form, setForm] = useState({ name: user?.name || '', email: user?.email || '', subject: '', message: '' });
  const [sent, setSent] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    try { await api('/support/contact', { method: 'POST', body: form }); setSent(true); toast('Đã gửi liên hệ'); } catch (err) { toast(err.message, 'error'); }
  };
  const field = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) });
  return (
    <section className="page narrow">
      <h1>Liên hệ</h1>
      {sent ? <p>Cảm ơn bạn! Chúng tôi sẽ phản hồi sớm.</p> : (
        <form className="form" onSubmit={submit}>
          <label>Họ tên<input required {...field('name')} /></label>
          <label>Email<input type="email" required {...field('email')} /></label>
          <label>Chủ đề<input required {...field('subject')} /></label>
          <label>Nội dung<textarea required rows={5} {...field('message')} /></label>
          <button className="btn">Gửi</button>
        </form>
      )}
    </section>
  );
}

export function Unsubscribe() {
  const { toast } = useApp();
  const [email, setEmail] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    try { await api('/support/unsubscribe', { method: 'POST', body: { email } }); toast('Đã hủy đăng ký bản tin'); setEmail(''); } catch (err) { toast(err.message, 'error'); }
  };
  return (
    <section className="page narrow">
      <h1>Hủy đăng ký bản tin</h1>
      <form className="form" onSubmit={submit}>
        <label>Email<input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <button className="btn">Hủy đăng ký</button>
      </form>
    </section>
  );
}

const FAQ = [
  ['Thanh toán như thế nào?', 'Cửa hàng dùng thanh toán mô phỏng: không thu thập thẻ và không trừ tiền thật.'],
  ['Tôi có thể hủy đơn không?', 'Được, khi đơn còn ở trạng thái "Đang xử lý". Vào Đơn hàng → chọn đơn → Hủy đơn.'],
  ['Ai được viết đánh giá?', 'Khách đã mua sản phẩm trong đơn chưa hủy/hoàn tiền. Đánh giá hiển thị sau khi được duyệt.'],
  ['Coupon dùng thế nào?', 'Coupon gắn với tài khoản của bạn. Nhập mã ở giỏ hàng trước khi đặt hàng.'],
];
export function Faq() {
  return (
    <section className="page narrow">
      <h1>Câu hỏi thường gặp</h1>
      {FAQ.map(([q, a]) => <details key={q} className="box"><summary>{q}</summary><p>{a}</p></details>)}
    </section>
  );
}

export function Shipping() {
  return (
    <section className="page narrow">
      <h1>Vận chuyển & đổi trả</h1>
      <p>Đơn hàng được xử lý trong 1–2 ngày làm việc. Khi đơn được giao cho đơn vị vận chuyển, mã vận đơn sẽ hiển thị trong chi tiết đơn hàng.</p>
      <p>Đổi trả trong 30 ngày với sản phẩm chưa qua sử dụng. Liên hệ bộ phận hỗ trợ để được hướng dẫn.</p>
    </section>
  );
}
