import { QuestionType, Skill } from '@prisma/client'

export const skillLabels: Record<Skill, string> = {
  GENERAL: 'Kiến thức ngôn ngữ',
  LISTENING: 'Nghe',
  READING: 'Đọc',
  WRITING: 'Viết',
  SPEAKING: 'Nói',
}

export const questionTypeLabels: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: 'trắc nghiệm',
  SHORT_ANSWER: 'điền từ',
  ESSAY: 'tự luận',
  SPEAKING: 'ghi âm',
}

// Kiểu câu được dùng trong từng loại phần
export const QUESTION_TYPES_BY_SKILL: Record<Skill, QuestionType[]> = {
  GENERAL: [QuestionType.MULTIPLE_CHOICE, QuestionType.SHORT_ANSWER, QuestionType.ESSAY],
  LISTENING: [QuestionType.MULTIPLE_CHOICE, QuestionType.SHORT_ANSWER],
  READING: [QuestionType.MULTIPLE_CHOICE, QuestionType.SHORT_ANSWER, QuestionType.ESSAY],
  // Viết: bài luận và câu viết lại câu (chấm theo đáp án chấp nhận)
  WRITING: [QuestionType.ESSAY, QuestionType.SHORT_ANSWER],
  SPEAKING: [QuestionType.SPEAKING],
}

// Câu không thuộc phần nào (đề cũ, đề nhập từ file): câu ghi âm bắt buộc nằm trong phần Nói
export const UNSECTIONED_TYPES: QuestionType[] = [QuestionType.MULTIPLE_CHOICE, QuestionType.ESSAY, QuestionType.SHORT_ANSWER]

export const isManualType = (type: QuestionType) => type === QuestionType.ESSAY || type === QuestionType.SPEAKING
