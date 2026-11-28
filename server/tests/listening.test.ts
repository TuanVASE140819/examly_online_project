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
    exam: { findUnique: vi.fn() },
    examSection: { findFirst: vi.fn() },
    examMedia: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), delete: vi.fn() },
    participant: { findUnique: vi.fn() },
    listeningPlay: { upsert: vi.fn(), updateMany: vi.fn(), findUnique: vi.fn() },
    auditLog: { create: vi.fn() },
  },
}))

const TEACHER_ID = '00000000-0000-4000-8000-000000000201'
const EXAM_ID = '00000000-0000-4000-8000-0000000002e1'
const OTHER_EXAM_ID = '00000000-0000-4000-8000-0000000002e2'
const SECTION_ID = '00000000-0000-4000-8000-0000000002a1'
const PARTICIPANT_ID = '00000000-0000-4000-8000-0000000002c1'

const sign = (payload: object) => `Bearer ${jwt.sign(payload, env.JWT_SECRET)}`
const teacherAuth = sign({ sub: TEACHER_ID, role: UserRole.TEACHER })
const participantAuth = sign({ sub: PARTICIPANT_ID, role: UserRole.STUDENT, examId: EXAM_ID })

// Tệp MP3 có thẻ ID3, tệp M4A có hộp "ftyp" ở byte 4, tệp PDF bị đổi đuôi
const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(64, 1)])
const M4A = Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypM4A '), Buffer.alloc(64, 2)])
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(64, 3)])

const workingParticipant = (over: Record<string, unknown> = {}) => ({
  id: PARTICIPANT_ID,
  examId: EXAM_ID,
  status: ParticipantStatus.IN_PROGRESS,
  exam: { id: EXAM_ID, status: ExamStatus.ACTIVE, endsAt: new Date(Date.now() + 600000) },
  ...over,
})

describe('Giáo viên tải audio cho phần Nghe', () => {
  const app = createApp()
  const upload = (name: string, body: Buffer) =>
    request(app)
      .put(`/api/v1/exams/${EXAM_ID}/sections/${SECTION_ID}/audio`)
      .query({ name, duration: '95.4' })
      .set('Authorization', teacherAuth)
      .set('Content-Type', 'application/octet-stream')
      .send(body)

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.$transaction).mockImplementation(async (callback: any) => callback(prisma))
    vi.mocked(prisma.exam.findUnique).mockResolvedValue({ id: EXAM_ID, ownerId: TEACHER_ID, status: ExamStatus.WAITING } as any)
    vi.mocked(prisma.examSection.findFirst).mockResolvedValue({ id: SECTION_ID, examId: EXAM_ID, skill: Skill.LISTENING } as any)
    vi.mocked(prisma.examMedia.create).mockImplementation(async (args: any) => ({ id: 'media-new', ...args.data, data: undefined }))
  })

  it('Nhận MP3 và M4A (kiểm tra theo nội dung tệp), thay tệp cũ của phần', async () => {
    vi.mocked(prisma.examMedia.findFirst).mockResolvedValueOnce({ id: 'media-old' } as any)
    const mp3 = await upload('Unit 5 - Listening.mp3', MP3)
    expect(mp3.status).toBe(201)
    expect(prisma.examMedia.delete).toHaveBeenCalledWith({ where: { id: 'media-old' } })
    const data = vi.mocked(prisma.examMedia.create).mock.calls[0]![0].data as any
    expect(data).toMatchObject({
      examId: EXAM_ID,
      sectionId: SECTION_ID,
      kind: MediaKind.SECTION_AUDIO,
      fileName: 'Unit 5 - Listening.mp3',
      mimeType: 'audio/mpeg',
      durationSeconds: 95.4,
      storage: 'db',
    })
    expect(Buffer.compare(Buffer.from(data.data), MP3)).toBe(0)

    const m4a = await upload('bai-nghe.m4a', M4A)
    expect(m4a.status).toBe(201)
    expect((vi.mocked(prisma.examMedia.create).mock.calls[1]![0].data as any).mimeType).toBe('audio/mp4')
  })

  it('Từ chối tệp bị đổi đuôi, định dạng không hỗ trợ và tệp quá dung lượng', async () => {
    const renamed = await upload('bai-nghe.mp3', PDF)
    expect(renamed.status).toBe(415)
    expect(renamed.body.error).toBe('UNSUPPORTED_FILE')

    const flac = await upload('bai-nghe.flac', MP3)
    expect(flac.status).toBe(415)

    const huge = await upload('lon.mp3', Buffer.concat([MP3, Buffer.alloc(env.MAX_AUDIO_BYTES)]))
    expect(huge.status).toBe(413)
    expect(prisma.examMedia.create).not.toHaveBeenCalled()
  })

  it('Chỉ phần Nghe mới có tệp âm thanh', async () => {
    vi.mocked(prisma.examSection.findFirst).mockResolvedValueOnce({ id: SECTION_ID, examId: EXAM_ID, skill: Skill.READING } as any)
    const res = await upload('bai-nghe.mp3', MP3)
    expect(res.status).toBe(400)
    expect(res.body.error).toBe('AUDIO_NOT_ALLOWED')
  })
})

