# 5. Prompt: thêm tính năng ra đề Nghe – Nói – Đọc – Viết

Sao chép toàn bộ phần dưới đường kẻ vào coding agent (Claude Code) mở tại thư mục gốc repository. Agent phải dừng sau Phase A để bạn duyệt thiết kế rồi mới code.

---

Bạn là Senior Full-stack Engineer kiêm QA, làm việc trên repository **Examly** hiện có. Nhiệm vụ: bổ sung khả năng **ra đề và tổ chức thi 4 kỹ năng Nghe, Nói, Đọc, Viết** (chủ yếu cho môn Tiếng Anh) vào luồng kỳ thi hiện tại, **không làm hỏng** các kỳ thi trắc nghiệm/tự luận đang có.

## Hiện trạng (đọc source trước khi sửa)

- Stack: frontend React 18 + Vite + TypeScript (`src/`); backend Express + Prisma + PostgreSQL + Socket.IO (`server/`); test bằng vitest + supertest với Prisma được mock (xem `server/tests/essay.test.ts`).
- Triển khai: frontend Vercel, backend Render gói miễn phí (**không có ổ đĩa lâu dài**), database Neon (**dung lượng giới hạn**). Tệp đính kèm hiện được lưu dạng `Bytes` ngay trong bảng `attachments`.
- Mô hình đề hiện tại: `Exam → Question (MULTIPLE_CHOICE | ESSAY) → Option`; `Answer` lưu `selectedOptionId` / `textAnswer` / `awardedPoints`; `Submission` có `pendingEssays`, `score` thang 10 tính ở server.
- File cần đọc kỹ:
  jmn, - `server/prisma/schema.prisma`
  - `server/src/modules/questions/*`, `server/src/modules/submissions/*` (nhất là `grading.ts`)
  - `server/src/modules/attachments/attachments.service.ts` (upload nhị phân thô, kiểm tra đuôi + magic bytes, giới hạn 10 MB, `attachmentSelect` không kéo cột `data`)
  - `server/src/app.ts` (giới hạn body JSON 200 kb)
  - `src/pages/TeacherDashboard.tsx` (soạn câu hỏi), `src/pages/StudentPortal.tsx` (làm bài), `src/components/GradingModal.tsx` (chấm tự luận)
  - `src/lib/lockdown.ts` (chặn sao chép/chuột phải/F12, che đề khi cửa sổ mất focus, chống chụp màn hình)
  - `src/components/attachments.tsx` (tải tệp qua fetch có token → Blob URL)
  - `src/components/ImportQuestionsModal.tsx`, `src/lib/questionImport.ts`, `src/lib/importTemplates.ts`
  - `src/api/types.ts`, `src/api/client.ts`, `src/api/socket.ts`
  - `docs/api-specification.md`, `docs/database-design.md`, `docs/realtime-events.md`
- Quy tắc đang áp dụng, phải giữ: đáp án đúng **không bao giờ** gửi xuống máy học sinh; điểm do backend tính; học sinh chỉ thấy điểm khi giáo viên công bố (`resultsPublished`); chỉ sửa đề khi kỳ thi chưa bắt đầu; giao diện, thông báo lỗi và comment viết bằng tiếng Việt.

## Phạm vi chức năng

### 1. Đề chia theo phần (section)

- Một đề có thể gồm nhiều phần; mỗi phần thuộc một kỹ năng: `LISTENING`, `READING`, `WRITING`, `SPEAKING` (thêm `GENERAL` cho câu hỏi thường nếu cần).
- Mỗi phần có: tiêu đề, hướng dẫn, thứ tự, học liệu dùng chung (Nghe: một tệp audio; Đọc: đoạn văn; có thể kèm ảnh minh hoạ) và danh sách câu hỏi.
- Giáo viên thêm/sửa/xoá/sắp xếp phần và câu hỏi trong phần.
- Kỳ thi cũ không có phần phải chạy y như trước. Tự chọn giữa `sectionId` nullable và migration tạo phần mặc định, giải thích lý do.
- Học sinh di chuyển tự do giữa các phần, dùng một đồng hồ chung của kỳ thi như hiện tại.

### 2. Kiểu câu hỏi (đề xuất, có thể điều chỉnh nếu giải thích được)

