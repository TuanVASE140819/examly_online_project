import { describe, it, expect, vi, beforeEach } from 'vitest'
import request from 'supertest'
import jwt from 'jsonwebtoken'
import { ExamStatus, MediaKind, ParticipantStatus, QuestionType, UserRole } from '@prisma/client'
import { createApp } from '../src/app.js'
import { prisma } from '../src/lib/prisma.js'
import { env } from '../src/config/env.js'

vi.mock('../src/lib/prisma.js', () => ({
  prisma: {
    $transaction: vi.fn(),
    exam: { findUnique: vi.fn() },
    examMedia: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), deleteMany: vi.fn() },
    participant: { findUnique: vi.fn(), update: vi.fn() },
    question: { findFirst: vi.fn(), findMany: vi.fn() },
    answer: { upsert: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), findMany: vi.fn() },
    submission: { update: vi.fn() },
    auditLog: { create: vi.fn() },
  },
}))

const TEACHER_ID = '00000000-0000-4000-8000-000000000301'
const OTHER_TEACHER_ID = '00000000-0000-4000-8000-000000000302'
const EXAM_ID = '00000000-0000-4000-8000-0000000003e1'
const QUESTION_ID = '00000000-0000-4000-8000-0000000003b1'
const PARTICIPANT_ID = '00000000-0000-4000-8000-0000000003c1'
const OTHER_PARTICIPANT_ID = '00000000-0000-4000-8000-0000000003c2'
const ANSWER_ID = '00000000-0000-4000-8000-0000000003f1'
const MEDIA_ID = '00000000-0000-4000-8000-0000000003d1'

const sign = (payload: object) => `Bearer ${jwt.sign(payload, env.JWT_SECRET)}`
const teacherAuth = sign({ sub: TEACHER_ID, role: UserRole.TEACHER })
const otherTeacherAuth = sign({ sub: OTHER_TEACHER_ID, role: UserRole.TEACHER })
const participantAuth = sign({ sub: PARTICIPANT_ID, role: UserRole.STUDENT, examId: EXAM_ID })

// Chrome ghi WebM (EBML), Safari iOS ghi MP4 ("ftyp" ở byte 4)
const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(128, 1)])
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x1c]), Buffer.from('ftypiso5'), Buffer.alloc(128, 2)])
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 3)])

const workingParticipant = (over: Record<string, unknown> = {}) => ({
  id: PARTICIPANT_ID,
  examId: EXAM_ID,
  status: ParticipantStatus.IN_PROGRESS,
  exam: { id: EXAM_ID, status: ExamStatus.ACTIVE, endsAt: new Date(Date.now() + 600000) },
  ...over,
})

const binary = (req: request.Test) =>
  req.buffer(true).parse((res, cb) => {
    const chunks: Buffer[] = []
    res.on('data', (c: Buffer) => chunks.push(c))
    res.on('end', () => cb(null, Buffer.concat(chunks)))
  })

