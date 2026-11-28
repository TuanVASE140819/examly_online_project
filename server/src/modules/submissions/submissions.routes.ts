import { Router } from 'express'
import { UserRole } from '@prisma/client'
import { SubmissionsController } from './submissions.controller.js'
import { gradeEssaySchema, saveAnswerSchema, submitExamSchema } from './submissions.schemas.js'
import { requireAuth, requireExamParticipant, requireRole } from '../../middleware/auth.js'
import { requireAllowedNetwork } from '../../middleware/network.js'
import { validateBody } from '../../middleware/validate.js'
import { recordingLimiter } from '../../middleware/rateLimiter.js'
import { env } from '../../config/env.js'
import { handle, idParam } from '../../lib/http.js'
import { rawBody, readDetectedFile, RECORDING_KINDS } from '../../lib/files.js'
import { MediaService } from '../media/media.service.js'
import { parseDuration } from '../sections/sections.service.js'

export const submissionsRoutes = Router()

// Router được mount tại /api/v1 nên phải giới hạn middleware theo prefix,
// nếu không sẽ chặn cả các route của giáo viên phía sau (ví dụ GET/POST /exams)
submissionsRoutes.use('/submissions', requireAuth, requireExamParticipant, requireAllowedNetwork)

// Lấy thông tin bài làm hiện tại (phục vụ khôi phục khi F5)
submissionsRoutes.get('/submissions/current', SubmissionsController.getCurrentSubmission)

// Autosave đáp án từng câu
submissionsRoutes.put(
  '/submissions/current/answers/:questionId',
  validateBody(saveAnswerSchema),
  SubmissionsController.saveAnswer
)

// Câu Nói: thân yêu cầu là bản ghi âm (nhị phân), thời lượng (giây) ở ?duration=
submissionsRoutes.put(
  '/submissions/current/answers/:questionId/recording',
  recordingLimiter,
  rawBody(env.MAX_RECORDING_BYTES),
  handle(async (req, res) => {
    const file = readDetectedFile(req, RECORDING_KINDS, 'ghi-am', 'bản ghi âm WebM, Ogg, MP4 hoặc WAV')
    res.status(201).json(await MediaService.saveRecording(req.user!.sub, idParam(req, 'questionId'), file, parseDuration(req.query['duration'])))
  })
)

// Phần Nghe: dùng một lượt nghe (máy chủ đếm, tải lại trang không lấy lại được lượt)
submissionsRoutes.post(
  '/submissions/current/sections/:sectionId/plays',
  handle(async (req, res) => {
    res.json(await MediaService.usePlay(req.user!.sub, idParam(req, 'sectionId')))
  })
)

// Audio/ảnh của đề và bản ghi âm của chính thí sinh (tải về dạng Blob, không có đường dẫn trực tiếp)
submissionsRoutes.get(
  '/submissions/current/media/:mediaId',
  handle(async (req, res) => {
    const file = await MediaService.getForParticipant(req.user!.sub, idParam(req, 'mediaId'))
    res.type('application/octet-stream')
    res.setHeader('Cache-Control', 'private, no-store')
    res.send(file.data)
  })
)

// Nộp bài thi
submissionsRoutes.post(
  '/submissions/current/submit',
  validateBody(submitExamSchema),
  SubmissionsController.submitExam
)

// Giáo viên xem bài làm của thí sinh và chấm câu tự luận
const teacherAuth = [requireAuth, requireRole(UserRole.TEACHER, UserRole.ADMIN)]

submissionsRoutes.get(
  '/exams/:examId/participants/:participantId/submission',
  ...teacherAuth,
  SubmissionsController.getParticipantSubmission
)

submissionsRoutes.put(
  '/exams/:examId/participants/:participantId/answers/:questionId/grade',
  ...teacherAuth,
  validateBody(gradeEssaySchema),
  SubmissionsController.gradeEssay
)
