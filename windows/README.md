# Hướng dẫn Windows x64: Canon và digiCamControl

Đây là bản **thử nghiệm** `v0.5.0-frozen-test`. Windows Server x64 đã chạy kiểm thử webcam giả và dịch vụ digiCamControl giả; **chưa kiểm tra Canon 5D Mark III, digiCamControl hoặc Windows 10/11 với máy ảnh thật**. Hãy thử trước ngày sự kiện, kiểm tra ảnh gốc và chuẩn bị webcam dự phòng.

![Màn hình xem lại bốn ảnh và dải ảnh trong phiên chụp giả lập](mock-review.jpg)

*Ảnh minh họa từ kiểm thử Electron với ảnh mẫu và dịch vụ digiCamControl giả; không phải ảnh chụp Canon thật.*

## Cần chuẩn bị

- Máy tính Windows 10/11 x64, một máy ảnh hỗ trợ kết nối USB và cáp dữ liệu USB.
- Hai ứng dụng cài trên **cùng máy**: digiCamControl điều khiển máy ảnh; Open Photo Booth dùng dịch vụ đó để hiện live view và chụp ảnh.
- Một thư mục cục bộ để lưu ảnh và đủ dung lượng trống. Dùng webcam dự phòng nếu cần.

Mỗi lần sử dụng: **bật máy ảnh → mở digiCamControl → kiểm tra Web Server → mở Open Photo Booth → chọn camera và thử chụp**. Giữ digiCamControl chạy trong suốt buổi chụp.

## 1. Tải và cài ứng dụng

