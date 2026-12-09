// Token lives in sessionStorage so every browser tab keeps its own session (FR-06).
const KEY = 'tt_token';
export const getToken = () => sessionStorage.getItem(KEY);
export const setToken = (t) => (t ? sessionStorage.setItem(KEY, t) : sessionStorage.removeItem(KEY));

export async function api(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.message || `Lỗi ${res.status}`), { status: res.status });
  return data;
}

export const money = (n) => `$${Number(n).toFixed(2)}`;
export const date = (d) => new Date(d).toLocaleString('vi-VN');
export const STATUS_VI = {
  processing: 'Đang xử lý', shipped: 'Đang giao', delivered: 'Đã giao', refunded: 'Đã hoàn tiền', cancelled: 'Đã hủy',
  pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối', new: 'Mới', in_progress: 'Đang xử lý', resolved: 'Đã xử lý',
  subscribed: 'Đang đăng ký', unsubscribed: 'Đã hủy đăng ký', paid: 'Đã thanh toán',
};
