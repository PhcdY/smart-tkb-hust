# TKB HUST – Xếp thời khóa biểu thông minh

Web giúp sinh viên Đại học Bách khoa Hà Nội tìm thời khóa biểu phù hợp: https://phcdy.github.io/smart-tkb-hust/

## Tính năng

- Chọn môn, chọn buổi muốn nghỉ; web tự tìm các lịch không trùng giờ và chấm điểm từng lịch.
- Ghim, ẩn hoặc đổi từng lớp; tìm lớp thay thế khi lớp đã đầy mà không đụng tới các lớp đã đăng ký được.
- Xem lịch theo từng tuần, đánh dấu các buổi chỉ học vài tuần (thí nghiệm, tuần chẵn/lẻ).
- So sánh các phương án, xuất ảnh PNG, file lịch .ics hoặc danh sách mã lớp.
- Tải lên file Excel thời khóa biểu của kỳ khác.

Dữ liệu có sẵn là học kỳ 20242. Mọi thứ chạy trong trình duyệt, web không gửi lựa chọn của bạn đi đâu.

## Trợ lý hiểu những câu nào

Trợ lý chạy hoàn toàn cục bộ trên trình duyệt (không dùng AI, không bịa mã lớp):

- **Giờ bận & ngoại lệ:** `nghỉ thứ 6`, `nghi chieu t3`, `k hoc kip 1`, `nghỉ sáng trừ thứ 3 nhưng không học kíp 1`, `T4 bận 14h-16h`, `nghỉ sáng trừ khi học cùng lớp 159908`, `bỏ nghỉ thứ 6`.
- **Số ngày & giờ về:** `đi học 3 ngày và về trước 5h30`, `tối đa 4 ngày`, `ít nhất 3 ngày`, `không muốn ngày lẻ`.
- **Sửa lịch & đổi lớp:** `có 1 buổi bị lẻ xử lý sao`, `né kíp 1`, `đổi môn giải tích sang sáng`, `tại sao không ra lịch`.
- **Ghim / ẩn & nối tiếp:** `ghim 159908`, `ẩn lớp 159908`, `cách 2 ok nhưng giữ nguyên giải tích, môn kia đổi sang sáng`, `bỏ cái vừa rồi`, `nới thêm 1 ngày`.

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
