import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { ExamStatus, MediaKind, ParticipantStatus, Skill, UserRole } from '@prisma/client'
import { createApp } from '../src/app.js'
import { prisma } from '../src/lib/prisma.js'
import { env } from '../src/config/env.js'

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    $transaction: vi.fn(),
    exam: { findUnique: vi.fn(), update: vi.fn() },
    examSection: { aggregate: vi.fn(), create: vi.fn(), findFirst: vi.fn(), findMany: vi.fn(), update: vi.fn(), delete: vi.fn() },
    examMedia: { findMany: vi.fn() },
    question: { aggregate: vi.fn(), create: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    option: { deleteMany: vi.fn() },
    participant: { findUnique: vi.fn(), update: vi.fn() },
    auditLog: { create: vi.fn() },
  },
}))

const TEACHER_ID = '00000000-0000-4000-8000-000000000101'
const OTHER_TEACHER_ID = '00000000-0000-4000-8000-000000000102'
const EXAM_ID = '00000000-0000-4000-8000-0000000000e1'
const SECTION_A = '00000000-0000-4000-8000-0000000000a1'
const SECTION_B = '00000000-0000-4000-8000-0000000000a2'
const PARTICIPANT_ID = '00000000-0000-4000-8000-0000000000c1'
const MEDIA_ID = '00000000-0000-4000-8000-0000000000d1'

const sign = (payload: object) => `Bearer ${jwt.sign(payload, env.JWT_SECRET)}`
const teacherAuth = sign({ sub: TEACHER_ID, role: UserRole.TEACHER })
const otherTeacherAuth = sign({ sub: OTHER_TEACHER_ID, role: UserRole.TEACHER })
const participantAuth = sign({ sub: PARTICIPANT_ID, role: UserRole.STUDENT, examId: EXAM_ID })

const waitingExam = { id: EXAM_ID, ownerId: TEACHER_ID, status: ExamStatus.WAITING }
const section = (over: Record<string, unknown> = {}) => ({
  id: SECTION_A,
  examId: EXAM_ID,
  skill: Skill.LISTENING,
  title: 'Part 1',
  instructions: null,
  passage: null,
  position: 1,
  maxPlays: 2,
  allowSeek: false,
  media: [],
  ...over,
})