- `MULTIPLE_CHOICE` (giữ nguyên). Đúng / Sai / Không có thông tin là mẫu soạn nhanh của trắc nghiệm với 3 phương án cố định, không cần kiểu mới.
- `SHORT_ANSWER` (mới): điền từ / trả lời ngắn, chấm tự động theo danh sách đáp án chấp nhận. So khớp sau khi chuẩn hoá: trim, gộp khoảng trắng, không phân biệt hoa thường, bỏ dấu câu ở cuối.
- `ESSAY` (giữ nguyên): dùng cho Viết, chấm tay.
- `SPEAKING` (mới): học sinh trả lời bằng bản ghi âm, chấm tay.

### 3. Nghe

- Giáo viên upload audio `.mp3`, `.m4a`, `.wav`, `.ogg`. Kiểm tra cả đuôi tệp lẫn magic bytes theo đúng kiểu `readUploadedFile`. Giới hạn mặc định 15 MB, cấu hình qua env.
- Cài đặt: số lượt nghe tối đa (mặc định 2; 0 là không giới hạn) và có cho tua hay không.
- **Server là nguồn sự thật cho lượt nghe**: client chỉ phát khi server xác nhận còn lượt; tải lại trang không được reset lượt nghe.
- Player tự dựng, không dùng `controls` mặc định của trình duyệt, để không có nút tải xuống. Audio chỉ tải được bởi giáo viên chủ đề, hoặc học sinh đã được duyệt khi kỳ thi đang `ACTIVE`.
- Câu hỏi đi kèm: trắc nghiệm, Đúng/Sai/Không có thông tin, điền từ.

### 4. Đọc

- Đoạn văn nhiều đoạn (giữ xuống dòng), có thể kèm ảnh.
- Desktop: bài đọc bên trái, câu hỏi bên phải, mỗi cột cuộn độc lập. Điện thoại: xếp chồng.
- Lockdown vẫn chặn bôi đen/sao chép bài đọc.

### 5. Viết

- Đề bài, có thể kèm ảnh (biểu đồ, tranh gợi ý); số từ tối thiểu/tối đa.
- Ô viết đếm từ theo thời gian thực, autosave theo cơ chế `textAnswer` hiện có.
- Dán đoạn văn dài vào ô viết được ghi thành sự kiện giám sát để giáo viên tham khảo. Không tự chặn hay khoá bài vì sự kiện này.

### 6. Nói

- Giáo viên cài: câu hỏi/chủ đề, thời gian chuẩn bị (giây), thời lượng ghi âm tối đa (giây), số lần được ghi lại.
- Học sinh ghi âm bằng `MediaRecorder`. Chọn `mimeType` qua `MediaRecorder.isTypeSupported`: webm/opus trên Chrome/Android/Firefox, mp4/aac trên Safari iOS. Ghi mono, bitrate thấp (khoảng 32 kbps) để tiết kiệm dung lượng.
- Giao diện: đếm ngược chuẩn bị, đồng hồ ghi, thanh mức âm lượng, nghe lại trước khi chốt.
- Upload ngay khi dừng ghi, có retry và hiện trạng thái. Server kiểm tra quyền, participant đang `IN_PROGRESS`, còn trong giờ thi, định dạng, kích thước và số lần ghi lại. Bản ghi mới thay bản cũ.
- **Kiểm tra micro và loa/tai nghe trước khi vào bài**, trước khi bật lockdown, vì hộp xin quyền micro có thể làm cửa sổ mất focus và kích hoạt lớp che đề.
- Xử lý rõ ràng các lỗi: học sinh từ chối quyền micro, không có micro, mất mạng khi upload.
- Khi hết giờ hoặc nộp bài: dừng ghi và dừng phát; bản ghi đang dở phải được upload xong trước khi nộp, hoặc nêu rõ hành vi đã chọn.

### 7. Chấm điểm và kết quả

- Câu tự chấm (trắc nghiệm, Đúng/Sai/KCTT, điền từ) được chấm ở server ngay khi nộp.
- Câu chấm tay (Viết, Nói, tự luận cũ): khái quát `pendingEssays` thành "số câu chờ chấm". Giữ tương thích field/API cũ, hoặc migrate có chủ đích và cập nhật frontend tương ứng.
- Rubric cho câu Viết/Nói: giáo viên đặt các tiêu chí và điểm tối đa từng tiêu chí. Có mẫu mặc định:
  - Viết: Hoàn thành yêu cầu, Mạch lạc & liên kết, Từ vựng, Ngữ pháp.
  - Nói: Trôi chảy & mạch lạc, Phát âm, Từ vựng, Ngữ pháp.
  - Điểm câu = tổng điểm tiêu chí, không vượt `points` của câu; có ô nhận xét.
