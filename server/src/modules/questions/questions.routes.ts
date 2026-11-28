import { Router } from 'express'
import { UserRole } from '@prisma/client'
import { QuestionsController } from './questions.controller.js'
import { createQuestionSchema, importQuestionsSchema, reorderQuestionsSchema, updateQuestionSchema } from './questions.schemas.js'
import { QuestionsService } from './questions.service.js'
import { requireAuth, requireExamParticipant, requireRole } from '../../middleware/auth.js'
import { requireAllowedNetwork } from '../../middleware/network.js'
import { validateBody } from '../../middleware/validate.js'
import { handle, idParam } from '../../lib/http.js'

export const questionsRoutes = Router()

// Giáo viên xem & tạo & xóa câu hỏi (kèm đáp án đúng)
questionsRoutes.get(
  '/exams/:examId/questions',
  requireAuth,
  requireRole(UserRole.TEACHER, UserRole.ADMIN),
  QuestionsController.getQuestionsForTeacher
)

questionsRoutes.post(
  '/exams/:examId/questions',
  requireAuth,
  requireRole(UserRole.TEACHER, UserRole.ADMIN),
  validateBody(createQuestionSchema),
  QuestionsController.createQuestion
)

// Giáo viên nhập nhiều câu hỏi từ file (file được đọc ở trình duyệt, gửi lên dạng JSON)
questionsRoutes.post(
  '/exams/:examId/questions/import',
  requireAuth,
  requireRole(UserRole.TEACHER, UserRole.ADMIN),
  validateBody(importQuestionsSchema),
  QuestionsController.importQuestions
)

// Sắp xếp lại toàn bộ câu hỏi của đề
questionsRoutes.put(
  '/exams/:examId/questions/order',
  requireAuth,
  requireRole(UserRole.TEACHER, UserRole.ADMIN),
  validateBody(reorderQuestionsSchema),
  handle(async (req, res) => {
    res.json(await QuestionsService.reorderQuestions(req.user!.sub, req.user!.role, req.params['examId']!, req.body.questionIds))
  })
)

// Sửa nội dung một câu hỏi (gửi lại toàn bộ câu)
questionsRoutes.patch(
  '/exams/:examId/questions/:questionId',
  requireAuth,
  requireRole(UserRole.TEACHER, UserRole.ADMIN),
  validateBody(updateQuestionSchema),
  handle(async (req, res) => {
    res.json(
      await QuestionsService.updateQuestion(req.user!.sub, req.user!.role, req.params['examId']!, idParam(req, 'questionId'), req.body)
    )
  })
)

questionsRoutes.delete(
  '/exams/:examId/questions/:questionId',
  requireAuth,
  requireRole(UserRole.TEACHER, UserRole.ADMIN),
  QuestionsController.deleteQuestion
)

// Thí sinh lấy đề thi (ĐÃ ẨN ĐÁP ÁN ĐÚNG)
questionsRoutes.get(
  '/exams/:examId/student-questions',
  requireAuth,
  requireExamParticipant,
  requireAllowedNetwork,
  QuestionsController.getQuestionsForStudent
)
