import { z } from 'zod'

export const optionSchema = z.object({
  text: z.string().trim().min(1, 'Nội dung phương án không được rỗng').max(1000),
  isCorrect: z.boolean().default(false),
  position: z.number().int().min(0),
})

// Câu trắc nghiệm một lựa chọn: 2–6 phương án và đúng 1 đáp án đúng
const optionsSchema = z
  .array(optionSchema)
  .min(2, 'Tối thiểu 2 phương án lựa chọn')
  .max(6, 'Tối đa 6 phương án lựa chọn')
  .refine((options) => options.filter((o) => o.isCorrect).length === 1, 'Mỗi câu hỏi phải có đúng 1 đáp án đúng')

// Tiêu chí chấm tay (Viết, Nói); tổng điểm các tiêu chí phải bằng số điểm của câu
export const rubricSchema = z
  .array(
    z.object({
      name: z.string().trim().min(1, 'Tên tiêu chí không được rỗng').max(60, 'Tên tiêu chí tối đa 60 ký tự'),
      maxPoints: z.number().positive('Điểm tối đa của tiêu chí phải lớn hơn 0').max(100),
    })
  )
  .min(1, 'Cần ít nhất 1 tiêu chí chấm')
  .max(6, 'Tối đa 6 tiêu chí chấm')

export type Rubric = z.infer<typeof rubricSchema>

const wordLimit = z.number().int().min(1).max(5000).nullable().optional()

const questionBase = {
  topic: z.string().trim().min(1).max(120).default('Tổng quát'),
  prompt: z.string().trim().min(2, 'Nội dung câu hỏi tối thiểu 2 ký tự').max(4000),
  points: z.number().positive('Số điểm phải lớn hơn 0').max(100, 'Số điểm tối đa 100').default(1.0),
  position: z.number().int().positive().optional(),
  // Phần thi chứa câu hỏi; bỏ trống là câu không thuộc phần nào
  sectionId: z.string().uuid('Phần thi không hợp lệ').nullable().optional(),
}

const questionUnion = z
  .discriminatedUnion('type', [
    // Trắc nghiệm có phương án
    z.object({ type: z.literal('MULTIPLE_CHOICE'), ...questionBase, options: optionsSchema }),
    // Điền từ / trả lời ngắn: chấm tự động theo danh sách đáp án chấp nhận
    z.object({
      type: z.literal('SHORT_ANSWER'),
      ...questionBase,
      acceptedAnswers: z
        .array(z.string().trim().min(1, 'Đáp án chấp nhận không được rỗng').max(300))
        .min(1, 'Cần ít nhất 1 đáp án chấp nhận')
        .max(10, 'Tối đa 10 đáp án chấp nhận'),
    }),
    // Tự luận / bài viết: học sinh tự viết, giáo viên chấm tay
    z.object({ type: z.literal('ESSAY'), ...questionBase, minWords: wordLimit, maxWords: wordLimit, rubric: rubricSchema.nullable().optional() }),
    // Nói: học sinh ghi âm câu trả lời, giáo viên chấm tay
    z.object({
      type: z.literal('SPEAKING'),
      ...questionBase,
      prepSeconds: z.number().int().min(0).max(300).default(30),
      maxRecordSeconds: z.number().int().min(10, 'Thời lượng ghi âm tối thiểu 10 giây').max(300, 'Thời lượng ghi âm tối đa 300 giây').default(60),
      maxAttempts: z.number().int().min(1).max(5).default(2),
      rubric: rubricSchema.nullable().optional(),
    }),
  ])
  .superRefine((q, ctx) => {
    if ((q.type === 'ESSAY' || q.type === 'SPEAKING') && q.rubric) {
      const total = Math.round(q.rubric.reduce((sum, c) => sum + c.maxPoints, 0) * 1000) / 1000
      if (Math.abs(total - q.points) > 0.001) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rubric'],
          message: `Tổng điểm các tiêu chí (${total}) phải bằng số điểm của câu (${q.points}).`,
        })
      }
    }
    if (q.type === 'ESSAY' && q.minWords && q.maxWords && q.minWords > q.maxWords) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['maxWords'], message: 'Số từ tối đa phải lớn hơn hoặc bằng số từ tối thiểu.' })
    }
  })

// Không gửi type thì mặc định là trắc nghiệm (tương thích client cũ).
export const createQuestionSchema = z.preprocess(
  (value) => (value && typeof value === 'object' && !('type' in value) ? { ...value, type: 'MULTIPLE_CHOICE' } : value),
  questionUnion
)

// Sửa câu hỏi: gửi lại toàn bộ nội dung câu (thứ tự câu đổi qua API sắp xếp)
export const updateQuestionSchema = createQuestionSchema

// Nhập nhiều câu hỏi từ file (Excel/CSV/Word) trong một lần
export const importQuestionsSchema = z.object({
  replace: z.boolean().default(false),
  questions: z
    .array(createQuestionSchema)
    .min(1, 'File không có câu hỏi hợp lệ nào')
    .max(300, 'Mỗi lần chỉ nhập tối đa 300 câu hỏi'),
})

// Thứ tự mới của toàn bộ câu hỏi trong đề
export const reorderQuestionsSchema = z.object({
  questionIds: z.array(z.string().uuid()).min(1).max(1000),
})

export type CreateQuestionInput = z.infer<typeof createQuestionSchema>
export type ImportQuestionsInput = z.infer<typeof importQuestionsSchema>
export type UpdateQuestionInput = z.infer<typeof updateQuestionSchema>
export type ReorderQuestionsInput = z.infer<typeof reorderQuestionsSchema>
