export type Role = 'teacher' | 'student'
export type StudentStatus = 'pending' | 'approved' | 'in_progress' | 'rejected' | 'submitted' | 'absent'
export type ExamStatus = 'draft' | 'waiting' | 'scheduled' | 'active' | 'ended' | 'cancelled'
export type QuestionType = 'MULTIPLE_CHOICE' | 'ESSAY' | 'SHORT_ANSWER' | 'SPEAKING'
// Kỹ năng của một phần trong đề 4 kỹ năng; GENERAL = Kiến thức ngôn ngữ
export type Skill = 'GENERAL' | 'LISTENING' | 'READING' | 'WRITING' | 'SPEAKING'

export interface RubricCriterion {
  name: string
  maxPoints: number
}

// Audio / ảnh của một phần (thông tin tệp, không kèm nội dung)
export interface MediaMeta {
  id: string
  kind: 'SECTION_AUDIO' | 'SECTION_IMAGE' | 'RECORDING'
  fileName: string
  mimeType: string
  size: number
  durationSeconds: number | null
  createdAt: string
}

// Phần thi dành cho giáo viên soạn đề
export interface TeacherSection {
  id: string
  skill: Skill
  title: string
  instructions: string | null
  passage: string | null
  position: number
  // Nghe: 0 = không giới hạn lượt nghe
  maxPlays: number
  allowSeek: boolean
  audio: MediaMeta | null
  image: MediaMeta | null
}

export interface SectionInput {
  skill?: Skill
  title: string
  instructions?: string | null
  passage?: string | null
  maxPlays?: number
  allowSeek?: boolean
}

// Phần thi gửi cho học sinh khi làm bài
export interface StudentSection {
  id: string
  skill: Skill
  title: string
  instructions: string | null
  passage: string | null
  position: number
  maxPlays: number
  allowSeek: boolean
  playsUsed: number
  audio: { mediaId: string; mimeType: string; size: number; durationSeconds: number | null } | null
  image: { mediaId: string; mimeType: string } | null
}

// Bản ghi âm câu Nói đã lưu trên máy chủ
export interface RecordingInfo {
  mediaId: string
  durationSeconds: number | null
  mimeType: string
  attemptsUsed: number
}

// Điểm một kỹ năng (thang 10); score = null khi còn câu chờ chấm
export interface SkillScore {
  skill: Skill
  earned: number
  total: number
  score: number | null
  pending: number
}

export interface Student {
  id: string
  name: string
  className: string
  status: StudentStatus
  joinedAt: string
  tabWarnings: number
  score?: number
  // Số câu tự luận chờ chấm (điểm chưa chính thức khi > 0)
  pendingEssays?: number
}

export interface Room {
  id: string
  name: string
  code: string
  duration: number
  status: ExamStatus
  createdAt: string
  startsAt?: string | null
  endsAt?: string | null
  questionCount: number
  participantCount: number
  // false: chỉ học sinh cùng mạng với giáo viên mới tham gia được
  allowExternalNetwork: boolean
  // IP của giáo viên được ghi nhận lúc khóa mạng
  teacherNetworkIp: string | null
  // Học sinh chỉ thấy điểm khi giáo viên đã công bố
  resultsPublished: boolean
}

export interface OptionItem {
  id: string
  text: string
  position: number
}

export interface QuestionItem {
  id: string
  type: QuestionType
  topic: string
  text: string
  points: number
  position: number
  options: OptionItem[]
  // null: câu không thuộc phần nào
  sectionId: string | null
  // Tự luận: số từ gợi ý
  minWords: number | null
  maxWords: number | null
  // Nói: thời gian chuẩn bị, thời lượng ghi tối đa (giây), số lần được ghi
  prepSeconds: number | null
  maxRecordSeconds: number | null
  maxAttempts: number | null
}

// Đề thi gửi cho học sinh
export interface StudentExamContent {
  questions: QuestionItem[]
  sections: StudentSection[]
}

export interface TeacherOption extends OptionItem {
  isCorrect: boolean
}

export interface TeacherQuestion extends Omit<QuestionItem, 'options'> {
  options: TeacherOption[]
  // Câu điền từ: các đáp án chấp nhận
  acceptedAnswers: string[]
  // Câu Viết / Nói: tiêu chí chấm
  rubric: RubricCriterion[] | null
}

// Đề thi của giáo viên: câu hỏi theo thứ tự hiển thị và các phần
export interface TeacherExamContent {
  questions: TeacherQuestion[]
  sections: TeacherSection[]
}

export interface NewQuestionInput {
  type: QuestionType
  topic: string
  prompt: string
  points: number
  // Câu không phải trắc nghiệm để mảng rỗng
  options: { text: string; isCorrect: boolean; position: number }[]
  sectionId?: string | null
  acceptedAnswers?: string[]
  minWords?: number | null
  maxWords?: number | null
  prepSeconds?: number
  maxRecordSeconds?: number
  maxAttempts?: number
  rubric?: RubricCriterion[] | null
}

export interface AuthUser {
  id: string
  email: string
  displayName: string
  role: 'TEACHER' | 'ADMIN' | 'STUDENT'
}

export interface SubmissionResult {
  // null khi còn câu tự luận chờ chấm, hoặc (với học sinh) khi điểm chưa được công bố
  score: number | null
  maxScore: number
  correctCount: number | null
  // Số câu trắc nghiệm của đề
  totalQuestions: number
  // Số câu tự luận chờ giáo viên chấm; score = null cho tới khi chấm xong
  pendingEssays: number
  reason: 'MANUAL' | 'TIMEOUT'
  submittedAt: string
  // Điểm từng kỹ năng (đề chia phần); null với đề không chia phần hoặc khi điểm chưa công bố
  skillScores?: SkillScore[] | null
  // Chỉ có trong phản hồi gửi học sinh
  resultsPublished?: boolean
}

