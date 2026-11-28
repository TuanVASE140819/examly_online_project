import { ExamStatus, MediaKind, ParticipantStatus, Prisma, QuestionType, Skill } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { AppError } from '../../middleware/errorHandler.js'
import { mediaStorage, sectionMediaCache } from '../../lib/storage.js'
import type { UploadedFile } from '../../lib/files.js'
import { loadOwnedExam, type Actor } from '../sections/sections.service.js'

// Mặc định khi câu Nói được tạo trước khi có cấu hình riêng
export const DEFAULT_MAX_RECORD_SECONDS = 60
export const DEFAULT_MAX_ATTEMPTS = 2

type MediaRef = { id: string; kind: MediaKind; mimeType: string }

const notFound = () => new AppError(404, 'MEDIA_NOT_FOUND', 'Không tìm thấy tệp.')

// Audio/ảnh của đề dùng chung cho cả phòng thi nên đi qua cache; bản ghi âm thì đọc thẳng
async function loadData(media: MediaRef) {
  const read = async () => {
    const row = await prisma.examMedia.findUnique({
      where: { id: media.id },
      select: { storage: true, storageKey: true, data: true },
    })
    if (!row) throw notFound()
    return mediaStorage.load(row)
  }
  return media.kind === MediaKind.RECORDING ? read() : sectionMediaCache.get(media.id, read)
}

// Thí sinh đang làm bài: kiểm tra trước khi ghi nhận lượt nghe hay nhận bản ghi âm
async function loadWorkingParticipant(participantId: string) {
  const participant = await prisma.participant.findUnique({ where: { id: participantId }, include: { exam: true } })
  if (!participant) {
    throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Không tìm thấy thí sinh.')
  }
  if (participant.status === ParticipantStatus.SUBMITTED) {
    throw new AppError(409, 'ALREADY_SUBMITTED', 'Bài thi đã được nộp. Không thể thay đổi bài làm.')
  }
  if (participant.status !== ParticipantStatus.APPROVED && participant.status !== ParticipantStatus.IN_PROGRESS) {
    throw new AppError(403, 'NOT_APPROVED', 'Thí sinh chưa được duyệt để làm bài.')
  }
  if (participant.exam.status !== ExamStatus.ACTIVE) {
    throw new AppError(409, 'EXAM_NOT_ACTIVE', 'Kỳ thi chưa bắt đầu hoặc đã kết thúc.')
  }
  if (participant.exam.endsAt && new Date() > new Date(participant.exam.endsAt)) {
    throw new AppError(409, 'EXAM_TIMEOUT', 'Thời gian làm bài đã kết thúc.')
  }
  return participant
}

const isUniqueViolation = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'

export class MediaService {
  // Giáo viên tải audio/ảnh của đề và bản ghi âm của thí sinh (để chấm)
  static async getForTeacher(actor: Actor, examId: string, mediaId: string) {
    await loadOwnedExam(actor, examId)
    const media = await prisma.examMedia.findFirst({ where: { id: mediaId, examId }, select: { id: true, kind: true, mimeType: true } })
    if (!media) throw notFound()
    return { mimeType: media.mimeType, data: await loadData(media) }
  }

  // Thí sinh tải audio/ảnh của đề khi kỳ thi đang diễn ra, và nghe lại bản ghi âm của chính mình.
  // Tệp không thuộc quyền xem trả 404 để không lộ là tệp có tồn tại.
  static async getForParticipant(participantId: string, mediaId: string) {
    const participant = await prisma.participant.findUnique({
      where: { id: participantId },
      include: { exam: { select: { status: true } } },
    })
    if (!participant) throw notFound()
    const media = await prisma.examMedia.findFirst({
      where: { id: mediaId, examId: participant.examId },
      select: { id: true, kind: true, mimeType: true, answer: { select: { participantId: true } } },
    })
    if (!media) throw notFound()
    if (media.kind === MediaKind.RECORDING && media.answer?.participantId !== participant.id) throw notFound()

    if (participant.status !== ParticipantStatus.APPROVED && participant.status !== ParticipantStatus.IN_PROGRESS) {
      throw new AppError(403, 'NOT_APPROVED', 'Bạn không còn trong giờ làm bài.')
    }
    if (participant.exam.status !== ExamStatus.ACTIVE) {
      throw new AppError(409, 'EXAM_NOT_ACTIVE', 'Kỳ thi chưa bắt đầu hoặc đã kết thúc.')
    }
    return { mimeType: media.mimeType, data: await loadData(media) }
  }

