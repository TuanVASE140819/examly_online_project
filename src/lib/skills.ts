import type { QuestionType, RubricCriterion, Skill } from '../api/types'

// Đề 4 kỹ năng: nhãn, kiểu câu được dùng trong từng phần, tiêu chí chấm mặc định

export const SKILLS: Skill[] = ['LISTENING', 'READING', 'WRITING', 'SPEAKING', 'GENERAL']

export const skillLabels: Record<Skill, string> = {
  GENERAL: 'Kiến thức ngôn ngữ',
  LISTENING: 'Nghe',
  READING: 'Đọc',
  WRITING: 'Viết',
  SPEAKING: 'Nói',
}

export const skillHints: Record<Skill, string> = {
  GENERAL: 'Ngữ âm, ngữ pháp, từ vựng; có thể kèm đoạn văn điền từ',
  LISTENING: 'Một tệp âm thanh dùng chung, giới hạn số lượt nghe',
  READING: 'Bài đọc hiển thị cạnh câu hỏi',
  WRITING: 'Bài viết đếm từ, viết lại câu',
  SPEAKING: 'Học sinh ghi âm câu trả lời',
}

export const defaultSectionTitle: Record<Skill, string> = {
  GENERAL: 'Kiến thức ngôn ngữ',
  LISTENING: 'Phần Nghe',
  READING: 'Phần Đọc',
  WRITING: 'Phần Viết',
  SPEAKING: 'Phần Nói',
}

export const questionTypeLabels: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: 'Trắc nghiệm',
  SHORT_ANSWER: 'Điền từ',
  ESSAY: 'Tự luận',
  SPEAKING: 'Ghi âm',
}

// Giống máy chủ (server/src/modules/sections/skills.ts)
export const QUESTION_TYPES_BY_SKILL: Record<Skill, QuestionType[]> = {
  GENERAL: ['MULTIPLE_CHOICE', 'SHORT_ANSWER', 'ESSAY'],
  LISTENING: ['MULTIPLE_CHOICE', 'SHORT_ANSWER'],
  READING: ['MULTIPLE_CHOICE', 'SHORT_ANSWER', 'ESSAY'],
  WRITING: ['ESSAY', 'SHORT_ANSWER'],
  SPEAKING: ['SPEAKING'],
}

// Câu không thuộc phần nào
export const UNSECTIONED_TYPES: QuestionType[] = ['MULTIPLE_CHOICE', 'SHORT_ANSWER', 'ESSAY']

export const isManualType = (type: QuestionType) => type === 'ESSAY' || type === 'SPEAKING'

// Mẫu soạn nhanh câu Đúng / Sai / Không có thông tin
export const TRUE_FALSE_NOT_GIVEN = ['True', 'False', 'Not Given']

const RUBRIC_NAMES: Record<'ESSAY' | 'SPEAKING', string[]> = {
  ESSAY: ['Hoàn thành yêu cầu', 'Mạch lạc & liên kết', 'Từ vựng', 'Ngữ pháp'],
  SPEAKING: ['Trôi chảy & mạch lạc', 'Phát âm', 'Từ vựng', 'Ngữ pháp'],
}

// Chia đều điểm câu cho 4 tiêu chí mặc định; tiêu chí cuối nhận phần lẻ để tổng đúng bằng điểm câu
export function defaultRubric(type: 'ESSAY' | 'SPEAKING', points: number): RubricCriterion[] {
  const names = RUBRIC_NAMES[type]
  const each = Math.floor((points / names.length) * 100) / 100
  return names.map((name, i) => ({
    name,
    maxPoints: i === names.length - 1 ? Math.round((points - each * (names.length - 1)) * 100) / 100 : each,
  }))
}

export const rubricTotal = (rubric: RubricCriterion[]) => Math.round(rubric.reduce((sum, c) => sum + c.maxPoints, 0) * 100) / 100

// Đếm từ theo khoảng trắng (bài viết tiếng Anh)
export const countWords = (text: string) => (text.trim() ? text.trim().split(/\s+/).length : 0)

// 95 -> "1:35"
export const formatClock = (seconds: number | null | undefined) => {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return '--:--'
  const s = Math.max(0, Math.round(seconds))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export const formatBytes = (bytes: number) =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
