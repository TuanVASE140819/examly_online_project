# 6. Thiết kế: đề thi 4 kỹ năng Nghe – Nói – Đọc – Viết (Phase A)

Tài liệu thiết kế trước khi code, theo prompt ở `docs/05-prompt-nghe-noi-doc-viet.md`. Các mục có dấu ⚑ cần chủ dự án xác nhận (tổng hợp ở mục 10).

> **Trạng thái (28/11/2026):** đã triển khai theo đúng các đề xuất ở mục 10. Đặc tả API, database và realtime cuối cùng nằm ở `docs/api-specification.md` (mục 7), `docs/database-design.md` (mục 4), `docs/realtime-events.md` (mục 5). Điểm khác so với bản thiết kế: phần Viết dùng được cả câu điền từ (viết lại câu), phần Đọc dùng được cả câu tự luận; nhập đề từ file hỗ trợ câu điền từ nhưng chưa có cột "Phần".

## 0. Kết quả audit hiện trạng

| Hạng mục | Hiện trạng | Ảnh hưởng tới thiết kế |
|---|---|---|
| Đồng bộ schema production | Render chạy `npx prisma db push --skip-generate` lúc build (`render.yaml`); **không có thư mục `prisma/migrations`** | Prompt yêu cầu `prisma migrate deploy`, nhưng chuyển sang migrate phải baseline database production. Đề xuất giữ `db push` và chỉ thay đổi kiểu cộng thêm ⚑ |
| Token | Giáo viên dùng token tài khoản. Học sinh trong phòng thi dùng participant token (`sub` = participantId, có `examId`). Route `/attachments/:id` chỉ nhận token tài khoản (`requireUserAccount`) | Media của đề thi cần route riêng cho từng loại token |
| Tệp đính kèm | `Attachment` gắn với lớp học/bài tập, quyền xem theo lớp | Tạo bảng media riêng cho kỳ thi; tách phần kiểm tra chữ ký tệp ra dùng chung |
| Câu hỏi | Chỉ có tạo/xoá. `updateQuestionSchema` có sẵn nhưng **chưa có route PATCH** | Cần thêm route sửa câu hỏi và sắp xếp lại |
| Làm bài | `StudentPortal` hiện từng câu một, autosave tự luận sau 800 ms, hết giờ thì client tự nộp. Server cũng tự nộp (`closeExam`) đúng lúc `endsAt` | Bản ghi âm phải lên server trước `endsAt` |
| Lockdown | `useStudentLockdown` bật cho mọi tài khoản học sinh. `useScreenshotGuard` che đề khi cửa sổ mất focus | Kiểm tra micro nằm ở phòng chờ. Player không dùng `controls` mặc định |
| Hạ tầng | Render free có 512 MB RAM. Neon free có 0,5 GB/project và giới hạn lưu lượng truyền ra | Phải có cache audio trong bộ nhớ server, giới hạn kích thước tệp và ước tính dung lượng (mục 6) |
| Baseline | `vitest`: **81/82 pass**. Test hỏng sẵn có: `tests/proctoring.test.ts` vẫn mong đợi danh sách cảnh báo cũ, chưa có `SCREENSHOT_ATTEMPT` (thêm từ commit ed82167). `tsc` FE và BE đều sạch | Sửa test này trong Phase B |

## 1. Thay đổi schema (chỉ cộng thêm, không xoá hay đổi tên)

