import { z } from 'zod'

// Trắc nghiệm gửi selectedOptionId; tự luận và điền từ gửi textAnswer (câu Nói gửi bản ghi âm qua route riêng)
export const saveAnswerSchema = z
  .object({
    selectedOptionId: z.string().trim().min(1, 'ID phương án không được rỗng').nullable().optional(),
    textAnswer: z.string().max(10000, 'Câu trả lời tối đa 10.000 ký tự').nullable().optional(),
  })
  .refine((d) => d.selectedOptionId !== undefined || d.textAnswer !== undefined, 'Thiếu đáp án cần lưu')

export const submitExamSchema = z.object({
  reason: z.enum(['MANUAL', 'TIMEOUT']).default('MANUAL'),
})

// Chấm tay: nhập thẳng điểm câu, hoặc điểm từng tiêu chí (điểm câu = tổng các tiêu chí); kèm nhận xét nếu có
export const gradeEssaySchema = z
  .object({
    points: z.number().min(0, 'Điểm không được âm').optional(),
    rubricScores: z.array(z.number().min(0, 'Điểm không được âm')).min(1).max(6).optional(),
    feedback: z.string().trim().max(2000, 'Nhận xét tối đa 2.000 ký tự').nullable().optional(),
  })
  .refine((d) => d.points !== undefined || d.rubricScores !== undefined, 'Thiếu điểm cần lưu')

export type SaveAnswerInput = z.infer<typeof saveAnswerSchema>
export type SubmitExamInput = z.infer<typeof submitExamSchema>
export type GradeEssayInput = z.infer<typeof gradeEssaySchema>