describe('Học sinh ghi âm câu Nói', () => {
  const app = createApp()
  const upload = (body: Buffer, duration: string | null = '42.5', questionId = QUESTION_ID) =>
    request(app)
      .put(`/api/v1/submissions/current/answers/${questionId}/recording`)
      .query(duration === null ? {} : { duration })
      .set('Authorization', participantAuth)
      .set('Content-Type', 'application/octet-stream')
      .send(body)

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(prisma))
    vi.mocked(prisma.participant.findUnique).mockResolvedValue(workingParticipant() as any)
    vi.mocked(prisma.question.findFirst).mockResolvedValue({ id: QUESTION_ID, type: QuestionType.SPEAKING, maxRecordSeconds: 60, maxAttempts: 2 } as any)
    vi.mocked(prisma.answer.upsert).mockResolvedValue({ id: ANSWER_ID } as any)
    vi.mocked(prisma.examMedia.create).mockImplementation(async (args: any) => ({
      id: MEDIA_ID,
      durationSeconds: args.data.durationSeconds,
      mimeType: args.data.mimeType,
      size: args.data.size,
    }))
  })

  it('Nhận bản ghi WebM: tính một lượt ghi, bản mới thay bản cũ', async () => {
    vi.mocked(prisma.answer.updateMany).mockResolvedValueOnce({ count: 1 })
    vi.mocked(prisma.answer.findUnique).mockResolvedValueOnce({ recordingAttempts: 1 } as any)

    const res = await upload(WEBM)

    expect(res.status).toBe(201)
    expect(res.body.recording).toMatchObject({ mediaId: MEDIA_ID, durationSeconds: 42.5, mimeType: 'audio/webm', attemptsUsed: 1, maxAttempts: 2 })
    expect(prisma.answer.updateMany).toHaveBeenCalledWith({
      where: { id: ANSWER_ID, recordingAttempts: { lt: 2 } },
      data: { recordingAttempts: { increment: 1 } },
    })
    expect(prisma.examMedia.deleteMany).toHaveBeenCalledWith({ where: { answerId: ANSWER_ID } })
    const data = vi.mocked(prisma.examMedia.create).mock.calls[0]![0].data as any
    expect(data).toMatchObject({ examId: EXAM_ID, answerId: ANSWER_ID, kind: MediaKind.RECORDING, fileName: 'ghi-am.webm' })
    expect(Buffer.compare(Buffer.from(data.data), WEBM)).toBe(0)
  })

  it('Nhận bản ghi MP4 của Safari iOS', async () => {
    vi.mocked(prisma.answer.updateMany).mockResolvedValueOnce({ count: 1 })
    vi.mocked(prisma.answer.findUnique).mockResolvedValueOnce({ recordingAttempts: 2 } as any)
    const res = await upload(MP4)
    expect(res.status).toBe(201)
    expect(res.body.recording.mimeType).toBe('audio/mp4')
  })

  it('Hết số lần ghi âm thì bị từ chối và không lưu tệp', async () => {
    vi.mocked(prisma.answer.updateMany).mockResolvedValueOnce({ count: 0 })
    const res = await upload(WEBM)
    expect(res.status).toBe(409)
    expect(res.body.error).toBe('ATTEMPTS_EXHAUSTED')
    expect(prisma.examMedia.create).not.toHaveBeenCalled()
  })

  it('Từ chối bản ghi quá dài, thiếu thời lượng, không phải âm thanh, hoặc gửi cho câu không phải câu Nói', async () => {
    const tooLong = await upload(WEBM, '75')
    expect(tooLong.status).toBe(400)
    expect(tooLong.body.error).toBe('RECORDING_TOO_LONG')

    const noDuration = await upload(WEBM, null)
    expect(noDuration.body.error).toBe('INVALID_DURATION')

    const pdf = await upload(PDF)
    expect(pdf.status).toBe(415)

    const huge = await upload(Buffer.concat([WEBM, Buffer.alloc(env.MAX_RECORDING_BYTES)]))
    expect(huge.status).toBe(413)

    vi.mocked(prisma.question.findFirst).mockResolvedValueOnce({ id: QUESTION_ID, type: QuestionType.ESSAY } as any)
    const essay = await upload(WEBM)
    expect(essay.body.error).toBe('INVALID_ANSWER')

    expect(prisma.answer.updateMany).not.toHaveBeenCalled()
  })

  it('Không nhận bản ghi sau khi đã nộp bài hoặc hết giờ', async () => {
    vi.mocked(prisma.participant.findUnique).mockResolvedValueOnce(workingParticipant({ status: ParticipantStatus.SUBMITTED }) as any)
    const submitted = await upload(WEBM)
    expect(submitted.status).toBe(409)
    expect(submitted.body.error).toBe('ALREADY_SUBMITTED')

    vi.mocked(prisma.participant.findUnique).mockResolvedValueOnce(
      workingParticipant({ exam: { id: EXAM_ID, status: ExamStatus.ACTIVE, endsAt: new Date(Date.now() - 1000) } }) as any
    )
    const late = await upload(WEBM)
    expect(late.status).toBe(409)
    expect(late.body.error).toBe('EXAM_TIMEOUT')

    expect(prisma.answer.upsert).not.toHaveBeenCalled()
  })

  it('Câu Nói không nhận câu trả lời dạng văn bản', async () => {
    const res = await request(app)
      .put(`/api/v1/submissions/current/answers/${QUESTION_ID}`)
      .set('Authorization', participantAuth)
      .send({ textAnswer: 'I like football.' })
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('INVALID_ANSWER')
  })
})