```prisma
enum QuestionType {
  MULTIPLE_CHOICE
  ESSAY
  SHORT_ANSWER   // mới: điền từ / trả lời ngắn, chấm tự động
  SPEAKING       // mới: trả lời bằng bản ghi âm, chấm tay
}

enum Skill {
  GENERAL        // Kiến thức ngôn ngữ: ngữ âm, ngữ pháp, từ vựng
  LISTENING
  READING
  WRITING
  SPEAKING
}

enum MediaKind {
  SECTION_AUDIO
  SECTION_IMAGE
  RECORDING
}

model ExamSection {
  id              String   @id @default(uuid()) @db.Uuid
  examId          String   @db.Uuid
  exam            Exam     @relation(fields: [examId], references: [id], onDelete: Cascade)
  skill           Skill
  title           String
  instructions    String?
  position        Int
  passage         String?            // Đọc: bài đọc
  maxPlays        Int      @default(2) // Nghe: 0 = không giới hạn
  allowSeek       Boolean  @default(false)
  durationSeconds Int?               // Dự phòng cho đồng hồ riêng từng phần, chưa dùng
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  questions       Question[]
  media           ExamMedia[]
  plays           ListeningPlay[]

  @@unique([examId, position])
  @@index([examId])
  @@map("exam_sections")
}

// Thêm vào Question
  sectionId        String?      @db.Uuid    // null = câu "chưa xếp phần" (mọi đề cũ)
  section          ExamSection? @relation(fields: [sectionId], references: [id], onDelete: Cascade)
  acceptedAnswers  String[]     @default([]) // SHORT_ANSWER, chỉ giáo viên thấy
  minWords         Int?                      // ESSAY
  maxWords         Int?
  prepSeconds      Int?                      // SPEAKING
  maxRecordSeconds Int?
  maxAttempts      Int?
  rubric           Json?                     // [{ name, maxPoints }], tổng maxPoints = points

// Thêm vào Answer
  recordingAttempts Int     @default(0)
  rubricScores      Json?   // điểm từng tiêu chí, cùng thứ tự với rubric
  feedback          String?
  recording         ExamMedia?

// Thêm vào Submission
  skillScores Json?  // [{ skill, earned, total, score, pending }]; null với đề không chia phần

model ExamMedia {
  id              String     @id @default(uuid()) @db.Uuid
  examId          String     @db.Uuid
  exam            Exam       @relation(fields: [examId], references: [id], onDelete: Cascade)
  sectionId       String?    @db.Uuid
  section         ExamSection? @relation(fields: [sectionId], references: [id], onDelete: Cascade)
  answerId        String?    @unique @db.Uuid
  answer          Answer?    @relation(fields: [answerId], references: [id], onDelete: Cascade)
  kind            MediaKind
  fileName        String
  mimeType        String
  size            Int
  durationSeconds Float?
  storage         String     @default("db") // driver lưu trữ
  storageKey      String?                   // khoá object khi lưu ngoài (S3/R2)
  data            Bytes?                    // null khi lưu ngoài
  createdAt       DateTime   @default(now())

  @@unique([sectionId, kind])
  @@index([examId])
  @@map("exam_media")
}

model ListeningPlay {
  id            String      @id @default(uuid()) @db.Uuid
  participantId String      @db.Uuid
  participant   Participant @relation(fields: [participantId], references: [id], onDelete: Cascade)
  sectionId     String      @db.Uuid
  section       ExamSection @relation(fields: [sectionId], references: [id], onDelete: Cascade)
  plays         Int         @default(0)
  updatedAt     DateTime    @updatedAt

  @@unique([participantId, sectionId])
  @@map("listening_plays")
}
```

Lý do chọn như trên:
- **`sectionId` nullable, không tạo phần mặc định cho đề cũ.** `db push` không chạy được bước chuyển dữ liệu. Câu có `sectionId = null` hiện thành nhóm "Câu hỏi chung" như hôm nay, nên đề cũ và luồng nhập từ file không phải sửa gì.
- **Bảng `ExamMedia` riêng, không khái quát hoá `Attachment`.** Hai bảng khác nhau về chủ sở hữu (kỳ thi hay lớp học), loại token, quy tắc quyền và nhu cầu cột driver lưu trữ. Khoá ngoại nằm ở phía media và có cascade, nên xoá phần, câu hỏi, đáp án hay kỳ thi đều tự dọn tệp. Code dùng chung (chữ ký tệp, làm sạch tên tệp, `express.raw`) được tách sang `server/src/lib/files.ts`.
- **Giữ tên `pendingEssays`.** `db push` coi đổi tên cột là xoá cột rồi tạo cột mới, tức mất dữ liệu. Nghĩa của cột mở rộng thành "số câu chờ chấm tay" (gồm ESSAY và SPEAKING). Chỉ đổi nhãn hiển thị.
- **Cấu hình câu hỏi dùng cột có kiểu**, không gộp vào một cột `config Json`, để Prisma kiểm tra kiểu khi chấm điểm. Riêng `rubric` dùng Json vì là danh sách động, có Zod kiểm tra.