  // Dùng một lượt nghe của phần Nghe. Máy chủ là nguồn sự thật: tải lại trang không lấy lại được lượt.
  static async usePlay(participantId: string, sectionId: string) {
    const participant = await loadWorkingParticipant(participantId)
    const section = await prisma.examSection.findFirst({
      where: { id: sectionId, examId: participant.examId },
      select: { id: true, skill: true, maxPlays: true },
    })
    if (!section || section.skill !== Skill.LISTENING) {
      throw new AppError(404, 'SECTION_NOT_FOUND', 'Không tìm thấy phần Nghe trong đề này.')
    }

    const key = { participantId_sectionId: { participantId, sectionId } }
    try {
      await prisma.listeningPlay.upsert({ where: key, create: { participantId, sectionId, plays: 0 }, update: {} })
    } catch (err) {
      // Hai yêu cầu cùng tạo bản ghi đầu tiên: bản ghi đã có, đi tiếp
      if (!isUniqueViolation(err)) throw err
    }

    // Tăng lượt có điều kiện trong một câu lệnh, nên hai yêu cầu cùng lúc không thể cùng dùng lượt cuối
    const limited = section.maxPlays > 0
    const updated = await prisma.listeningPlay.updateMany({
      where: { participantId, sectionId, ...(limited ? { plays: { lt: section.maxPlays } } : {}) },
      data: { plays: { increment: 1 } },
    })
    const row = await prisma.listeningPlay.findUnique({ where: key, select: { plays: true } })
    const playsUsed = row?.plays ?? 0

    if (updated.count === 0) {
      throw new AppError(409, 'PLAYS_EXHAUSTED', 'Bạn đã dùng hết lượt nghe của phần này.')
    }

    return {
      playsUsed,
      maxPlays: section.maxPlays,
      remaining: limited ? Math.max(0, section.maxPlays - playsUsed) : null,
    }
  }

  // Nhận bản ghi âm của câu Nói. Mỗi lần gửi tính một lượt ghi; bản mới thay bản cũ.
  static async saveRecording(participantId: string, questionId: string, file: UploadedFile, durationSeconds: number | null) {
    const participant = await loadWorkingParticipant(participantId)
    const question = await prisma.question.findFirst({
      where: { id: questionId, examId: participant.examId },
      select: { id: true, type: true, maxRecordSeconds: true, maxAttempts: true },
    })
    if (!question) {
      throw new AppError(404, 'QUESTION_NOT_FOUND', 'Câu hỏi không thuộc kỳ thi này.')
    }
    if (question.type !== QuestionType.SPEAKING) {
      throw new AppError(400, 'INVALID_ANSWER', 'Câu này không nhận bản ghi âm.')
    }

    const maxSeconds = question.maxRecordSeconds ?? DEFAULT_MAX_RECORD_SECONDS
    const maxAttempts = question.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    if (durationSeconds === null) {
      throw new AppError(400, 'INVALID_DURATION', 'Thiếu thời lượng bản ghi âm.')
    }
    // Cho phép lệch 2 giây do trình duyệt dừng ghi chậm
    if (durationSeconds > maxSeconds + 2) {
      throw new AppError(400, 'RECORDING_TOO_LONG', `Bản ghi âm dài tối đa ${maxSeconds} giây.`)
    }

    const stored = await mediaStorage.save(file.data)
    const result = await prisma.$transaction(async (tx) => {
      const answer = await tx.answer.upsert({
        where: { participantId_questionId: { participantId, questionId } },
        create: { participantId, questionId },
        update: {},
        select: { id: true },
      })
      const counted = await tx.answer.updateMany({
        where: { id: answer.id, recordingAttempts: { lt: maxAttempts } },
        data: { recordingAttempts: { increment: 1 } },
      })
      if (counted.count === 0) {
        throw new AppError(409, 'ATTEMPTS_EXHAUSTED', `Bạn đã dùng hết ${maxAttempts} lần ghi âm cho câu này.`)
      }
      await tx.examMedia.deleteMany({ where: { answerId: answer.id } })
      const media = await tx.examMedia.create({
        data: {
          examId: participant.examId,
          answerId: answer.id,
          kind: MediaKind.RECORDING,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: file.size,
          durationSeconds,
          ...stored,
        },
        select: { id: true, durationSeconds: true, mimeType: true, size: true },
      })
      const current = await tx.answer.findUnique({ where: { id: answer.id }, select: { recordingAttempts: true } })
      return { media, attemptsUsed: current?.recordingAttempts ?? 1 }
    })

    if (participant.status === ParticipantStatus.APPROVED) {
      await prisma.participant.update({ where: { id: participantId }, data: { status: ParticipantStatus.IN_PROGRESS } })
    }

    return {
      recording: {
        mediaId: result.media.id,
        durationSeconds: result.media.durationSeconds,
        mimeType: result.media.mimeType,
        size: result.media.size,
        attemptsUsed: result.attemptsUsed,
        maxAttempts,
      },
    }
  }
}