export interface CurrentSubmissionState {
  submitted: boolean
  submission: SubmissionResult | null
  answers: Record<string, string | null>
  textAnswers: Record<string, string>
  recordings?: Record<string, RecordingInfo>
  // Số lượt nghe đã dùng theo từng phần Nghe
  plays?: Record<string, number>
  secondsRemaining: number
  examStatus: string
}

// Phiên tham gia thi của học sinh (đồng bộ từ /exams/my-status)
export interface StudentSession {
  participantId: string
  displayName: string
  className: string
  status: StudentStatus
  tabWarnings: number
  score?: number
  examId: string
  examTitle: string
  joinCode: string
  examStatus: ExamStatus
  durationMinutes: number
  // Kỹ năng của các phần trong đề (để nhắc kiểm tra loa / micro ở phòng chờ)
  skills: Skill[]
}

// Bài làm của một thí sinh dành cho giáo viên xem và chấm tự luận
export interface GradingQuestion extends TeacherQuestion {
  answer: {
    selectedOptionId: string | null
    textAnswer: string | null
    awardedPoints: number | null
    rubricScores: number[] | null
    feedback: string | null
    recording: { mediaId: string; durationSeconds: number | null; mimeType: string } | null
    // Câu điền từ: kết quả chấm tự động
    autoCorrect: boolean | null
  } | null
}

export interface GradeInput {
  points?: number
  rubricScores?: number[]
  feedback?: string | null
}

export interface ParticipantSubmissionDetail {
  participant: { id: string; name: string; className: string; status: StudentStatus }
  submission: SubmissionResult | null
  sections: { id: string; skill: Skill; title: string; position: number }[]
  questions: GradingQuestion[]
}

// ===== Quản trị người dùng =====
export type UserRoleName = AuthUser['role']

export interface AdminUser {
  id: string
  email: string
  displayName: string
  role: UserRoleName
  loginMethod: 'PASSWORD' | 'GOOGLE'
  createdAt: string
  examCount: number
  // Giáo viên: số lớp đang dạy; học sinh: số lớp đang học
  classCount: number
}

export interface AdminUserList {
  users: AdminUser[]
  totals: Record<UserRoleName, number>
}

// ===== Lớp học và bài tập =====
export interface ClassSummary {
  id: string
  name: string
  description: string | null
  joinCode: string
  teacherId: string
  teacherName: string
  memberCount: number
  assignmentCount: number
  createdAt: string
}

export interface ClassMemberItem {
  id: string
  displayName: string
  email: string
  joinedAt: string
}

// Tệp PDF / Word đính kèm đề bài hoặc bài làm (nội dung tệp tải riêng qua api.downloadAttachment)
export interface AttachmentMeta {
  id: string
  fileName: string
  mimeType: string
  size: number
  createdAt: string
}

export interface TeacherAssignment {
  id: string
  classId: string
  title: string
  instructions: string
  dueAt: string | null
  maxScore: number
  gradesPublished: boolean
  publishedAt: string | null
  createdAt: string
  submittedCount: number
  gradedCount: number
  attachments: AttachmentMeta[]
}

export interface ClassDetail {
  class: ClassSummary
  members: ClassMemberItem[]
  assignments: TeacherAssignment[]
}

export interface AssignmentInput {
  title: string
  instructions: string
  dueAt: string | null
  maxScore: number
}

export interface AddMembersResult {
  added: string[]
  alreadyMember: string[]
  notStudent: string[]
  notFound: string[]
}

export interface TeacherSubmission {
  content: string
  attachments: AttachmentMeta[]
  submittedAt: string
  score: number | null
  feedback: string | null
  gradedAt: string | null
}

export interface RosterEntry {
  student: { id: string; displayName: string; email: string }
  submission: TeacherSubmission | null
}

export interface AssignmentRoster {
  assignment: TeacherAssignment & { className: string }
  roster: RosterEntry[]
}

export interface StudentAssignment {
  id: string
  classId: string
  className: string
  title: string
  instructions: string
  dueAt: string | null
  maxScore: number
  gradesPublished: boolean
  createdAt: string
  attachments: AttachmentMeta[]
  submission: {
    content: string
    attachments: AttachmentMeta[]
    submittedAt: string
    late: boolean
    // Giáo viên đã chấm nên không sửa được nữa
    locked: boolean
    score: number | null
    feedback: string | null
  } | null
}

export interface ExamGrade {
  examId: string
  title: string
  teacherName: string
  className: string
  date: string | null
  status: 'ABSENT' | 'UNPUBLISHED' | 'PENDING_GRADING' | 'PUBLISHED'
  score: number | null
  maxScore: number
  correctCount: number | null
  totalQuestions: number | null
  skillScores: SkillScore[] | null
}

export interface HomeworkGrade {
  assignmentId: string
  title: string
  className: string
  dueAt: string | null
  submittedAt: string | null
  status: 'UNPUBLISHED' | 'NOT_SUBMITTED' | 'UNGRADED' | 'PUBLISHED'
  score: number | null
  maxScore: number
  feedback: string | null
}

export interface StudentGrades {
  exams: ExamGrade[]
  homework: HomeworkGrade[]
}
