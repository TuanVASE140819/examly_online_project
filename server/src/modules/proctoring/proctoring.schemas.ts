import { z } from 'zod'

// Các sự kiện được tính là một lượt cảnh báo gửi tới giáo viên
// LARGE_PASTE: dán một đoạn văn dài (không do học sinh tự sao chép trong bài) vào ô trả lời
export const WARNING_EVENTS = ['TAB_HIDDEN', 'DEVTOOLS_OPEN', 'SCREENSHOT_ATTEMPT', 'LARGE_PASTE'] as const

export const proctoringEventSchema = z.object({
  eventType: z.enum(['TAB_HIDDEN', 'TAB_VISIBLE', 'WINDOW_BLUR', 'DEVTOOLS_OPEN', 'SCREENSHOT_ATTEMPT', 'LARGE_PASTE']),
  metadata: z.record(z.unknown()).optional(),
})

export type ProctoringEventInput = z.infer<typeof proctoringEventSchema>
