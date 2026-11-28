import { z } from 'zod'
import { Skill } from '@prisma/client'

const sectionFields = {
  title: z.string().trim().min(1, 'Tên phần không được rỗng').max(160),
  instructions: z.string().trim().max(2000).nullable().optional(),
  // Bài đọc / đoạn văn dùng chung cho các câu của phần
  passage: z.string().trim().max(20000, 'Bài đọc tối đa 20.000 ký tự').nullable().optional(),
  // Nghe: 0 = không giới hạn số lượt nghe
  maxPlays: z.number().int().min(0).max(10),
  allowSeek: z.boolean(),
}

export const createSectionSchema = z.object({
  skill: z.nativeEnum(Skill),
  ...sectionFields,
  maxPlays: sectionFields.maxPlays.default(2),
  allowSeek: sectionFields.allowSeek.default(false),
})

// Không đổi được kỹ năng của phần (kiểu câu trong phần phụ thuộc kỹ năng)
export const updateSectionSchema = z.object({
  title: sectionFields.title.optional(),
  instructions: sectionFields.instructions,
  passage: sectionFields.passage,
  maxPlays: sectionFields.maxPlays.optional(),
  allowSeek: sectionFields.allowSeek.optional(),
})

export const reorderSectionsSchema = z.object({
  sectionIds: z.array(z.string().uuid()).min(1).max(50),
})

export type CreateSectionInput = z.infer<typeof createSectionSchema>
export type UpdateSectionInput = z.infer<typeof updateSectionSchema>
