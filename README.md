# Examly — Hệ thống Thi Trực tuyến Thời gian thực (Full-stack)

Hệ thống thi trắc nghiệm trực tuyến toàn diện bao gồm **Frontend React + TypeScript + Vite**, **Backend Node.js + Express + TypeScript**, **Cơ sở dữ liệu PostgreSQL + Prisma ORM** và kênh giao tiếp thời gian thực **Socket.IO**.

---

## 1. Kiến trúc & Công nghệ sử dụng

- **Frontend:** React 18, TypeScript (Strict Mode), Vite, Lucide Icons, Socket.IO Client.
- **Backend:** Node.js LTS, Express, TypeScript (Strict Mode), Prisma ORM, Socket.IO.
- **Database:** PostgreSQL (hỗ trợ Docker Container hoặc Cloud PostgreSQL).
- **Bảo mật:** JWT Authentication, RBAC (Teacher / Student / Admin), `bcryptjs`, Rate Limiting (`express-rate-limit`), Helmet, CORS Allowlist, Zod Validation.
- **Kiểm thử:** Vitest + Supertest (Bao phủ 15+ kịch bản nghiệp vụ bắt buộc).

---

## 2. Hướng dẫn Khởi chạy Nhanh

### Cách 1: Khởi chạy bằng Docker Compose (Khuyên dùng cho toàn bộ hệ thống)

Yêu cầu đã cài đặt Docker Desktop:

```bash
# Khởi động PostgreSQL, Backend API và Frontend Nginx
docker compose up -d

# Tạo bảng trong PostgreSQL
docker compose exec backend npx prisma db push
```