## 2. API

### Giáo viên (token tài khoản, chủ đề hoặc admin; mọi thao tác sửa chỉ khi đề ở `DRAFT` hoặc `WAITING`)

| Method | Path | Ghi chú |
|---|---|---|
| GET | `/exams/:examId/questions` | Trả thêm `sections` (kèm metadata media) |
| POST | `/exams/:examId/sections` | `{ skill, title, instructions?, passage?, maxPlays?, allowSeek? }` |
| PATCH | `/exams/:examId/sections/:sectionId` | Sửa từng trường |
| DELETE | `/exams/:examId/sections/:sectionId` | Xoá phần cùng câu hỏi và media của phần |
| PUT | `/exams/:examId/sections/order` | `{ sectionIds: [...] }` đủ và đúng danh sách |
| PUT | `/exams/:examId/sections/:sectionId/audio?name=` | Body nhị phân thô; thay audio cũ. Chỉ phần LISTENING |
| PUT | `/exams/:examId/sections/:sectionId/image?name=` | PNG/JPEG |
| DELETE | `/exams/:examId/sections/:sectionId/audio` và `/image` | |
| POST | `/exams/:examId/questions` | Thêm `sectionId` và các trường theo kiểu câu |
| PATCH | `/exams/:examId/questions/:questionId` | **Mới**: sửa nội dung, điểm, phương án, phần |
| PUT | `/exams/:examId/questions/order` | `{ questionIds: [...] }` |
| GET | `/exams/:examId/media/:mediaId` | Tải audio/ảnh đề và bản ghi của học sinh (để chấm) |
| GET | `/exams/:examId/participants/:pid/submission` | Thêm phần, bản ghi, rubric, `acceptedAnswers`, `skillScores` |
| PUT | `/exams/:examId/participants/:pid/answers/:qid/grade` | Body `{ points }` hoặc `{ rubricScores, feedback? }`. Nhận ESSAY, SPEAKING và SHORT_ANSWER (ghi đè điểm tự chấm ⚑) |
| POST | `/exams/:examId/start` | Từ chối `SECTION_INCOMPLETE` khi phần Nghe chưa có audio, phần Đọc chưa có bài đọc, hoặc có phần trống |

### Học sinh (participant token, đi qua `requireAllowedNetwork` như các route `/submissions` hiện có)

| Method | Path | Ghi chú |
|---|---|---|
| GET | `/exams/my-status` | Thêm `skills: Skill[]` để phòng chờ biết có cần kiểm tra micro/loa |
| GET | `/exams/:examId/student-questions` | Thêm `sections` (tiêu đề, hướng dẫn, bài đọc, id media, `maxPlays`, `allowSeek`, `playsUsed`) và trường cấu hình câu. **Không có** `acceptedAnswers` hay `rubric` |
| GET | `/submissions/current` | Thêm `recordings: { [questionId]: { mediaId, durationSeconds, attemptsUsed } }` và `plays: { [sectionId]: number }` |
| PUT | `/submissions/current/answers/:qid` | SHORT_ANSWER gửi `textAnswer` (tối đa 200 ký tự). SPEAKING trả 400 và phải dùng route ghi âm |
| PUT | `/submissions/current/answers/:qid/recording?duration=` | Body nhị phân thô, có rate limit riêng |
| POST | `/submissions/current/sections/:sectionId/plays` | Dùng 1 lượt nghe; trả `{ playsUsed, maxPlays, remaining }` |
| GET | `/submissions/current/media/:mediaId` | Audio/ảnh của đề khi kỳ thi `ACTIVE`, và bản ghi của chính mình |
| POST | `/proctoring/events` | Thêm loại `LARGE_PASTE` |

