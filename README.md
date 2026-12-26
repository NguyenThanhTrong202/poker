# Tiến Lên Miền Nam Online

Game bài **Tiến Lên Miền Nam Online** (hỗ trợ **2–4 người chơi**) xây dựng theo kiến trúc monorepo TypeScript gọn nhẹ (`shared/`, `server/`, `client/`):
- **Luật chuẩn miền Nam**: 3♠ đi trước ván đầu, nhất đi trước ván sau, luật chặt heo / chặt đè / 4 đôi thông chặt không cần vòng, tới trắng, thối 2 / thối hàng / cóng, đồng hồ 25s/lượt.
- **Bảo mật & đồng bộ**: Toàn bộ kiểm tra luật chạy trên server kèm **State Masking** và **Reconnect** theo `playerToken` khi F5.
- **Tương tác realtime**: Khung chat chống spam (500ms, 150 ký tự) + chat nhanh/emoji + bong bóng 3 giây, **Voice Chat WebRTC Mesh P2P** (mặc định tắt mic, Push-to-Talk phím `Space`, vòng sáng xanh khi nói, tắt tiếng riêng từng người) và **âm thanh tổng hợp Web Audio API** (không cần file MP3).

---

## 1. Chạy Local

Yêu cầu: **Node.js ≥ 20**.

```bash
# Cài dependencies cho cả 3 workspace
npm install

# Chạy toàn bộ unit test (shared + server + client)
npm test

# Chạy đồng thời server (http://localhost:3001) và client (http://localhost:5173)
npm run dev

# Build production kiểm tra cả shared, server và client
npm run build
```

Mở **2–4 tab trình duyệt** tại `http://localhost:5173` để tạo phòng, vào phòng bằng mã 4 ký tự và chơi thử ngay.

---

## 2. Cấu hình Biến Môi Trường

Sao chép từ file mẫu nếu cần tùy chỉnh:
- **Backend** ([`server/.env.example`](server/.env.example)):
  - `PORT`: Cổng server (mặc định `3001`, Render/Railway tự cấp).
  - `CLIENT_ORIGIN`: Origin Frontend được phép qua CORS & Socket.IO (phân cách bằng dấu phẩy nếu nhiều domain, **không** có dấu `/` ở cuối).
- **Frontend** ([`client/.env.example`](client/.env.example)):
  - `VITE_SERVER_URL`: URL Backend HTTPS khi deploy (để trống khi chạy local vì Vite đã proxy `/socket.io`).
  - `VITE_ICE_SERVERS`: Mảng JSON các STUN/TURN server cho WebRTC (mặc định `stun:stun.l.google.com:19302`).

> **Lưu ý HTTPS**: Trình duyệt trên điện thoại và máy khác bắt buộc trang phải chạy qua **HTTPS** mới cho phép gọi `navigator.mediaDevices.getUserMedia` (bật mic). Cả Vercel, Render và Railway đều cấp chứng chỉ HTTPS miễn phí tự động.

---

## 3. Deploy Online (Vercel + Render / Railway)

### Bước A: Deploy Backend (`server/`) lên Render hoặc Railway
1. Kết nối repo Git lên **Render** (Web Service) hoặc **Railway** (New Project from GitHub).
2. Giữ **Root Directory** là thư mục gốc repo (để npm workspaces cài được `@tienlen/shared`):
   - **Build Command**: `npm install && npm run build --workspace=shared && npm run build --workspace=server`
   - **Start Command**: `npm run start --workspace=server`
3. Thêm Environment Variables trên Render/Railway:
   - `CLIENT_ORIGIN=https://<ten-app-cua-ban>.vercel.app` (điền lại chính xác sau khi tạo xong bước B).
4. Kiểm tra hoạt động tại `https://<backend-domain>/health` (trả về `{"status":"ok",...}`).

### Bước B: Deploy Frontend (`client/`) lên Vercel
1. Import repo lên **Vercel**, cấu hình trong Project Settings:
   - **Root Directory**: để gốc repo (hoặc dùng Build Command ở root).
   - **Install Command**: `npm install`
   - **Build Command**: `npm run build --workspace=client`
   - **Output Directory**: `client/dist`
2. Thêm Environment Variables trên Vercel:
   - `VITE_SERVER_URL=https://<backend-domain>`
   - `VITE_ICE_SERVERS=[{"urls":"stun:stun.l.google.com:19302"}, ...]` *(xem mục 4 để thêm TURN)*
3. Deploy xong, quay lại Render/Railway cập nhật đúng `CLIENT_ORIGIN` là URL Vercel vừa tạo và restart backend.

---

## 4. Thêm TURN Server miễn phí cho Voice Chat xuyên mạng 4G

Mạng 4G/5G di động thường nằm sau Symmetric NAT nên chỉ dùng STUN sẽ dễ mất tiếng. Bạn có thể thêm **TURN server miễn phí** vào biến `VITE_ICE_SERVERS` trên Vercel:

### Cách 1: Metered.ca Open Relay (miễn phí 500MB/tháng)
1. Đăng ký tài khoản miễn phí tại [metered.ca/tools/openrelay](https://www.metered.ca/tools/openrelay/) và tạo API / TURN credentials (`username`, `credential`).
2. Điền vào `VITE_ICE_SERVERS` trên Vercel (1 dòng JSON):
```json
[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:standard.relay.metered.ca:80","username":"<YOUR_USERNAME>","credential":"<YOUR_CREDENTIAL>"},{"urls":"turn:standard.relay.metered.ca:443?transport=tcp","username":"<YOUR_USERNAME>","credential":"<YOUR_CREDENTIAL>"},{"urls":"turns:standard.relay.metered.ca:443?transport=tcp","username":"<YOUR_USERNAME>","credential":"<YOUR_CREDENTIAL>"}]
```

### Cách 2: Cloudflare Calls TURN (miễn phí 1TB/tháng)
1. Vào Cloudflare Dashboard → **Calls** → **TURN Keys** → tạo TURN Token mới và sinh `username` + `credential` (hoặc gọi API sinh credentials ngắn hạn).
2. Điền vào `VITE_ICE_SERVERS`:
```json
[{"urls":"stun:stun.cloudflare.com:3478"},{"urls":"turn:turn.cloudflare.com:3478?transport=udp","username":"<CF_USERNAME>","credential":"<CF_CREDENTIAL>"},{"urls":"turns:turn.cloudflare.com:5349?transport=tcp","username":"<CF_USERNAME>","credential":"<CF_CREDENTIAL>"}]
```

Sau khi cập nhật `VITE_ICE_SERVERS` trên Vercel, bấm **Redeploy** để áp dụng.