- **Frontend:** [http://localhost:5173](http://localhost:5173)
- **Backend API:** [http://localhost:4000/api/v1/health](http://localhost:4000/api/v1/health)

---

### Cách 2: Khởi chạy thủ công trên máy cục bộ (Local Development)

Yêu cầu: **Node.js LTS (>= 18)** và **PostgreSQL** (cục bộ hoặc Cloud DB như Supabase, Neon, Render).

#### Bước 1: Khởi động Database PostgreSQL
Nếu dùng Docker chạy riêng Postgres:
```bash
cd server
docker compose up -d
```
Hoặc cung cấp chuỗi kết nối vào file `server/.env`:
```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/examly?schema=public"
JWT_SECRET="8f4b62d854ce4e76949b2ecbe36d75b39e248b1d9c3a649666f2cb09dc28b03e"
PORT=4000
FRONTEND_ORIGIN="http://localhost:5173"
```

#### Bước 2: Khởi tạo Database
Trong thư mục `server`:
```bash
cd server
npm install
npx prisma generate
npx prisma db push
```

#### Bước 3: Khởi chạy Backend API & Socket Server
Trong thư mục `server`:
```bash
npm run dev
```
> Server sẽ lắng nghe tại `http://localhost:4000`

#### Bước 4: Khởi chạy Frontend
Mở một terminal mới ở thư mục gốc của dự án:
```bash
npm install
npm run dev
```
> Mở trình duyệt tại `http://localhost:5173`

---

## 3. Tài khoản

Mọi người dùng phải **đăng nhập** trước; vai trò (Giáo viên / Học sinh) được xác định từ tài khoản. Hệ thống không có sẵn tài khoản hay phòng thi nào — tạo tài khoản ở tab **Đăng ký** trên màn hình đăng nhập (chọn vai trò Giáo viên hoặc Học sinh).

### Đăng nhập bằng Google (Firebase)

Nút **Tiếp tục với Google** chỉ hiện khi đã cấu hình Firebase. Firebase chỉ dùng để xác minh tài khoản Google; backend kiểm tra ID token rồi cấp JWT như đăng nhập thường.

- Email Google trùng tài khoản đã có thì đăng nhập vào tài khoản đó (giữ nguyên vai trò).
- Email chưa có: ở tab **Đăng ký**, chọn vai trò rồi bấm **Tiếp tục với Google** để tạo tài khoản (họ tên lấy từ Google, không có mật khẩu). Bấm ở tab Đăng nhập thì trang sẽ chuyển sang tab Đăng ký để chọn vai trò.

Cấu hình:
1. Tạo project tại [console.firebase.google.com](https://console.firebase.google.com) → **Authentication → Sign-in method** → bật **Google**.
2. **Authentication → Settings → Authorized domains:** thêm tên miền của trang (ví dụ `examly-edu.vercel.app`; `localhost` có sẵn). Mở trang bằng IP trong mạng LAN thì thêm cả IP đó.
3. **Project settings → Your apps** → thêm Web app, chép cấu hình vào `.env` ở thư mục gốc (trên Vercel là Environment Variables, rồi build lại): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID`.
4. Đặt `FIREBASE_PROJECT_ID` (trùng project ID ở trên) trong `server/.env` hoặc trên Render. Không cần service account.

### Câu hỏi trắc nghiệm và tự luận

Khi **Thêm câu hỏi**, giáo viên chọn loại **Trắc nghiệm** (2–6 phương án, đúng 1 đáp án) hoặc **Tự luận** (học sinh tự viết câu trả lời), và đặt **số điểm** cho từng câu (mặc định 1). Điểm bài thi quy về thang 10 theo tỷ lệ điểm đạt được trên tổng điểm của đề.

- Học sinh gõ câu trả lời tự luận vào ô văn bản; bài làm tự lưu lên máy chủ khi ngừng gõ và được lưu nốt trước khi nộp.
- Khi nộp bài, phần trắc nghiệm được chấm ngay. Nếu còn câu tự luận chưa chấm, bài ở trạng thái **Chờ chấm** (chưa có điểm chính thức, không tính vào điểm trung bình). Câu tự luận bỏ trống tính 0 điểm, không cần chấm.
- Giáo viên bấm **Chấm bài** ở bảng thí sinh để đọc bài làm (kèm phương án học sinh chọn ở phần trắc nghiệm) và nhập điểm từng câu tự luận (từ 0 đến số điểm của câu, có thể chấm lại). Chấm xong câu cuối cùng, điểm chính thức hiện ngay trên màn hình giáo viên và học sinh.

### Đề Tiếng Anh 4 kỹ năng (Nghe – Nói – Đọc – Viết)

Bấm **Thêm phần** trong khung "Đề thi" để chia đề thành các phần theo kỹ năng: **Nghe**, **Đọc**, **Viết**, **Nói** và **Kiến thức ngôn ngữ** (ngữ âm, ngữ pháp, từ vựng). Mỗi phần có tên, hướng dẫn làm bài, học liệu dùng chung và các câu hỏi riêng; phần và câu hỏi sắp xếp lại được bằng nút mũi tên. Đề không chia phần vẫn hoạt động như trước. Nút **Xem trước** hiện đề đúng như học sinh thấy (không có đáp án).

- **Nghe:** tải một tệp âm thanh (`.mp3`, `.m4a`, `.wav`, `.ogg`, tối đa 15 MB), đặt số lượt nghe (mặc định 2) và có cho tua hay không. Máy chủ đếm lượt nghe nên tải lại trang không lấy lại được lượt. Tạm dừng rồi nghe tiếp không tốn lượt.
- **Đọc:** dán bài đọc; trên máy tính bài đọc nằm bên trái, câu hỏi bên phải. Có mẫu soạn nhanh câu **True / False / Not Given**.
- **Viết:** bài viết có ô đếm từ và yêu cầu số từ tối thiểu/tối đa; có thể kèm ảnh (biểu đồ, tranh gợi ý). Dán đoạn văn dài (không phải do học sinh tự sao chép trong bài) được ghi thành một lượt cảnh báo.
- **Nói:** học sinh ghi âm ngay trên trình duyệt (Chrome, Edge, Firefox, Safari iOS 16+): có thời gian chuẩn bị, thời lượng ghi tối đa và số lần được ghi lại; bản ghi được lưu lên máy chủ ngay khi dừng. Khi giờ thi còn 10 giây, bản ghi đang dở tự dừng và được lưu trước khi nộp bài. Ở phòng chờ có mục **Kiểm tra thiết bị** để thử loa và micro trước khi vào thi.
- **Kiểu câu điền từ:** học sinh gõ câu trả lời ngắn, máy chấm theo danh sách đáp án chấp nhận (không phân biệt hoa thường, bỏ khoảng trắng thừa và dấu câu ở cuối). Giáo viên ghi đè được điểm khi học sinh viết đúng nhưng khác đáp án mẫu.
- **Chấm theo tiêu chí:** câu Viết và Nói có thể chấm theo tiêu chí (mặc định 4 tiêu chí, tổng điểm tiêu chí bằng điểm của câu) kèm nhận xét. Giáo viên nghe bản ghi âm ngay trong màn chấm bài.
- **Điểm từng kỹ năng:** ngoài điểm tổng thang 10, học sinh thấy điểm từng kỹ năng (thang 10) sau khi giáo viên công bố, ở màn kết quả và trong **Bảng điểm**.
- Kỳ thi chỉ bắt đầu được khi mọi phần đã có câu hỏi, phần Nghe đã có tệp âm thanh và phần Đọc đã có bài đọc (hoặc ảnh).

Âm thanh, ảnh và bản ghi âm được lưu ngay trong PostgreSQL (giống tệp đính kèm bài tập). Giới hạn dung lượng chỉnh bằng biến môi trường `MAX_AUDIO_BYTES`, `MAX_IMAGE_BYTES`, `MAX_RECORDING_BYTES` của backend.

### Nhập đề thi từ file

Giáo viên bấm **Nhập từ file** (khung "Đề thi") hoặc **Tạo & nhập đề từ file** khi tạo phòng. File được đọc trên trình duyệt để xem trước và báo lỗi theo từng dòng/câu, chỉ lưu khi bấm nhập. Có thể chọn *thêm vào cuối đề* hoặc *thay thế toàn bộ đề*. Tối đa 300 câu mỗi lần; câu trắc nghiệm có 2–6 phương án và đúng 1 đáp án đúng, câu không có phương án nào là câu tự luận, câu không có phương án nhưng có đáp án là câu điền từ. Câu nhập từ file nằm trong nhóm "Câu hỏi chung"; bấm biểu tượng bút ở từng câu để chuyển câu vào một phần.

- **Excel (.xlsx) / CSV:** dòng tiêu đề gồm `Chủ đề` (không bắt buộc), `Câu hỏi`, `A`, `B`, `C`, `D` (thêm `E`, `F` nếu cần), `Đáp án đúng` (chữ cái A–F), `Điểm` (không bắt buộc, mặc định 1). Dòng để trống phương án và đáp án là câu tự luận; dòng để trống phương án nhưng ghi đáp án là câu điền từ (nhiều đáp án chấp nhận ngăn cách bằng `|`). CSV lưu từ Excel tiếng Việt (bảng mã Windows-1258, dấu `;`) cũng đọc được.
- **Word (.docx) / TXT:** mỗi câu bắt đầu bằng `Câu 1:`, phương án `A.` `B.`... (có thể nhiều phương án trên một dòng). Đáp án đúng ghi bằng dòng `Đáp án: B`, dấu `*` trước phương án, gạch chân/in đậm phương án (Word), hoặc bảng đáp án cuối file `Đáp án: 1A 2C 3B`. Câu không có phương án là câu tự luận; câu không có phương án nhưng có dòng `Đáp án: goes` (hoặc `Đáp án: library | the library`) là câu điền từ. Ghi số điểm ngay sau số câu, ví dụ `Câu 4 (2 điểm):`. Hỗ trợ cả danh sách đánh số tự động của Word.
- File mẫu Excel và TXT tải được ngay trong hộp thoại nhập đề. Chưa hỗ trợ định dạng cũ `.xls`/`.doc` và hình ảnh trong câu hỏi.

### Học sinh cùng mạng / khác mạng

Frontend chuyển tiếp API và Socket.IO qua chính cổng của trang web, nên học sinh chỉ cần mở được địa chỉ trang (ví dụ `http://<IP máy giáo viên>:5173`).

Trong khung "Phòng thi đang quản lý", công tắc **Cho phép học sinh khác mạng** quyết định ai được vào phòng (đổi được cả khi đang thi, mặc định bật):
- **Bật:** học sinh cùng mạng hoặc khác mạng đều tham gia được.
- **Tắt:** chỉ học sinh dùng chung mạng với giáo viên. Lúc tắt, hệ thống ghi nhận IP hiện tại của giáo viên (hiển thị ngay dưới công tắc). Học sinh được vào khi cùng mạng nội bộ với máy chạy backend, hoặc ra Internet qua cùng IP công khai với giáo viên (chung Wi-Fi của trường). Học sinh mạng khác bị từ chối khi tham gia, lấy đề, lưu đáp án và nộp bài. Giáo viên đổi mạng thì bật rồi tắt lại công tắc để cập nhật.

Học sinh ở mạng khác (ví dụ ở nhà) chỉ vào được khi trang web có địa chỉ công khai: triển khai lên Render (mục 6) hoặc mở đường hầm như `cloudflared tunnel --url http://localhost:5173`.

### Quản trị viên

Quản trị viên không tự đăng ký được. Tạo quản trị viên đầu tiên bằng lệnh (chạy trong `server/`, dùng `DATABASE_URL` của môi trường muốn tạo):

```bash
npm run admin:create -- phonebinvu@gmail.com "Binvu Phone"            # đăng nhập bằng Google
npm run admin:create -- admin@truong.vn "Quản trị" "MatKhau-Toi-Thieu-8"  # đăng nhập bằng mật khẩu
```

Email đã có tài khoản thì được nâng lên quản trị viên. Sau đó quản trị viên vào mục **Người dùng** để thêm/sửa/xóa giáo viên, học sinh và quản trị viên khác, đổi vai trò, đặt lại mật khẩu. Không tự xóa hay tự đổi vai trò của chính mình được; giáo viên còn phòng thi hoặc lớp học thì không xóa được. Quyền quản trị được kiểm tra lại với cơ sở dữ liệu ở mỗi yêu cầu, nên hạ quyền có hiệu lực ngay.

### Lớp học và bài tập về nhà

- **Giáo viên** (mục **Lớp học & bài tập**): tạo lớp (hệ thống cấp mã lớp dạng `LOP-AB12CD`), thêm học sinh bằng email tài khoản hoặc gửi mã lớp để học sinh tự vào. Giao bài tập cho cả lớp: đề bài gõ trực tiếp và/hoặc **đính kèm tệp đề PDF, Word** (tối đa 5 tệp), hạn nộp, thang điểm. Chấm từng bài kèm nhận xét (nút **Lưu & chấm bài tiếp** chuyển sang bài chờ chấm kế tiếp), rồi bấm **Công bố điểm**.
- **Học sinh**: nhập mã lớp để vào lớp, xem đề (bấm vào tệp để xem trước ngay trên trang), làm bài bằng cách gõ trực tiếp và/hoặc **nộp tệp PDF, Word** (tối đa 3 tệp). Sửa được bài cho tới khi giáo viên chấm; nộp sau hạn vẫn được nhận nhưng ghi là *nộp muộn*.

Tệp đính kèm nhận `.pdf`, `.doc`, `.docx`, tối đa 10 MB mỗi tệp. Máy chủ kiểm tra cả đuôi tệp lẫn nội dung (tệp đổi đuôi bị từ chối) và lưu tệp trong PostgreSQL (bảng `attachments`), vì Render gói miễn phí không có ổ đĩa lâu dài. Lưu ý dung lượng gói Neon miễn phí (0,5 GB): một lớp 40 học sinh, mỗi em nộp tệp 2 MB, tốn khoảng 80 MB cho một bài tập. Xem trước: PDF mở bằng trình xem PDF của trình duyệt, `.docx` được chuyển sang HTML ngay trên trình duyệt (bố cục, công thức có thể khác bản gốc), `.doc` chỉ tải về được.

### Công bố điểm

Học sinh chỉ thấy điểm khi giáo viên công bố:
- **Bài kiểm tra:** sau khi kỳ thi kết thúc, giáo viên bấm **Công bố điểm** ở khung phòng thi. Trước đó màn hình kết quả của học sinh ghi *Chờ công bố*; khi công bố, điểm hiện ngay không cần tải lại. Giáo viên luôn thấy điểm.
- **Bài tập:** bấm **Công bố điểm** ở trang chấm bài tập. Có thể **Ẩn điểm** lại bất cứ lúc nào.

Học sinh xem toàn bộ điểm đã công bố ở mục **Bảng điểm**.

### Chống sao chép và F12 (tài khoản học sinh)

Khi đăng nhập bằng tài khoản học sinh, trên mọi trang:
- Không mở được menu chuột phải, kể cả trong ô nhập liệu, vì menu đó có mục *Kiểm tra (Inspect)*.
- Không bôi đen, sao chép, cắt hay kéo thả nội dung trang (đề thi, bài tập, bảng điểm).
- Các phím F12, Ctrl+Shift+I/J/C/K, Cmd+Option+I/J/C, Ctrl+U, Ctrl+S, Ctrl+P bị chặn, và trang không in được.
- Nếu học sinh vẫn mở được công cụ nhà phát triển (DevTools), ví dụ qua menu trình duyệt, trang liên tục dừng lại và bị che bởi thông báo cho tới khi đóng công cụ. Trong giờ thi, mỗi lần mở được tính là **một lượt cảnh báo** và giáo viên nhận được ngay, giống như khi học sinh rời trang.

Học sinh vẫn gõ, bôi đen, sao chép và dán được trong ô trả lời của chính mình. Giáo viên và quản trị viên không bị giới hạn.

### Chống chụp màn hình (trong giờ thi)

Không trang web nào chặn hẳn được việc chụp màn hình ở mức hệ điều hành (phím PrintScreen, Snipping Tool, phần mềm quay màn hình, chụp bằng điện thoại). Vì vậy trang làm bài dùng nhiều lớp để việc chụp khó hơn và dễ bị phát hiện:
- **Che đề** khi cửa sổ thi không được chọn (chuyển sang ứng dụng khác, mở công cụ chụp, bấm sang màn hình khác) và ngay khi học sinh giữ phím Win/Cmd, bước đầu của Win+Shift+S và Cmd+Shift+3/4/5. Học sinh bấm vào màn hình che để làm bài tiếp.
- Sau phím **PrintScreen**, đề bị che 2 giây và clipboard bị ghi đè để ảnh vừa chụp không dán ra được.
- Bấm PrintScreen hoặc Win+Shift (Win+Shift+S) được tính là **một lượt cảnh báo** (`SCREENSHOT_ATTEMPT`) và giáo viên nhận được ngay.
- **Nhãn chìm** gồm tên, email và mã phòng của học sinh phủ mờ lên đề, nên ảnh bị lộ ra ngoài (kể cả ảnh chụp bằng điện thoại) vẫn truy được người chụp.

Trên Windows 11, phím PrintScreen mặc định mở Snipping Tool và chụp trước khi trang kịp che. Lần chụp đó vẫn bị báo cho giáo viên và ảnh vẫn mang nhãn chìm.

Đây là lớp ngăn chặn phía trình duyệt: người rành kỹ thuật vẫn có thể vượt qua. Điều quan trọng hơn là đáp án đúng không bao giờ được gửi xuống máy học sinh, và điểm được chấm trên máy chủ.

---

## 4. Kiểm thử Tự động (Automated Test Suite)

Dự án bao gồm 120 kiểm thử, bao phủ các kịch bản:
- Đăng nhập hợp lệ và không hợp lệ.
- Student không thể tạo kỳ thi (RBAC).
- Teacher không thể xem/sửa kỳ thi của người khác.
- Mã phòng không tồn tại.
- Học sinh gửi yêu cầu tham gia phòng (PENDING).
- Chống tạo trùng lặp thí sinh.
- Giáo viên duyệt và từ chối thí sinh.
- Học sinh chưa duyệt không được lấy đề thi.
- Đề thi của học sinh **tuyệt đối không chứa đáp án đúng**.
- Autosave từng câu trả lời và khôi phục khi tải lại trang (F5).
- Chống nộp bài nhiều lần (Idempotency).
- Từ chối lưu bài khi kỳ thi đã hết giờ (TIMEOUT).
- Chấm điểm nguyên tử server-side bằng Transaction ($transaction).
- Giám sát chuyển tab, mở công cụ nhà phát triển và thao tác chụp màn hình (Proctoring event `TAB_HIDDEN`, `DEVTOOLS_OPEN`, `SCREENSHOT_ATTEMPT`).
- Phải đăng nhập tài khoản học sinh mới tham gia được phòng thi; đăng ký không cho phép tự tạo tài khoản Admin.
- Thí sinh chưa được duyệt hoặc kỳ thi chưa bắt đầu thì không nộp được bài.
- Kết thúc kỳ thi (thủ công hoặc tự động khi hết giờ) sẽ tự nộp bài cho thí sinh đang làm và đánh dấu vắng thí sinh chưa vào thi.
- Nhập đề từ file: thêm vào cuối đề / thay thế đề, bắt buộc đúng 1 đáp án đúng mỗi câu, khóa khi kỳ thi đã bắt đầu, chặn giáo viên khác.
- Câu hỏi tự luận: điểm theo trọng số từng câu, bài có câu tự luận chưa chấm ở trạng thái chờ chấm, giáo viên chấm (không vượt số điểm của câu, chỉ chấm câu tự luận của bài đã nộp, chặn giáo viên khác và học sinh).
- Đề 4 kỹ năng: tạo / sắp xếp phần, kiểu câu theo kỹ năng của phần, tổng điểm tiêu chí bằng điểm câu, kiểm tra đề đủ học liệu khi bắt đầu; tải audio (kiểm tra chữ ký tệp, tệp đổi đuôi, quá dung lượng); lượt nghe do máy chủ đếm (hết lượt, không giới hạn, sau khi nộp / hết giờ); ghi âm (WebM của Chrome, MP4 của Safari, hết lần ghi, quá dài, sau khi nộp / hết giờ); chỉ chủ bài nghe lại được bản ghi; chấm điền từ sau chuẩn hoá, chấm theo tiêu chí, ghi đè điểm điền từ, điểm từng kỹ năng; đề gửi học sinh không có đáp án chấp nhận hay tiêu chí chấm.
- Chế độ mạng: phòng "chỉ cùng mạng" chặn học sinh khác mạng với giáo viên (so IP công khai, IPv6 theo dải /64) khi tham gia và khi làm bài; giáo viên đổi được chế độ khi đang thi, không đổi được khi kỳ thi đã kết thúc hoặc phòng của giáo viên khác.

Chạy kiểm thử (vitest 5 yêu cầu **Node.js ≥ 22.12**):
```bash
cd server
npm test
```

---

## 5. Hướng dẫn Thử nghiệm Đồng bộ Realtime (Hai Trình duyệt)

1. **Trình duyệt A (Giáo viên):**
   - Vào `http://localhost:5173`, đăng ký/đăng nhập tài khoản giáo viên.
   - Nhấn **Tạo phòng thi mới** rồi **Thêm câu hỏi** (chọn đáp án đúng cho từng câu) hoặc **Nhập từ file**.
2. **Trình duyệt B (Học sinh - tab Ẩn danh hoặc máy khác trong mạng LAN):**
   - Vào `http://localhost:5173`, đăng ký/đăng nhập tài khoản học sinh.
   - Nhập Lớp và Mã phòng thi, bấm **Gửi yêu cầu tham gia**. Họ tên lấy theo tài khoản.
3. **Phê duyệt thời gian thực (Socket.IO):**
   - Màn hình Giáo viên **tức thời hiện yêu cầu** trong bảng thí sinh và mục Hoạt động gần đây.
   - Giáo viên nhấn **Duyệt** → màn hình Học sinh chuyển sang **Bạn đã được duyệt!**.
4. **Bắt đầu kỳ thi:**
   - Giáo viên nhấn **Bắt đầu kỳ thi** (cần ít nhất 1 câu hỏi). Đề thi bị khóa, đồng hồ đếm ngược chạy theo máy chủ.
   - Màn hình Học sinh hiện **Kỳ thi đã bắt đầu!** và nút **Vào làm bài thi**.
5. **Làm bài & Giám sát:**
   - Mỗi lần chọn đáp án được **Autosave** lên máy chủ; tải lại trang (F5) vẫn quay về đúng bài với đáp án đã chọn.
   - Chuyển tab, ẩn trình duyệt, mở công cụ nhà phát triển (F12) hoặc bấm phím chụp màn hình: số lượt cảnh báo cập nhật ngay trên màn hình Giáo viên.
   - Bấm **Nộp bài**: máy chủ chấm điểm và trả về kết quả chính thức; Giáo viên thấy điểm ngay trong bảng. Đề có câu tự luận thì bài hiện **Chờ chấm** cho tới khi giáo viên bấm **Chấm bài** và chấm xong.
6. **Kết thúc:**
   - Giáo viên nhấn **Kết thúc kỳ thi**, hoặc máy chủ **tự động kết thúc khi hết giờ** (kể cả sau khi khởi động lại server).
   - Bài đang làm dở được tự động nộp và chấm điểm; thí sinh đã duyệt nhưng chưa vào thi bị đánh dấu **Vắng thi**.

---

## 6. Triển khai lên Render (học sinh vào từ bất kỳ đâu)

File `render.yaml` tạo **một Web Service** chạy API + Socket.IO (ví dụ `https://cbrn-e.onrender.com`). Giao diện triển khai riêng trên Vercel với `VITE_API_BASE_URL=https://cbrn-e.onrender.com/api/v1` và `VITE_SOCKET_URL=https://cbrn-e.onrender.com`; biến `FRONTEND_ORIGIN` trên Render phải là địa chỉ Vercel. Database dùng **Neon** (Postgres miễn phí, không hết hạn).

1. **Tạo database trên Neon:** đăng ký tại [neon.tech](https://neon.tech), tạo project (chọn region *AWS Asia Pacific (Singapore)*), vào **Connect**, tắt **Connection pooling** rồi sao chép chuỗi kết nối dạng `postgresql://...neon.tech/neondb?sslmode=require`.
2. **Đẩy code lên GitHub** (repo đã có `render.yaml` ở thư mục gốc).
3. **Tạo dịch vụ trên Render:** đăng nhập [render.com](https://render.com) bằng GitHub → **New → Blueprint** → chọn repo này. Khi được hỏi `DATABASE_URL`, dán chuỗi kết nối Neon ở bước 1. `JWT_SECRET` được Render tự sinh.
4. Đợi build xong (vài phút), kiểm tra `https://<tên-dịch-vụ>.onrender.com/api/v1/health` trả về `ok: true`. Bảng dữ liệu được tạo tự động lúc build; mở trang Vercel và đăng ký tài khoản giáo viên đầu tiên ở tab **Đăng ký**.
5. **Kiểm tra IP:** tạo phòng thi, tắt công tắc **Cho phép học sinh khác mạng**. Dòng chú thích phải hiện IP công khai của mạng bạn (giống IP trên trang như whatismyip.com). Nếu hiện IP dạng `10.x.x.x`, đổi biến `TRUST_PROXY` trên Render (thử `2`) rồi deploy lại.
6. **Bật đăng nhập Google (không bắt buộc):** tạo project Firebase theo mục *Đăng nhập bằng Google (Firebase)* ở phần 3, nhớ thêm tên miền Vercel vào **Authorized domains**. Sau đó:
   - **Vercel** → project → **Settings → Environment Variables**: thêm `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_APP_ID` (môi trường *Production*) rồi deploy lại (`npx vercel deploy --prod`). Biến `VITE_*` được gắn vào lúc build nên phải deploy lại mới có hiệu lực.
   - **Render** → dịch vụ → **Environment**: thêm `FIREBASE_PROJECT_ID` (trùng `VITE_FIREBASE_PROJECT_ID`) → **Save Changes**; Render tự khởi động lại dịch vụ.
   - Kiểm tra: màn hình đăng nhập hiện nút **Tiếp tục với Google**. Nếu backend trả lỗi `GOOGLE_AUTH_DISABLED` thì Render chưa có `FIREBASE_PROJECT_ID`; lỗi `auth/unauthorized-domain` trên trình duyệt thì tên miền chưa có trong Authorized domains.

Lưu ý dung lượng database khi dùng đề 4 kỹ năng: bản ghi âm và tệp nghe được lưu trong Postgres. Một kỳ thi 40 học sinh × 4 câu Nói × 1 phút tốn khoảng 40 MB (học sinh dùng iPhone có thể gấp 2–4 lần), trong khi Neon gói miễn phí có 0,5 GB. Hãy theo dõi dung lượng trên trang Neon; khi dùng phần Nói thường xuyên nên chuyển media sang kho lưu trữ ngoài (Cloudflare R2 / S3, chỗ cắm sẵn ở `server/src/lib/storage.ts`).

Lưu ý gói miễn phí của Render:
- Dịch vụ "ngủ" sau 15 phút không có truy cập; lần mở đầu tiên sau đó mất khoảng 1 phút. Để giữ dịch vụ luôn thức, tạo lịch gọi `https://<tên-dịch-vụ>.onrender.com/api/v1/health` mỗi 10 phút bằng [cron-job.org](https://cron-job.org) hoặc UptimeRobot (một dịch vụ chạy 24/7 dùng khoảng 744 trong 750 giờ miễn phí mỗi tháng). Hoặc nâng lên gói trả phí (từ 7 USD/tháng) để luôn chạy.
- Mỗi lần push lên nhánh chính, Render tự build và deploy lại.