Mã lỗi mới: `SECTION_NOT_FOUND`, `SECTION_INCOMPLETE`, `UNSUPPORTED_FILE` (415), `FILE_TOO_LARGE` (413), `PLAYS_EXHAUSTED` (409), `ATTEMPTS_EXHAUSTED` (409), `RECORDING_TOO_LONG` (400), `RUBRIC_MISMATCH` (400). Các mã đang có (`EXAM_TIMEOUT`, `ALREADY_SUBMITTED`, `INVALID_EXAM_STATE`, `POINTS_EXCEEDED`) giữ nguyên nghĩa.

Media không thuộc quyền xem đều trả 404, giống `AttachmentsService`, để không lộ là tệp có tồn tại.

## 3. Kiểu câu hỏi và cách chấm

| Kiểu | Dùng ở phần | Chấm |
|---|---|---|
| `MULTIPLE_CHOICE` | Mọi phần trừ Viết/Nói. Mẫu soạn nhanh "True / False / Not Given" là 3 phương án cố định | Tự động như hiện tại |
| `SHORT_ANSWER` | Nghe, Đọc, Kiến thức ngôn ngữ | Tự động: chuẩn hoá NFC, đổi nháy cong `’` thành `'` (bàn phím iPhone), trim, gộp khoảng trắng, chữ thường, bỏ `.,!?;:` ở cuối. Khớp một đáp án chấp nhận là đúng. Giáo viên có thể ghi đè ⚑ |
| `ESSAY` | Viết, tự luận cũ | Tay; nhập `{ points }` như cũ hoặc theo rubric |
| `SPEAKING` | Nói | Tay; theo rubric. Không có bản ghi thì tính 0 điểm, không cần chấm |

- **Rubric**: Zod kiểm tra tổng `maxPoints` bằng `points` của câu (⚑). Giao diện chia sẵn 4 tiêu chí mặc định đều theo điểm câu. Khi chấm, điểm câu là tổng các tiêu chí; tiêu chí nào vượt mức tối đa thì trả `RUBRIC_MISMATCH`.
- **`gradeAnswers`** trả thêm `skillScores`: mỗi kỹ năng tính `earned / total × 10`, làm tròn 0,1. Kỹ năng còn câu chờ chấm có `score = null`. Câu không thuộc phần nào tính vào `GENERAL`. Đề không chia phần thì `skillScores = null`, giao diện giữ y như hiện tại.
- `correctCount` / `totalQuestions` đổi nghĩa thành "số câu tự chấm đúng / tổng số câu tự chấm" (trắc nghiệm và điền từ). Nhãn đổi từ "Trắc nghiệm đúng" thành "Câu tự chấm đúng".
- `toStudentSubmission` ẩn thêm `skillScores` khi điểm chưa công bố.

## 4. Trải nghiệm học sinh

- **Phòng chờ**: nếu `skills` có LISTENING hoặc SPEAKING thì hiện thẻ "Kiểm tra thiết bị": phát âm thanh thử, xin quyền micro, ghi thử 3 giây rồi nghe lại. Bước này chạy trước khi vào đề, nên hộp xin quyền không làm hiện lớp che đề. Học sinh vẫn vào thi được khi chưa kiểm tra; nếu lúc đó chưa có quyền micro, phần Nói sẽ xin lại.
- **Điều hướng**: giữ kiểu từng câu một như hiện nay. Danh sách câu bên trái nhóm theo phần, có nhãn kỹ năng; số câu đánh liên tục toàn đề. Khi câu đang xem thuộc phần Nghe hoặc Đọc, cột ngữ cảnh (player hoặc bài đọc) giữ nguyên khi chuyển câu trong cùng phần.
- **Nghe**: khi mở đề, tải trước audio về Blob (fetch có token, giống `attachments.tsx`) và hiện tiến độ. Bấm Phát thì gọi `POST …/plays`; server xác nhận còn lượt mới phát từ đầu. Được tạm dừng và phát tiếp mà không tốn lượt. Chỉ tua được khi `allowSeek = true`. Rời sang phần khác thì audio tạm dừng. Tải lại trang giữa lượt thì lượt đó vẫn tính là đã dùng (server là nguồn sự thật).
- **Đọc**: desktop chia 2 cột, bài đọc bên trái, mỗi cột cuộn riêng. Điện thoại có khối "Bài đọc" thu gọn được phía trên câu hỏi. Lockdown vẫn chặn bôi đen bài đọc.
- **Viết**: ô viết đếm từ (tách theo khoảng trắng) và báo khi dưới mức tối thiểu hoặc vượt mức tối đa (chỉ cảnh báo, không chặn nộp). Dán quá 200 ký tự thì gửi `LARGE_PASTE`, có tính vào lượt cảnh báo (⚑). Văn bản học sinh tự sao chép từ ô viết của chính mình rồi dán lại thì không bị báo.
- **Nói**: khi vào câu, mới xin micro; rời phần Nói thì tắt micro.
  - Quy trình: "Bắt đầu" → đếm ngược chuẩn bị → tự ghi → tự dừng khi đủ thời lượng tối đa (học sinh cũng dừng sớm được) → upload ngay, có retry → nghe lại.
  - "Ghi lại" tốn một lượt (mặc định `maxAttempts = 2`, tức 1 lần ghi lại); bản mới thay bản cũ.
  - `mimeType` chọn theo `isTypeSupported`, thứ tự `audio/webm;codecs=opus` → `audio/ogg;codecs=opus` → `audio/mp4`, `audioBitsPerSecond: 32000`, mono.