describe('Ai được nghe bản ghi âm', () => {
  const app = createApp()

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.examMedia.findUnique).mockResolvedValue({ storage: 'db', storageKey: null, data: WEBM } as any)
  })

  it('Học sinh nghe lại bản ghi của chính mình, không nghe được bản ghi của bạn khác', async () => {
    vi.mocked(prisma.participant.findUnique).mockResolvedValue({ ...workingParticipant(), exam: { status: ExamStatus.ACTIVE } } as any)
    vi.mocked(prisma.examMedia.findFirst).mockResolvedValueOnce({
      id: MEDIA_ID,
      kind: MediaKind.RECORDING,
      mimeType: 'audio/webm',
      answer: { participantId: PARTICIPANT_ID },
    } as any)
    const own = await binary(request(app).get(`/api/v1/submissions/current/media/${MEDIA_ID}`).set('Authorization', participantAuth))
    expect(own.status).toBe(200)
    expect(Buffer.compare(own.body, WEBM)).toBe(0)

    vi.mocked(prisma.examMedia.findFirst).mockResolvedValueOnce({
      id: MEDIA_ID,
      kind: MediaKind.RECORDING,
      mimeType: 'audio/webm',
      answer: { participantId: OTHER_PARTICIPANT_ID },
    } as any)
    const other = await request(app).get(`/api/v1/submissions/current/media/${MEDIA_ID}`).set('Authorization', participantAuth)
    expect(other.status).toBe(404)
    expect(other.body.error).toBe('MEDIA_NOT_FOUND')
  })

  it('Giáo viên chủ đề tải được bản ghi để chấm; giáo viên khác không tải được', async () => {
    vi.mocked(prisma.exam.findUnique).mockResolvedValue({ id: EXAM_ID, ownerId: TEACHER_ID, status: ExamStatus.ENDED } as any)
    vi.mocked(prisma.examMedia.findFirst).mockResolvedValueOnce({ id: MEDIA_ID, kind: MediaKind.RECORDING, mimeType: 'audio/webm' } as any)

    const teacher = await binary(request(app).get(`/api/v1/exams/${EXAM_ID}/media/${MEDIA_ID}`).set('Authorization', teacherAuth))
    expect(teacher.status).toBe(200)
    expect(Buffer.compare(teacher.body, WEBM)).toBe(0)

    const other = await request(app).get(`/api/v1/exams/${EXAM_ID}/media/${MEDIA_ID}`).set('Authorization', otherTeacherAuth)
    expect(other.status).toBe(403)
  })
})

