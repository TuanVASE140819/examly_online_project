import path from 'node:path'
import express, { type Express } from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { env } from './config/env.js'
import { errorHandler } from './middleware/errorHandler.js'
import { authRoutes } from './modules/auth/auth.routes.js'
import { examsRoutes } from './modules/exams/exams.routes.js'
import { questionsRoutes } from './modules/questions/questions.routes.js'
import { participantsRoutes } from './modules/participants/participants.routes.js'
import { submissionsRoutes } from './modules/submissions/submissions.routes.js'
import { proctoringRoutes } from './modules/proctoring/proctoring.routes.js'
import { adminRoutes } from './modules/admin/admin.routes.js'
import { classesRoutes } from './modules/classes/classes.routes.js'
import { studentRoutes } from './modules/student/student.routes.js'
import { attachmentsRoutes } from './modules/attachments/attachments.routes.js'
import { sectionsRoutes } from './modules/sections/sections.routes.js'

export function createApp(): Express {
  const app = express()

  // Tin X-Forwarded-For từ proxy phía trước (mặc định Vite proxy trên cùng máy, trên Render là 1 lớp)
  // để req.ip là IP thật của học sinh (dùng cho kiểm tra cùng mạng và rate limit)
  app.set('trust proxy', env.TRUST_PROXY)

  // same-origin-allow-popups: cửa sổ đăng nhập Google (Firebase) vẫn báo kết quả về được trang
  // khi backend phục vụ luôn giao diện (FRONTEND_DIST)
  app.use(helmet({ crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' } }))
  app.use(
    cors({
      origin: env.FRONTEND_ORIGIN,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    })
  )
  // Nhập đề từ file có thể gửi tới 300 câu hỏi nên cho phép body lớn hơn các route khác
  app.use('/api/v1/exams/:examId/questions/import', express.json({ limit: '2mb' }))
  app.use(express.json({ limit: '200kb' }))

  // Health check endpoint
  app.get('/api/v1/health', (_req, res) => {
    res.json({
      ok: true,
      service: 'examly-api',
      timestamp: new Date().toISOString(),
    })
  })

  // Đăng ký các router REST API (ưu tiên các route con của participants/questions trước)
  app.use('/api/v1/auth', authRoutes)
  app.use('/api/v1', participantsRoutes)
  app.use('/api/v1', questionsRoutes)
  app.use('/api/v1', sectionsRoutes)
  app.use('/api/v1', submissionsRoutes)
  app.use('/api/v1', proctoringRoutes)
  app.use('/api/v1/exams', examsRoutes)
  app.use('/api/v1/admin', adminRoutes)
  app.use('/api/v1', classesRoutes)
  app.use('/api/v1', studentRoutes)
  app.use('/api/v1', attachmentsRoutes)

  // Triển khai một dịch vụ (Render): phục vụ frontend đã build, mọi đường dẫn ngoài /api trả về index.html
  if (env.FRONTEND_DIST) {
    const dist = path.resolve(env.FRONTEND_DIST)
    app.use(express.static(dist))
    app.get(/^(?!\/api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')))
  }

  // 404 handler cho các route không tồn tại
  app.use((_req, res) => {
    res.status(404).json({
      error: 'NOT_FOUND',
      message: 'Tài nguyên API không tồn tại.',
    })
  })

  // Global error handler
  app.use(errorHandler)

  return app
}
