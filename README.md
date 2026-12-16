# LÚN-PVD · Tính lún xử lý nền đất yếu bằng bấc thấm

Ứng dụng web tính lún và thiết kế xử lý nền bằng **bấc thấm (PVD) + gia tải** và **PVD + hút chân không + gia tải**,
dựng lại từ bảng tính Excel *PVD_2 Step _ Settlement Calculations* (Cảng Liên Chiểu, bến 1+2, 08/2025).

Cấu trúc giống GRPS-ĐSTĐC: một tệp giao diện `public/index.html` (HTML/JS thuần, không thư viện) và một máy chủ Node.js
nhỏ giữ toàn bộ công thức ở `calc/engine.js`.

## Tính năng
- 44 hố khoan mẫu (2 giải pháp × tải khai thác 2T/4T) lấy từ các tệp Excel gốc.
- Lún khai thác: tức thời (Eu = β·Su), cố kết sơ cấp (phân tầng lấy tổng), thứ cấp (C'α).
- Cố kết với PVD theo Hansbo (Fn, Fs, Fr), U = 1 − (1 − Uv)(1 − Uh); gia tải 1 bước và 2 bước.
- Hút chân không: cộng áp lực chân không; vùng dưới mũi PVD cố kết đứng (chuỗi Terzaghi).
- Mặt cắt, đường lún theo thời gian, bảng tổng hợp toàn bộ hố khoan, phân tích độ nhạy, đối chiếu với Excel.
- Xuất Word (thuyết minh), Excel (bảng kết quả), PNG (mặt cắt), lưu/mở dự án `.json`.

## Chạy trên máy
```
node server.js        # mở http://localhost:3000
npm test              # so kết quả với giá trị Excel gốc của 44 hố khoan
```
Cần Node.js 20 trở lên, không cần cài thư viện.

## Đăng nhập
Toàn bộ trang và API đều cần đăng nhập. Tài khoản đặt bằng biến môi trường, không nằm trong mã nguồn:

| Biến | Ví dụ | Ý nghĩa |
|---|---|---|
| `APP_USERS` | `nghia:MatKhauDai123,dongnghiep:MatKhauKhac456` | Danh sách tài khoản `tên:mật khẩu`, cách nhau dấu phẩy |
| `APP_USER`, `APP_PASSWORD` | `admin`, `MatKhauDai123` | Cách khác khi chỉ có một tài khoản |
| `SESSION_SECRET` | chuỗi ngẫu nhiên ≥ 32 ký tự | Ký phiên đăng nhập; đặt cố định để không bị đăng xuất khi máy chủ khởi động lại |
| `SESSION_HOURS` | `12` | Thời gian giữ đăng nhập (giờ) |

Chạy trên máy: `APP_PASSWORD=thu123 node server.js`, đăng nhập tên `admin`.
Sai mật khẩu 8 lần trong 15 phút từ một địa chỉ sẽ bị khóa tạm.

## Đưa lên Render
1. Render → **New → Web Service** → chọn repo này.
2. Runtime **Node**, Build command `npm install`, Start command `npm start`, Instance **Free** (hoặc Starter).
3. Mục **Environment** thêm `APP_USERS` và `SESSION_SECRET` (xem phần Đăng nhập).
4. Bấm **Deploy**. Gói Free ngủ sau 15 phút không dùng, lần mở sau mất khoảng 1 phút.

## Khác biệt có chủ ý so với Excel
- Excel dùng số 40 kPa cố định trong công thức lún tức thời, kể cả khi tải 2T (Pop = 20 kPa).
- Một số tệp có lỗi cột cao độ ở bảng lún bước 1 (một phân tố bị tính dày 2 m) hoặc phân tố đầu dày 1,8 m. Web chia phân tố tự động 1 m.
- Excel cho Uv ≈ 19 % khi thời gian chờ bằng 0 (công thức chuỗi); web cho 0.
- Lớp "4a", "7a" bị lỗi VLOOKUP trong Excel nên không tính lún tức thời; web tính đủ.
- Dữ liệu mẫu giữ nguyên chiều dày lớp như Excel (một số tệp đặt cứng chiều dày lớp 10 = 0).