describe('Lượt nghe do máy chủ đếm', () => {
  const app = createApp()
  const play = () => request(app).post(`/api/v1/submissions/current/sections/${SECTION_ID}/plays`).set('Authorization', participantAuth)

  beforeEach(() => {
    vi.resetAllMocks()
    vi.mocked(prisma.participant.findUnique).mockResolvedValue(workingParticipant() as any)
    vi.mocked(prisma.examSection.findFirst).mockResolvedValue({ id: SECTION_ID, skill: Skill.LISTENING, maxPlays: 2 } as any)
  })

  it('Dùng một lượt: tăng có điều kiện số lượt < tối đa và trả số lượt còn lại', async () => {
    vi.mocked(prisma.listeningPlay.updateMany).mockResolvedValueOnce({ count: 1 })
    vi.mocked(prisma.listeningPlay.findUnique).mockResolvedValueOnce({ plays: 1 } as any)

    const res = await play()

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ playsUsed: 1, maxPlays: 2, remaining: 1 })
    expect(prisma.examSection.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: SECTION_ID, examId: EXAM_ID } }))
    expect(prisma.listeningPlay.updateMany).toHaveBeenCalledWith({
      where: { participantId: PARTICIPANT_ID, sectionId: SECTION_ID, plays: { lt: 2 } },
      data: { plays: { increment: 1 } },
    })
  })

  it('Hết lượt nghe thì bị từ chối (kể cả sau khi tải lại trang)', async () => {
    vi.mocked(prisma.listeningPlay.updateMany).mockResolvedValueOnce({ count: 0 })
    vi.mocked(prisma.listeningPlay.findUnique).mockResolvedValueOnce({ plays: 2 } as any)

    const res = await play()

    expect(res.status).toBe(409)
    expect(res.body.error).toBe('PLAYS_EXHAUSTED')
  })

  it('Phần không giới hạn lượt nghe thì không có điều kiện số lượt', async () => {
    vi.mocked(prisma.examSection.findFirst).mockResolvedValueOnce({ id: SECTION_ID, skill: Skill.LISTENING, maxPlays: 0 } as any)
    vi.mocked(prisma.listeningPlay.updateMany).mockResolvedValueOnce({ count: 1 })
    vi.mocked(prisma.listeningPlay.findUnique).mockResolvedValueOnce({ plays: 7 } as any)

    const res = await play()

    expect(res.body).toEqual({ playsUsed: 7, maxPlays: 0, remaining: null })
    expect(vi.mocked(prisma.listeningPlay.updateMany).mock.calls[0]![0]!.where).toEqual({ participantId: PARTICIPANT_ID, sectionId: SECTION_ID })
  })

  it('Không dùng lượt nghe được khi đã nộp bài, hết giờ, hoặc phần không phải phần Nghe', async () => {
    vi.mocked(prisma.participant.findUnique).mockResolvedValueOnce(workingParticipant({ status: ParticipantStatus.SUBMITTED }) as any)
    expect((await play()).body.error).toBe('ALREADY_SUBMITTED')

    vi.mocked(prisma.participant.findUnique).mockResolvedValueOnce(
      workingParticipant({ exam: { id: EXAM_ID, status: ExamStatus.ACTIVE, endsAt: new Date(Date.now() - 1000) } }) as any
    )
    expect((await play()).body.error).toBe('EXAM_TIMEOUT')

    vi.mocked(prisma.examSection.findFirst).mockResolvedValueOnce({ id: SECTION_ID, skill: Skill.READING, maxPlays: 0 } as any)
    expect((await play()).status).toBe(404)

    expect(prisma.listeningPlay.updateMany).not.toHaveBeenCalled()
  })
})