describe('Giáo viên chấm câu Nói theo tiêu chí và ghi đè câu điền từ', () => {
  const app = createApp()
  const rubric = [
    { name: 'Trôi chảy', maxPoints: 2 },
    { name: 'Phát âm', maxPoints: 2 },
  ]
  const speakingAnswer = (over: Record<string, unknown> = {}) => ({
    id: ANSWER_ID,
    textAnswer: null,
    rubricScores: null,
    question: { id: QUESTION_ID, examId: EXAM_ID, type: QuestionType.SPEAKING, points: 4, rubric },
    participant: { id: PARTICIPANT_ID, examId: EXAM_ID, submission: { id: 'sub-1' } },
    recording: { id: MEDIA_ID },
    ...over,
  })
  const grade = (body: object) =>
    request(app)
      .put(`/api/v1/exams/${EXAM_ID}/participants/${PARTICIPANT_ID}/answers/${QUESTION_ID}/grade`)
      .set('Authorization', teacherAuth)
      .send(body)

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(prisma))
    vi.mocked(prisma.exam.findUnique).mockResolvedValue({ ownerId: TEACHER_ID } as any)
    vi.mocked(prisma.question.findMany).mockResolvedValue([
      { id: QUESTION_ID, type: QuestionType.SPEAKING, points: 4, options: [], section: { skill: 'SPEAKING', position: 1 } },
    ] as any)
    vi.mocked(prisma.answer.findMany).mockResolvedValue([{ questionId: QUESTION_ID, selectedOptionId: null, recording: { id: MEDIA_ID }, awardedPoints: 3.5 }] as any)
    vi.mocked(prisma.submission.update).mockResolvedValue({ id: 'sub-1', score: 8.8, pendingEssays: 0 } as any)
  })

  it('Điểm câu bằng tổng điểm các tiêu chí, kèm nhận xét; điểm kỹ năng được tính lại', async () => {
    vi.mocked(prisma.answer.findUnique).mockResolvedValueOnce(speakingAnswer() as any)

    const res = await grade({ rubricScores: [1.5, 2], feedback: 'Phát âm tốt, cần nói trôi chảy hơn.' })

    expect(res.status).toBe(200)
    expect(prisma.answer.update).toHaveBeenCalledWith({
      where: { id: ANSWER_ID },
      data: { awardedPoints: 3.5, rubricScores: [1.5, 2], feedback: 'Phát âm tốt, cần nói trôi chảy hơn.' },
    })
    expect(prisma.submission.update).toHaveBeenCalledWith({
      where: { participantId: PARTICIPANT_ID },
      data: expect.objectContaining({
        score: 8.8,
        pendingEssays: 0,
        skillScores: [{ skill: 'SPEAKING', earned: 3.5, total: 4, score: 8.8, pending: 0 }],
      }),
    })
  })

  it('Từ chối điểm tiêu chí vượt mức, sai số tiêu chí, và câu Nói không có bản ghi', async () => {
    vi.mocked(prisma.answer.findUnique).mockResolvedValueOnce(speakingAnswer() as any)
    const over = await grade({ rubricScores: [2.5, 1] })
    expect(over.body.error).toBe('RUBRIC_MISMATCH')

    vi.mocked(prisma.answer.findUnique).mockResolvedValueOnce(speakingAnswer() as any)
    const wrongLength = await grade({ rubricScores: [1] })
    expect(wrongLength.body.error).toBe('RUBRIC_MISMATCH')

    vi.mocked(prisma.answer.findUnique).mockResolvedValueOnce(speakingAnswer({ recording: null }) as any)
    const empty = await grade({ points: 2 })
    expect(empty.body.error).toBe('EMPTY_ANSWER')

    expect(prisma.answer.update).not.toHaveBeenCalled()
  })

  it('Nhập thẳng điểm sau khi đã chấm theo tiêu chí thì bỏ điểm tiêu chí cũ', async () => {
    vi.mocked(prisma.answer.findUnique).mockResolvedValueOnce(speakingAnswer({ rubricScores: [1, 1] }) as any)
    const res = await grade({ points: 3 })
    expect(res.status).toBe(200)
    expect(vi.mocked(prisma.answer.update).mock.calls[0]![0].data).toMatchObject({ awardedPoints: 3, rubricScores: expect.anything() })
  })

  it('Ghi đè điểm câu điền từ khi học sinh viết đúng nhưng khác đáp án mẫu', async () => {
    vi.mocked(prisma.answer.findUnique).mockResolvedValueOnce(
      speakingAnswer({
        textAnswer: 'at the libary',
        question: { id: QUESTION_ID, examId: EXAM_ID, type: QuestionType.SHORT_ANSWER, points: 1, rubric: null },
        recording: null,
      }) as any
    )
    const res = await grade({ points: 1 })
    expect(res.status).toBe(200)
    expect(prisma.answer.update).toHaveBeenCalledWith({ where: { id: ANSWER_ID }, data: { awardedPoints: 1 } })
  })
})