describe('Giáo viên soạn đề theo phần', () => {
  const app = createApp()

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(prisma))
    vi.mocked(prisma.exam.findUnique).mockResolvedValue(waitingExam as any)
  })

  it('Tạo phần Nghe ở cuối đề với mặc định 2 lượt nghe, không cho tua', async () => {
    vi.mocked(prisma.examSection.aggregate).mockResolvedValueOnce({ _max: { position: 1 } } as any)
    vi.mocked(prisma.examSection.create).mockResolvedValueOnce(section({ position: 2 }) as any)

    const res = await request(app)
      .post(`/api/v1/exams/${EXAM_ID}/sections`)
      .set('Authorization', teacherAuth)
      .send({ skill: 'LISTENING', title: 'Part 1' })

    expect(res.status).toBe(201)
    expect(res.body.section).toMatchObject({ id: SECTION_A, skill: 'LISTENING', audio: null, image: null })
    expect(vi.mocked(prisma.examSection.create).mock.calls[0]![0].data).toMatchObject({
      examId: EXAM_ID,
      skill: 'LISTENING',
      position: 2,
      maxPlays: 2,
      allowSeek: false,
    })
  })

  it('Không sửa được đề khi kỳ thi đã bắt đầu; giáo viên khác không có quyền', async () => {
    vi.mocked(prisma.exam.findUnique).mockResolvedValueOnce({ ...waitingExam, status: ExamStatus.ACTIVE } as any)
    const started = await request(app).post(`/api/v1/exams/${EXAM_ID}/sections`).set('Authorization', teacherAuth).send({ skill: 'READING', title: 'Đọc' })
    expect(started.status).toBe(409)
    expect(started.body.error).toBe('INVALID_EXAM_STATE')

    const other = await request(app).post(`/api/v1/exams/${EXAM_ID}/sections`).set('Authorization', otherTeacherAuth).send({ skill: 'READING', title: 'Đọc' })
    expect(other.status).toBe(403)
    expect(prisma.examSection.create).not.toHaveBeenCalled()
  })

  it('Sắp xếp phần: danh sách phải khớp đúng các phần của đề; đổi chỗ theo hai bước', async () => {
    vi.mocked(prisma.examSection.findMany).mockResolvedValueOnce([{ id: SECTION_A }, { id: SECTION_B }] as any)
    const missing = await request(app).put(`/api/v1/exams/${EXAM_ID}/sections/order`).set('Authorization', teacherAuth).send({ sectionIds: [SECTION_B] })
    expect(missing.status).toBe(400)
    expect(missing.body.error).toBe('INVALID_ORDER')

    vi.mocked(prisma.examSection.findMany).mockResolvedValueOnce([{ id: SECTION_A }, { id: SECTION_B }] as any).mockResolvedValueOnce([])
    const ok = await request(app)
      .put(`/api/v1/exams/${EXAM_ID}/sections/order`)
      .set('Authorization', teacherAuth)
      .send({ sectionIds: [SECTION_B, SECTION_A] })
    expect(ok.status).toBe(200)
    const positions = vi.mocked(prisma.examSection.update).mock.calls.map((c) => [c[0].where.id, (c[0].data as any).position])
    expect(positions).toEqual([
      [SECTION_B, -1],
      [SECTION_A, -2],
      [SECTION_B, 1],
      [SECTION_A, 2],
    ])
  })

  describe('Kiểu câu hỏi theo kỹ năng của phần', () => {
    const createQuestion = (body: object) =>
      request(app).post(`/api/v1/exams/${EXAM_ID}/questions`).set('Authorization', teacherAuth).send(body)

    beforeEach(() => {
      vi.mocked(prisma.question.aggregate).mockResolvedValue({ _max: { position: 4 } } as any)
      vi.mocked(prisma.question.create).mockResolvedValue({ id: 'q-new', options: [] } as any)
    })

    it('Câu ghi âm chỉ nằm trong phần Nói, có mặc định thời gian chuẩn bị, thời lượng và số lần ghi', async () => {
      vi.mocked(prisma.examSection.findFirst).mockResolvedValueOnce({ id: SECTION_A, skill: Skill.LISTENING } as any)
      const wrongSection = await createQuestion({ type: 'SPEAKING', prompt: 'Talk about your hobby.', sectionId: SECTION_A })
      expect(wrongSection.status).toBe(400)
      expect(wrongSection.body.error).toBe('QUESTION_TYPE_NOT_ALLOWED')

      const noSection = await createQuestion({ type: 'SPEAKING', prompt: 'Talk about your hobby.' })
      expect(noSection.status).toBe(400)
      expect(noSection.body.error).toBe('QUESTION_TYPE_NOT_ALLOWED')

      vi.mocked(prisma.examSection.findFirst).mockResolvedValueOnce({ id: SECTION_B, skill: Skill.SPEAKING } as any)
      const ok = await createQuestion({ type: 'SPEAKING', prompt: 'Talk about your hobby.', sectionId: SECTION_B, points: 2 })
      expect(ok.status).toBe(201)
      expect(vi.mocked(prisma.question.create).mock.calls[0]![0].data).toMatchObject({
        type: 'SPEAKING',
        sectionId: SECTION_B,
        position: 5,
        prepSeconds: 30,
        maxRecordSeconds: 60,
        maxAttempts: 2,
        acceptedAnswers: [],
      })
    })

    it('Câu điền từ lưu các đáp án chấp nhận; thiếu đáp án bị từ chối', async () => {
      vi.mocked(prisma.examSection.findFirst).mockResolvedValueOnce({ id: SECTION_A, skill: Skill.LISTENING } as any)
      const ok = await createQuestion({ type: 'SHORT_ANSWER', prompt: 'Where does Tom work?', sectionId: SECTION_A, acceptedAnswers: ['library', 'the library'] })
      expect(ok.status).toBe(201)
      expect(vi.mocked(prisma.question.create).mock.calls[0]![0].data).toMatchObject({ acceptedAnswers: ['library', 'the library'], options: undefined })

      const missing = await createQuestion({ type: 'SHORT_ANSWER', prompt: 'Where does Tom work?', acceptedAnswers: [] })
      expect(missing.status).toBe(400)
    })

    it('Tổng điểm các tiêu chí chấm phải bằng số điểm của câu', async () => {
      const mismatch = await createQuestion({
        type: 'ESSAY',
        prompt: 'Write a paragraph about your school.',
        points: 2,
        rubric: [
          { name: 'Ý tưởng', maxPoints: 1 },
          { name: 'Ngữ pháp', maxPoints: 0.5 },
        ],
      })
      expect(mismatch.status).toBe(400)
      expect(mismatch.body.error).toBe('VALIDATION_ERROR')

      const ok = await createQuestion({
        type: 'ESSAY',
        prompt: 'Write a paragraph about your school.',
        points: 2,
        minWords: 80,
        maxWords: 120,
        rubric: [
          { name: 'Ý tưởng', maxPoints: 1 },
          { name: 'Ngữ pháp', maxPoints: 1 },
        ],
      })
      expect(ok.status).toBe(201)
      expect(vi.mocked(prisma.question.create).mock.calls[0]![0].data).toMatchObject({ minWords: 80, maxWords: 120, rubric: expect.any(Array) })
    })
  })

  it('Không bắt đầu được kỳ thi khi phần Nghe chưa có audio hoặc phần Đọc chưa có bài đọc', async () => {
    vi.mocked(prisma.exam.findUnique).mockResolvedValueOnce({
      ...waitingExam,
      durationSeconds: 1800,
      _count: { questions: 3 },
      sections: [
        { skill: Skill.LISTENING, title: 'Nghe', passage: null, _count: { questions: 2 }, media: [] },
        { skill: Skill.READING, title: 'Đọc', passage: null, _count: { questions: 1 }, media: [] },
      ],
    } as any)

    const res = await request(app).post(`/api/v1/exams/${EXAM_ID}/start`).set('Authorization', teacherAuth)

    expect(res.status).toBe(400)
    expect(res.body.error).toBe('SECTION_INCOMPLETE')
    expect(res.body.details.problems).toHaveLength(2)
    expect(prisma.exam.update).not.toHaveBeenCalled()
  })
})