- **Hết giờ**: bản ghi đang chạy tự dừng khi còn 10 giây rồi upload. Client chờ tối đa 8 giây cho upload xong rồi mới nộp. Upload tới sau `endsAt` bị server từ chối (`EXAM_TIMEOUT`). Hành vi này được ghi rõ trong hướng dẫn của phần Nói.
- **Kết quả**: sau khi công bố, ngoài điểm tổng còn có thẻ điểm từng kỹ năng. Trang Bảng điểm hiện thêm dòng điểm kỹ năng.

## 5. Giao diện giáo viên

- Tab câu hỏi của kỳ thi có thêm danh sách **Phần thi**. Mỗi thẻ phần gồm: nhãn kỹ năng, tiêu đề, học liệu (audio, bài đọc, ảnh), câu hỏi của phần, nút lên/xuống để sắp xếp (không dùng thư viện kéo thả) và nút "Thêm câu vào phần này".
- Đề cũ hiện như bây giờ, có thêm nút "Chia đề theo phần". Câu chưa xếp phần nằm trong nhóm "Câu hỏi chung" và chuyển vào phần khác được.
- `QuestionFormModal` tách khỏi `TeacherDashboard.tsx` thành component riêng và dùng được cả cho sửa câu. Kiểu câu chọn được tuỳ theo kỹ năng của phần:

  | Kỹ năng | Kiểu câu |
  |---|---|
  | Nghe, Đọc | Trắc nghiệm, T/F/NG, Điền từ |
  | Viết | Tự luận |
  | Nói | Ghi âm |
  | Kiến thức ngôn ngữ | Trắc nghiệm, Điền từ, Tự luận |

- Tải audio có thanh tiến độ (dùng XHR vì fetch không báo tiến độ upload) và kiểm tra dung lượng ngay ở trình duyệt.
- "Xem trước như học sinh": modal dựng lại đúng các component phía học sinh ở chế độ chỉ đọc, không gửi đáp án.
- **Chấm bài** (`GradingModal`): bài làm nhóm theo phần.
  - Câu Nói có player bản ghi.
  - Câu Viết có số từ.
  - Rubric hiện thành các ô nhập theo tiêu chí, kèm ô nhận xét.
  - Câu điền từ hiện đáp án của học sinh, các đáp án chấp nhận và nút ghi đè điểm.
  - Đầu modal có bảng điểm theo kỹ năng.
- Realtime dùng lại `participant:submitted`, `participant:graded` và `exam:results-published`; không thêm event mới.

## 6. Lưu trữ media và dung lượng