- Giáo viên nghe bản ghi và đọc bài viết ngay trong màn chấm (mở rộng `GradingModal`).
- Kết quả: điểm tổng thang 10 như hiện tại, cộng thêm điểm từng kỹ năng (mỗi kỹ năng quy về thang 10). Học sinh chỉ thấy khi giáo viên công bố.
- Không gửi `isCorrect`, đáp án chấp nhận hay rubric chấm chi tiết xuống học sinh trong giờ thi.

### 8. Nhập đề từ file (phase cuối, làm nếu còn thời gian)

- Mở rộng mẫu Excel/Word thêm cột "Phần / Kỹ năng" và kiểu câu mới. Audio và ảnh vẫn upload thủ công trên giao diện.

### Ngoài phạm vi, không làm

Chấm Viết/Nói bằng AI, nhận diện giọng nói, chuyển văn bản thành giọng đọc, đồng hồ riêng cho từng phần, công cụ highlight bài đọc, câu kéo thả/nối cặp. Thiết kế schema sao cho sau này thêm đồng hồ riêng từng phần không phải làm lại.

## Ràng buộc kỹ thuật

1. **Lưu trữ media**: Neon gói miễn phí rất nhỏ. Ước tính trước khi code, ví dụ 40 học sinh × 4 câu nói × 1 phút × 32 kbps ≈ 40 MB cho một kỳ thi, cộng audio đề. Tạo lớp trừu tượng lưu trữ (driver `db` mặc định dùng Postgres như hiện nay, chừa sẵn driver S3/Cloudflare R2 bật bằng env) để sau này chuyển chỗ lưu mà không sửa nghiệp vụ. Tự chọn giữa khái quát hoá bảng `Attachment` và tạo bảng media riêng, giải thích lý do. Không bao giờ kéo cột nhị phân khi chỉ cần liệt kê. Media bị xoá theo kỳ thi (cascade).
2. **Upload**: dùng lại mẫu `express.raw` + kiểm tra magic bytes. Chữ ký cần nhận: ID3 hoặc MPEG frame sync (mp3), `ftyp` (m4a/mp4), `RIFF…WAVE` (wav), `OggS` (ogg), EBML `1A 45 DF A3` (webm), PNG, JPEG. Thêm rate limit cho upload bản ghi. Không nâng giới hạn `express.json` toàn cục.
3. **Migration**: phải chạy an toàn trên database production đã có dữ liệu (thêm cột nullable hoặc có default, không drop, không đổi nghĩa dữ liệu cũ). Ghi rõ lệnh `prisma migrate deploy` cần chạy trên Render.
4. **Tương thích ngược**: client gửi câu hỏi không có `type` vẫn mặc định là trắc nghiệm; kỳ thi, bài nộp và điểm cũ hiển thị đúng như trước.
5. **Phân quyền**: mọi endpoint mới kiểm tra giáo viên sở hữu đề, hoặc participant đã duyệt của đúng kỳ thi đó. Học sinh không tải được bản ghi của người khác và không tải được audio đề khi kỳ thi chưa `ACTIVE`. Validate bằng Zod.
6. **Lockdown**: không làm hỏng chống sao chép và chống chụp màn hình; player và ghi âm phải hoạt động khi lockdown đang bật.
7. **Realtime**: dùng lại các event hiện có cho chấm điểm/công bố; không broadcast nội dung bài làm hay đáp án cho cả room.
8. **Code**: TypeScript strict, không `any`. `StudentPortal.tsx` và `TeacherDashboard.tsx` đã rất dài, nên đặt UI mới vào component riêng (ví dụ `src/components/skills/`: `SectionEditor`, `MediaUploader`, `ListeningPlayer`, `ReadingPassage`, `WritingBox`, `SpeakingRecorder`, `DeviceCheck`, `RubricGrader`). Theo đúng style, đặt tên và cách viết comment hiện có.
9. **Trình duyệt hỗ trợ**: Chrome/Edge/Firefox desktop, Chrome Android, Safari iOS 16 trở lên.

## Cách làm