1. Trên Windows 10/11 x64, tải [Open-Photo-Booth-0.5.0-win-x64.exe](https://github.com/duongdong297/photobooth/releases/download/v0.5.0-frozen-test/Open-Photo-Booth-0.5.0-win-x64.exe). Xem [trang pre-release](https://github.com/duongdong297/photobooth/releases/tag/v0.5.0-frozen-test) và [SHA256SUMS.txt](https://github.com/duongdong297/photobooth/releases/download/v0.5.0-frozen-test/SHA256SUMS.txt).
2. Tùy chọn kiểm tra tệp trong PowerShell tại thư mục đã tải:

   ```powershell
   Get-FileHash .\Open-Photo-Booth-0.5.0-win-x64.exe -Algorithm SHA256
   ```

   Giá trị phải là `21f34cd2a7ed6433ec4c83a264e57bf78457cc7ed82cb782ee8846204be39531`. Mở installer, chọn thư mục cài nếu muốn và làm theo hướng dẫn trên màn hình. Sau khi cài, mở Open Photo Booth từ menu Start hoặc lối tắt do trình cài đặt tạo.
3. Tải và cài **digiCamControl Stable Version** từ [trang tải chính thức](https://digicamcontrol.com/download). Đây là chương trình điều khiển camera; không chọn nhầm gói **digiCamControl Virtual Webcam**. Cài các thành phần mà trình cài đặt chính thức yêu cầu.

## 2. Kiểm tra Canon bằng digiCamControl trước

1. Sạc hoặc cấp nguồn ổn định cho máy, lắp thẻ nếu cần, đặt chế độ ảnh **JPEG**, bật máy và nối USB vào PC. Nếu kết nối không ổn định, thử cáp và cổng USB khác; tránh các ứng dụng khác đang điều khiển máy ảnh.
2. Mở digiCamControl, chờ camera xuất hiện trong danh sách; dùng nút làm mới danh sách nếu cần. Thử **Live view** và chụp một ảnh thử ngay trong digiCamControl, xác nhận ảnh JPEG thực sự đã tới máy tính. Xem [hướng dẫn cửa sổ chính](https://digicamcontrol.com/learn/userguide/interface/mainwin) của digiCamControl. Nếu bước này không thành công, xử lý kết nối trước khi mở photobooth.
3. Đóng live view của digiCamControl sau khi thử; giữ chương trình chạy để phục vụ photobooth. Không chạy hai ứng dụng điều khiển camera độc lập cùng lúc.

## 3. Bật Web Server cục bộ

1. Trong digiCamControl mở **Settings → Webserver**, bật **Use web server** và cho phép **Allow interaction via web server** để ứng dụng có thể gửi lệnh. Một số tài liệu hoặc phiên bản đặt tùy chọn tại **Settings → Triggers**; tên và vị trí có thể thay đổi theo phiên bản.
2. Tắt **Allow public access** nếu phiên bản có tùy chọn này. Khởi động lại digiCamControl sau khi bật Web Server, sau đó kiểm tra camera vẫn xuất hiện.
3. Ngay trên PC đó, mở trình duyệt đến <http://127.0.0.1:5513/session.json>. Nếu nhận được dữ liệu JSON, dịch vụ đang phản hồi. Tài liệu chính thức: [Settings](https://digicamcontrol.com/learn/userguide/settings) và [Web server](https://digicamcontrol.com/learn/userguide/web).

Photobooth chỉ kết nối tới `127.0.0.1:5513`, nhưng điều đó **không bảo đảm** Web Server của digiCamControl chỉ lắng nghe nội bộ: nó có thể nhận kết nối từ mạng LAN. Không mở cổng ra Internet hoặc cấu hình port forwarding; kiểm tra thiết lập mạng và tường lửa theo môi trường của bạn.

## 4. Cấu hình và chụp thử trong photobooth

1. Mở Open Photo Booth. Hoàn tất hướng dẫn tạo sự kiện ban đầu nếu xuất hiện, rồi mở biểu tượng bánh răng **Settings**.
2. Ở **Camera**, chọn **digiCamControl service**. Dịch vụ có tên trong danh sách chỉ cho biết Web Server phản hồi; điều đó chưa xác nhận máy ảnh đã kết nối. Kiểm tra live view trên màn hình chính.
3. Vào lại **Settings → Camera**, chọn **Test shot** và chờ kết quả. Xác nhận máy ảnh đã nhả màn trập đúng một lần và ảnh thử xuất hiện; kiểm tra lại live view. **Test shot là ảnh thử, không được lưu như một ảnh của phiên.** Nếu báo timeout hoặc kết quả không rõ, **không bấm chụp lại ngay**: kiểm tra digiCamControl, máy ảnh và các ảnh đã lưu trước.
4. Trong Settings chọn **Layout** có bốn ô ảnh; có thể dùng **Import…** để nhập thư mục mẫu có `template.xml`, hoặc **Edit layouts…** để chỉnh. Ở **Save photos to**, chọn thư mục cục bộ đủ dung lượng. Điều chỉnh **Countdown (s)** và **Photo preview / pause (s)** nếu muốn.
5. Đóng Settings, chạm màn hình bắt đầu. Phiên bốn ảnh sẽ đếm ngược và hiển thị từng ảnh sau khi chụp; ở màn hình xem lại có thể chọn một ảnh để chụp lại. Kiểm tra thư mục sự kiện: phiên thành công có **bốn JPEG gốc và một ảnh ghép**. Có thể chọn Done khi hoàn tất; chỉ dùng Print sau khi đã tự kiểm tra máy in.

Ví dụ trong thư mục đầu ra, một sự kiện có thể chứa:

```text
Tên sự kiện/
├── 001/                 # phiên đầu
│   ├── 1.jpg            # ảnh gốc thứ nhất
│   ├── 2.jpg
│   ├── 3.jpg
│   ├── 4.jpg
│   └── 5-ghep.jpg       # ảnh ghép
└── 002/                 # phiên tiếp theo
    ├── 1.jpg
    ├── 2.jpg
    ├── 3.jpg
    ├── 4.jpg
    └── 5-ghep.jpg
```

Tên thư mục sự kiện thực tế có thể gồm ngày. Với layout có số ảnh khác, số lượng ảnh gốc và số trước `-ghep.jpg` thay đổi theo layout. Chụp lại một ảnh tại màn hình xem lại cập nhật đúng vị trí ảnh đó; các phiên trước vẫn được giữ lại. Ảnh của phiên lỗi có thể chưa đủ năm tệp.

## 5. Xử lý sự cố

- **Không thấy dịch vụ:** mở digiCamControl, bật Web Server và interaction, khởi động lại chương trình và kiểm tra `session.json` ở bước 3. Kiểm tra cổng 5513 hoặc phần mềm bảo mật trên máy; không cần mở cổng Internet.
- **Không thấy Test shot:** chọn lại **digiCamControl service** và kiểm tra kết nối camera trước. Nút này chỉ xuất hiện khi ứng dụng có thể sử dụng camera được điều khiển.
- **Có dịch vụ nhưng màn hình đen hoặc không thấy Canon:** dịch vụ phản hồi không chứng minh camera hoạt động. Kiểm tra lại bước 2, nguồn/cáp USB và ứng dụng khác đang giữ camera. Thử từng thay đổi một.
- **Test shot báo lỗi, timeout hoặc ảnh không xuất hiện:** dừng và kiểm tra ảnh trên máy ảnh, thư mục digiCamControl và thư mục đầu ra trước khi quyết định chụp lại. Bản thử giữ thêm bản sao phục hồi trong dữ liệu ứng dụng; không tự xóa khi chưa đối chiếu. Giao thức hiện chưa bảo đảm xác định được ảnh đến muộn thuộc lượt nào, và phục hồi trên Windows còn cần kiểm chứng.
- **Cần phương án dự phòng:** kết nối webcam, chọn webcam tương ứng tại **Settings → Camera**, kiểm tra hình và chạy thử một phiên riêng. Webcam có chất lượng và cách lấy ảnh khác DSLR.
- **Không thấy ảnh ghép hoặc thiếu ảnh gốc:** kiểm tra thư mục đầu ra và dung lượng; giữ nguyên những ảnh đã có. Không xem một thông báo lỗi là bằng chứng máy ảnh chưa chụp.

Ứng dụng lưu ảnh vào thư mục cục bộ được chọn. Đồng bộ Google Drive, nếu dùng, được cấu hình và vận hành bên ngoài ứng dụng.