- `server/src/lib/storage.ts` định nghĩa interface `MediaStorage { save, load, remove }`. Phase này chỉ làm driver `db` (cột `data`). Driver S3/R2 bật bằng `STORAGE_DRIVER=s3` để làm sau (⚑). Khi đó cần thêm job dọn object, vì cascade của Postgres không xoá được object ở ngoài.
- **Cache audio đề trong RAM server** (LRU, tối đa 64 MB, khoá theo `mediaId`). Khi kỳ thi `ACTIVE` thì audio đề không sửa được, nên cache luôn đúng. Không có cache thì 40 học sinh cùng tải một tệp 10 MB tức là Prisma tạo 40 bản 10 MB trong 512 MB RAM của Render, và kéo khoảng 400 MB lưu lượng từ Neon cho mỗi kỳ thi. Phía client cũng cache Blob, nên mỗi học sinh chỉ tải một lần.
- Danh sách media không bao giờ select cột `data`.
- Giới hạn (env, có mặc định): `MAX_AUDIO_BYTES` = 15 MB, `MAX_IMAGE_BYTES` = 3 MB, `MAX_RECORDING_BYTES` = 3 MB. `maxRecordSeconds` tối đa 300 giây; server từ chối khi `duration > maxRecordSeconds + 2`.
- Ước tính cho một kỳ thi 40 học sinh × 4 câu Nói × 1 phút:
  - Opus 32 kbps ≈ 240 KB/phút, tổng ≈ **38 MB**.
  - Safari iOS hay bỏ qua bitrate (AAC có thể 64–128 kbps), nên học sinh dùng iPhone làm con số này tăng 2–4 lần.
  - Audio đề thêm 5–15 MB.
  - Tổng khoảng **45–100 MB cho một kỳ thi có phần Nói**. Neon free 0,5 GB chỉ đủ khoảng 5–10 kỳ thi như vậy, chưa tính dữ liệu hiện có. Đây là rủi ro lớn nhất, xem ⚑1.

## 7. Triển khai schema và rủi ro

- Mọi thay đổi đều là thêm bảng, thêm cột nullable hoặc có default, thêm giá trị enum, nên `prisma db push` chạy trên database có dữ liệu mà không mất gì. Nếu lỡ có thay đổi phá dữ liệu, `db push` sẽ dừng (không có `--accept-data-loss`) và build Render thất bại, dịch vụ đang chạy không bị ảnh hưởng.
- Trước khi deploy nên tạo branch database trên Neon để thử `db push`.

Rủi ro còn lại:

| Rủi ro | Giảm thiểu |
|---|---|
| Đầy dung lượng Neon | Giới hạn kích thước, bitrate thấp, driver R2 (⚑1) |
| RAM Render khi nhiều học sinh tải audio hoặc upload cùng lúc | Cache dùng chung một Buffer; upload bản ghi ≤ 3 MB; rate limit |
| Safari/iOS: MediaRecorder bỏ qua bitrate; Safari cũ có thể không phát được bản ghi webm khi giáo viên chấm | Khuyến nghị giáo viên chấm trên Chrome/Edge; kiểm tra thực tế trên iPhone ở Phase D |
| Giới hạn lượt nghe và cấm tua chỉ là rào cản phía trình duyệt (audio đã nằm trong Blob ở máy học sinh) | Ghi rõ trong tài liệu, giống cách lockdown đang mô tả giới hạn của mình |
| Mất phần cuối bản ghi khi hết giờ | Tự dừng ở T−10 giây, upload trước khi nộp |
| `StudentPortal.tsx` và `TeacherDashboard.tsx` phình to | UI mới nằm trong `src/components/skills/` |

## 8. File sẽ sửa hoặc tạo

**Backend**
- Sửa:
  - `prisma/schema.prisma`
  - `src/config/env.ts`
  - `src/app.ts` (mount route)
  - `src/middleware/rateLimiter.ts` (thêm `recordingLimiter`)
  - `src/modules/questions/*` (kiểu câu mới, PATCH, order, payload học sinh)
  - `src/modules/submissions/*` (bản ghi, lượt nghe, rubric, `skillScores`)
  - `src/modules/submissions/grading.ts`
  - `src/modules/exams/exams.service.ts` (kiểm tra khi start)
  - `src/modules/participants/participants.service.ts` (`skills`)
  - `src/modules/proctoring/proctoring.schemas.ts` (`LARGE_PASTE`)
  - `src/modules/student/student.service.ts` (điểm kỹ năng ở bảng điểm)
  - `src/modules/attachments/attachments.service.ts` (dùng `lib/files.ts`)
