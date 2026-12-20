# TKB HUST – Xếp thời khóa biểu thông minh

Web giúp sinh viên Đại học Bách khoa Hà Nội tìm thời khóa biểu phù hợp: https://phcdy.github.io/smart-tkb-hust/

## Tính năng

- Chọn môn, chọn buổi muốn nghỉ; web tự tìm các lịch không trùng giờ và chấm điểm từng lịch.
- Ghim, ẩn hoặc đổi từng lớp; tìm lớp thay thế khi lớp đã đầy mà không đụng tới các lớp đã đăng ký được.
- Xem lịch theo từng tuần, đánh dấu các buổi chỉ học vài tuần (thí nghiệm, tuần chẵn/lẻ).
- So sánh các phương án, xuất ảnh PNG, file lịch .ics hoặc danh sách mã lớp.
- Tải lên file Excel thời khóa biểu của kỳ khác.

Dữ liệu có sẵn là học kỳ 20242. Mọi thứ chạy trong trình duyệt, web không gửi lựa chọn của bạn đi đâu.

## Chạy trên máy

```bash
npm install
npm run dev    # http://localhost:5173
npm test       # gồm bộ kiểm tra độ chính xác của phần xếp lịch
npm run build
```

## Lưu ý

Đây không phải trang chính thức của trường. Kết quả chỉ để tham khảo; hãy kiểm tra lại thông tin lớp trước khi đăng ký.

Tham khảo từ [Komori-chan/soan-tkb-hust](https://github.com/Komori-chan/soan-tkb-hust) và [hungitb/tkb-hust](https://github.com/hungitb/tkb-hust).