- **Phase A — Audit và thiết kế. Dừng lại báo cáo, chưa code.** Trình bày:
  - thay đổi schema (bảng, cột, quan hệ);
  - API mới và API sửa (method, path, quyền, body, response, mã lỗi);
  - kiểu câu hỏi và cách chấm từng kiểu;
  - chiến lược lưu media kèm ước tính dung lượng;
  - kế hoạch migration và rủi ro;
  - danh sách file sẽ sửa/tạo;
  - các quyết định cần tôi xác nhận.
- **Phase B — Backend**: schema + migration; CRUD phần; kiểu câu mới; upload/tải media; lượt nghe; ghi âm; chấm theo rubric; `grading.ts` tính điểm theo kỹ năng; test.
- **Phase C — Giao diện giáo viên**: soạn đề theo phần; upload audio/ảnh; cài rubric; xem trước đề dưới góc nhìn học sinh; chấm Viết/Nói.
- **Phase D — Giao diện học sinh**: điều hướng theo phần; kiểm tra thiết bị; player Nghe; bố cục Đọc; ô Viết đếm từ; ghi âm Nói; autosave/retry; đủ trạng thái loading/lỗi/trống.
- **Phase E — QA và bàn giao**: chạy toàn bộ test và build; chạy thử local; cập nhật `docs/api-specification.md`, `docs/database-design.md`, `docs/realtime-events.md`, README và `.env.example`.

Sau mỗi phase, chạy build/test liên quan trước khi sang phase tiếp theo.

## Kiểm thử bắt buộc

Backend (vitest, mock Prisma theo mẫu `server/tests/essay.test.ts`):

- Chấm điền từ với các biến thể hoa/thường, khoảng trắng thừa, dấu câu cuối; chấm Đúng/Sai/KCTT.
- `gradeAnswers`: điểm từng kỹ năng, số câu chờ chấm, điểm tổng chỉ có khi chấm xong; điểm rubric vượt `points` bị từ chối.
- Upload audio sai định dạng, đổi đuôi hoặc quá dung lượng bị từ chối.
- Học sinh khác kỳ thi, chưa được duyệt, hoặc kỳ thi chưa `ACTIVE` không tải được audio đề; học sinh không tải được bản ghi của người khác.
- Hết lượt nghe thì bị từ chối; gọi lại sau khi "tải lại trang" vẫn đúng số lượt còn lại.
- Upload bản ghi sau khi đã nộp hoặc hết giờ bị từ chối; ghi lại vượt số lần cho phép bị từ chối.
- Dữ liệu đề gửi cho học sinh không chứa `isCorrect`, đáp án chấp nhận hay rubric chấm.
- Kỳ thi cũ (chỉ trắc nghiệm/tự luận, không có phần) vẫn tạo, làm, chấm như trước. **Toàn bộ test hiện có phải pass.**

Frontend: `npm run build` ở thư mục gốc và `npm run build` trong `server/` đều pass. Chạy thử tay luồng đầy đủ: giáo viên tạo đề 4 phần → học sinh làm trên desktop và điện thoại → giáo viên chấm → công bố → học sinh xem điểm từng kỹ năng.

## Tiêu chí nghiệm thu

- Giáo viên tạo được đề đủ 4 phần Nghe/Nói/Đọc/Viết, mỗi phần có học liệu và câu hỏi, sắp xếp lại được.
- Học sinh làm trọn đề trên Chrome desktop, Android và iPhone; ghi âm và nghe lại được.
- Tải lại trang giữa giờ không mất đáp án đã lưu, bản ghi đã upload hay lượt nghe đã dùng.
- Câu tự chấm có điểm ngay khi nộp; câu Viết/Nói ở trạng thái chờ chấm; điểm tổng có khi chấm xong; điểm từng kỹ năng hiện cho học sinh sau khi công bố.
- Không lộ đáp án; không truy cập được media ngoài quyền.
- Kỳ thi cũ hoạt động như trước; test cũ và mới đều pass; build frontend/backend pass; migration chạy an toàn trên database có sẵn dữ liệu.

## Báo cáo cuối

Liệt kê file đã thay đổi, các lệnh đã chạy kèm kết quả thật, việc chưa làm, và rủi ro còn lại (đặc biệt là dung lượng database). Nếu không chạy được test nào, ghi rõ lệnh và lý do. **Không commit, push hay deploy khi chưa được tôi đồng ý.**

Bắt đầu bằng Phase A.