- Tạo mới:
  - `src/lib/files.ts`
  - `src/lib/storage.ts`
  - `src/modules/sections/sections.{routes,schemas,service}.ts`
  - `src/modules/media/media.{routes,service}.ts`
- Test:
  - Mới: `tests/sections.test.ts`, `tests/media.test.ts`, `tests/listening.test.ts`, `tests/speaking.test.ts`, `tests/grading_skills.test.ts`
  - Sửa: `tests/proctoring.test.ts`

**Frontend**
- Sửa:
  - `src/api/types.ts`, `src/api/client.ts`
  - `src/pages/TeacherDashboard.tsx`
  - `src/pages/StudentPortal.tsx`
  - `src/pages/StudentGrades.tsx`
  - `src/components/GradingModal.tsx`
  - `src/styles.css`
- Tạo mới:
  - `src/lib/skills.ts` (nhãn, rubric mặc định, mẫu T/F/NG, đếm từ)
  - `src/lib/examMedia.ts` (cache Blob, chọn `mimeType` ghi âm)
  - `src/components/skills/`: `SectionEditor`, `QuestionFormModal`, `MediaUploader`, `ExamPreview`, `ListeningPlayer`, `ReadingPassage`, `WritingBox`, `SpeakingRecorder`, `DeviceCheck`, `RubricGrader`, `SkillScores`
- Phase cuối, nếu còn thời gian: `src/lib/questionImport.ts`, `src/lib/importTemplates.ts`, `src/components/ImportQuestionsModal.tsx`

**Tài liệu**: `docs/api-specification.md`, `docs/database-design.md`, `docs/realtime-events.md`, `README.md`, `.env.example`, `server/.env.example`

## 9. Kế hoạch kiểm thử

- Toàn bộ các mục trong "Kiểm thử bắt buộc" của prompt, mock Prisma theo mẫu `tests/essay.test.ts`.
- Thêm các trường hợp:
  - tranh chấp lượt nghe: hai yêu cầu cùng lúc khi chỉ còn 1 lượt thì chỉ một yêu cầu thành công (`updateMany … where plays < maxPlays`);
  - tranh chấp lượt ghi âm tương tự;
  - tệp `.mp3` thực chất là PDF bị từ chối;
  - chữ ký `ftyp` nằm ở byte 4–8;
  - payload `student-questions` không chứa `acceptedAnswers`, `rubric` hay `isCorrect`.
- Cuối mỗi phase chạy `npx vitest run` và `npm run build` cho cả `server/` và frontend.

## 10. Quyết định cần xác nhận

| # | Câu hỏi | Đề xuất |
|---|---|---|
| ⚑1 | Lưu media ở đâu? | **Phase này lưu trong Postgres** (driver `db`) với giới hạn kích thước như mục 6. Nếu dự định dùng phần Nói thường xuyên, làm thêm driver Cloudflare R2 (gói free 10 GB, không tính phí băng thông) ngay sau khi xong tính năng |
| ⚑2 | Giữ `prisma db push` thay cho `prisma migrate deploy` như prompt ghi? | **Giữ `db push`**, chỉ thay đổi kiểu cộng thêm. Chuyển sang migrate là một việc riêng |
| ⚑3 | Giáo viên ghi đè được điểm câu điền từ đã chấm tự động (học sinh viết đúng nhưng khác đáp án mẫu)? | **Có** |
| ⚑4 | Tổng điểm tiêu chí rubric bắt buộc bằng điểm câu? | **Có** (giao diện tự chia đều) |
| ⚑5 | Dán văn bản dài vào bài Viết có tính vào "lượt cảnh báo"? | **Có**, giống chụp màn hình |
| ⚑6 | Mặc định: 2 lượt nghe, không tua, 2 lần ghi âm (1 lần ghi lại), tự dừng ghi ở T−10 giây | Như trên |
| ⚑7 | Giữ kiểu làm từng câu một, có cột ngữ cảnh theo phần (thay vì hiện cả phần trên một trang) | **Giữ**; ít thay đổi, autosave và điều hướng hiện có dùng lại được |