describe('Học sinh nhận đề chia phần', () => {
  const app = createApp()

  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('Có phần, học liệu và lượt nghe đã dùng; không có đáp án đúng, đáp án chấp nhận hay tiêu chí chấm', async () => {
    vi.mocked(prisma.participant.findUnique).mockResolvedValueOnce({
      id: PARTICIPANT_ID,
      examId: EXAM_ID,
      status: ParticipantStatus.IN_PROGRESS,
      exam: {
        id: EXAM_ID,
        title: 'Kiểm tra Tiếng Anh',
        status: ExamStatus.ACTIVE,
        durationSeconds: 2700,
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 600000),
        sections: [
          section({
            media: [{ id: MEDIA_ID, kind: MediaKind.SECTION_AUDIO, mimeType: 'audio/mpeg', size: 1000, durationSeconds: 95 }],
          }),
        ],
      },
      plays: [{ sectionId: SECTION_A, plays: 1 }],
    } as any)
    vi.mocked(prisma.question.findMany).mockResolvedValueOnce([
      { id: 'q-listen', type: 'SHORT_ANSWER', topic: 'Nghe', prompt: 'Where?', position: 1, points: 1, sectionId: SECTION_A, options: [] },
      { id: 'q-general', type: 'MULTIPLE_CHOICE', topic: 'Ngữ âm', prompt: 'Odd one out', position: 2, points: 1, sectionId: null, options: [] },
    ] as any)

    const res = await request(app).get(`/api/v1/exams/${EXAM_ID}/student-questions`).set('Authorization', participantAuth)

    expect(res.status).toBe(200)
    // Câu chưa xếp phần đứng trước, sau đó theo thứ tự phần
    expect(res.body.questions.map((q: any) => q.id)).toEqual(['q-general', 'q-listen'])
    expect(res.body.sections[0]).toMatchObject({ id: SECTION_A, skill: 'LISTENING', maxPlays: 2, playsUsed: 1, audio: { mediaId: MEDIA_ID } })

    const select = vi.mocked(prisma.question.findMany).mock.calls[0]![0]!.select as Record<string, any>
    expect(select['acceptedAnswers']).toBeUndefined()
    expect(select['rubric']).toBeUndefined()
    expect(select['options'].select.isCorrect).toBeUndefined()
    const body = JSON.stringify(res.body)
    expect(body).not.toContain('acceptedAnswers')
    expect(body).not.toContain('isCorrect')
    expect(body).not.toContain('rubric')
  })
})