describe('Học sinh tải audio của đề', () => {
  const app = createApp()
  const download = (mediaId: string) =>
    request(app)
      .get(`/api/v1/submissions/current/media/${mediaId}`)
      .set('Authorization', participantAuth)
      .buffer(true)
      .parse((res, cb) => {
        const chunks: Buffer[] = []
        res.on('data', (c: Buffer) => chunks.push(c))
        res.on('end', () => cb(null, Buffer.concat(chunks)))
      })

  beforeEach(() => {
    vi.resetAllMocks()
  })

  it('Tải được khi kỳ thi đang diễn ra; cả phòng tải cùng tệp chỉ đọc database một lần', async () => {
    const mediaId = '00000000-0000-4000-8000-0000000002d1'
    vi.mocked(prisma.participant.findUnique).mockResolvedValue({ ...workingParticipant(), exam: { status: ExamStatus.ACTIVE } } as any)
    vi.mocked(prisma.examMedia.findFirst).mockResolvedValue({ id: mediaId, kind: MediaKind.SECTION_AUDIO, mimeType: 'audio/mpeg', answer: null } as any)
    vi.mocked(prisma.examMedia.findUnique).mockResolvedValue({ storage: 'db', storageKey: null, data: MP3 } as any)

    const [first, second] = await Promise.all([download(mediaId), download(mediaId)])

    expect(first.status).toBe(200)
    expect(Buffer.compare(first.body, MP3)).toBe(0)
    expect(Buffer.compare(second.body, MP3)).toBe(0)
    expect(prisma.examMedia.findUnique).toHaveBeenCalledTimes(1)
    expect(prisma.examMedia.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: mediaId, examId: EXAM_ID } }))
  })

  it('Không tải được khi kỳ thi chưa bắt đầu, hoặc tệp của kỳ thi khác', async () => {
    const mediaId = '00000000-0000-4000-8000-0000000002d2'
    vi.mocked(prisma.participant.findUnique).mockResolvedValue({ ...workingParticipant({ status: ParticipantStatus.APPROVED }), exam: { status: ExamStatus.WAITING } } as any)
    vi.mocked(prisma.examMedia.findFirst).mockResolvedValueOnce({ id: mediaId, kind: MediaKind.SECTION_AUDIO, mimeType: 'audio/mpeg', answer: null } as any)
    const early = await download(mediaId)
    expect(early.status).toBe(409)

    // Tệp của kỳ thi khác không khớp điều kiện examId nên không tìm thấy
    vi.mocked(prisma.examMedia.findFirst).mockResolvedValueOnce(null)
    const foreign = await download(mediaId)
    expect(foreign.status).toBe(404)
    expect(vi.mocked(prisma.examMedia.findFirst).mock.calls[1]![0]!.where).toEqual({ id: mediaId, examId: EXAM_ID })
    expect(EXAM_ID).not.toBe(OTHER_EXAM_ID)
    expect(prisma.examMedia.findUnique).not.toHaveBeenCalled()
  })
})
