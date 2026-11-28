import { Router, type Request } from 'express'
import { UserRole } from '@prisma/client'
import { env } from '../../config/env.js'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { validateBody } from '../../middleware/validate.js'
import { handle, idParam } from '../../lib/http.js'
import { AUDIO_KINDS, IMAGE_KINDS, kindsLabel, rawBody, readNamedFile } from '../../lib/files.js'
import { MediaService } from '../media/media.service.js'
import { createSectionSchema, reorderSectionsSchema, updateSectionSchema } from './sections.schemas.js'
import { parseDuration, SectionsService } from './sections.service.js'

// Giáo viên soạn đề theo phần (Nghe, Đọc, Viết, Nói...) và quản lý audio/ảnh của từng phần
export const sectionsRoutes = Router()

const teacherAuth = [requireAuth, requireRole(UserRole.TEACHER, UserRole.ADMIN)]
const actor = (req: Request) => ({ id: req.user!.sub, role: req.user!.role })

sectionsRoutes.post('/exams/:examId/sections', ...teacherAuth, validateBody(createSectionSchema), handle(async (req, res) => {
  res.status(201).json(await SectionsService.create(actor(req), idParam(req, 'examId'), req.body))
}))

// Đặt trước route /:sectionId để "order" không bị hiểu là id
sectionsRoutes.put('/exams/:examId/sections/order', ...teacherAuth, validateBody(reorderSectionsSchema), handle(async (req, res) => {
  res.json(await SectionsService.reorder(actor(req), idParam(req, 'examId'), req.body.sectionIds))
}))

sectionsRoutes.patch('/exams/:examId/sections/:sectionId', ...teacherAuth, validateBody(updateSectionSchema), handle(async (req, res) => {
  res.json(await SectionsService.update(actor(req), idParam(req, 'examId'), idParam(req, 'sectionId'), req.body))
}))

sectionsRoutes.delete('/exams/:examId/sections/:sectionId', ...teacherAuth, handle(async (req, res) => {
  res.json(await SectionsService.remove(actor(req), idParam(req, 'examId'), idParam(req, 'sectionId')))
}))

// Audio của phần Nghe: thân yêu cầu là nội dung tệp (nhị phân), tên tệp ở ?name=, thời lượng ở ?duration=
sectionsRoutes.put('/exams/:examId/sections/:sectionId/audio', ...teacherAuth, rawBody(env.MAX_AUDIO_BYTES), handle(async (req, res) => {
  const file = readNamedFile(req, AUDIO_KINDS, `âm thanh (${kindsLabel(AUDIO_KINDS)})`)
  res
    .status(201)
    .json(await SectionsService.uploadMedia(actor(req), idParam(req, 'examId'), idParam(req, 'sectionId'), 'SECTION_AUDIO', file, parseDuration(req.query['duration'])))
}))

sectionsRoutes.delete('/exams/:examId/sections/:sectionId/audio', ...teacherAuth, handle(async (req, res) => {
  res.json(await SectionsService.removeMedia(actor(req), idParam(req, 'examId'), idParam(req, 'sectionId'), 'SECTION_AUDIO'))
}))

// Ảnh minh hoạ (biểu đồ bài Viết, tranh gợi ý bài Nói...)
sectionsRoutes.put('/exams/:examId/sections/:sectionId/image', ...teacherAuth, rawBody(env.MAX_IMAGE_BYTES), handle(async (req, res) => {
  const file = readNamedFile(req, IMAGE_KINDS, `ảnh (${kindsLabel(IMAGE_KINDS)})`)
  res.status(201).json(await SectionsService.uploadMedia(actor(req), idParam(req, 'examId'), idParam(req, 'sectionId'), 'SECTION_IMAGE', file, null))
}))

sectionsRoutes.delete('/exams/:examId/sections/:sectionId/image', ...teacherAuth, handle(async (req, res) => {
  res.json(await SectionsService.removeMedia(actor(req), idParam(req, 'examId'), idParam(req, 'sectionId'), 'SECTION_IMAGE'))
}))

// Giáo viên tải audio/ảnh của đề hoặc bản ghi âm của thí sinh.
// Gửi dạng nhị phân chung như tệp đính kèm bài tập để trình quản lý tải xuống không chặn yêu cầu fetch.
sectionsRoutes.get('/exams/:examId/media/:mediaId', ...teacherAuth, handle(async (req, res) => {
  const file = await MediaService.getForTeacher(actor(req), idParam(req, 'examId'), idParam(req, 'mediaId'))
  res.type('application/octet-stream')
  res.setHeader('Cache-Control', 'private, max-age=3600')
  res.send(file.data)
}))
