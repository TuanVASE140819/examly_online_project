import { randomUUID } from 'node:crypto'
import { ExamStatus, MediaKind, ParticipantStatus, Prisma, QuestionType, UserRole } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { AppError } from '../../middleware/errorHandler.js'
import { loadOwnedExam, SectionsService } from '../sections/sections.service.js'
import { QUESTION_TYPES_BY_SKILL, questionTypeLabels, skillLabels, UNSECTIONED_TYPES } from '../sections/skills.js'
import type { CreateQuestionInput, ImportQuestionsInput, UpdateQuestionInput } from './questions.schemas.js'

type QuestionInput = CreateQuestionInput | UpdateQuestionInput
type SectionRef = { id: string; skill: keyof typeof QUESTION_TYPES_BY_SKILL }

// Thứ tự hiển thị: câu chưa xếp phần trước, sau đó lần lượt từng phần; trong mỗi nhóm theo position
export function sortByDisplayOrder<T extends { sectionId?: string | null; position: number }>(questions: T[], sectionOrder: string[]) {
  const rank = new Map(sectionOrder.map((id, i) => [id, i]))
  const groupOf = (q: T) => (q.sectionId ? (rank.get(q.sectionId) ?? sectionOrder.length) : -1)
  return [...questions].sort((a, b) => groupOf(a) - groupOf(b) || a.position - b.position)
}

// Kiểu câu phải hợp với kỹ năng của phần chứa nó
function assertTypeAllowed(type: QuestionType, section: SectionRef | null) {
  const allowed = section ? QUESTION_TYPES_BY_SKILL[section.skill] : UNSECTIONED_TYPES
  if (!allowed.includes(type)) {
    throw new AppError(
      400,
      'QUESTION_TYPE_NOT_ALLOWED',
      section
        ? `Phần ${skillLabels[section.skill]} không dùng câu ${questionTypeLabels[type]}.`
        : `Câu ${questionTypeLabels[type]} phải nằm trong một phần ${type === QuestionType.SPEAKING ? 'Nói' : 'thi'}.`
    )
  }
}

async function findSectionRef(examId: string, sectionId: string | null | undefined): Promise<SectionRef | null> {
  if (!sectionId) return null
  const section = await prisma.examSection.findFirst({ where: { id: sectionId, examId }, select: { id: true, skill: true } })
  if (!section) {
    throw new AppError(404, 'SECTION_NOT_FOUND', 'Không tìm thấy phần thi trong đề này.')
  }
  return section
}

// Các cột nội dung của câu hỏi theo từng kiểu (cột không dùng được đặt về rỗng)
function contentFields(data: QuestionInput) {
  return {
    type: data.type,
    topic: data.topic,
    prompt: data.prompt,
    points: data.points,
    sectionId: data.sectionId ?? null,
    acceptedAnswers: data.type === 'SHORT_ANSWER' ? data.acceptedAnswers : [],
    minWords: data.type === 'ESSAY' ? (data.minWords ?? null) : null,
    maxWords: data.type === 'ESSAY' ? (data.maxWords ?? null) : null,
    prepSeconds: data.type === 'SPEAKING' ? data.prepSeconds : null,
    maxRecordSeconds: data.type === 'SPEAKING' ? data.maxRecordSeconds : null,
    maxAttempts: data.type === 'SPEAKING' ? data.maxAttempts : null,
    rubric: (data.type === 'ESSAY' || data.type === 'SPEAKING') && data.rubric ? data.rubric : Prisma.DbNull,
  }
}

const optionRows = (data: QuestionInput) =>
  data.type === 'MULTIPLE_CHOICE' ? data.options.map((opt, idx) => ({ text: opt.text, isCorrect: opt.isCorrect, position: opt.position ?? idx })) : []

export class QuestionsService {
  // Dành cho giáo viên: Trả về đầy đủ câu hỏi, cờ isCorrect, đáp án chấp nhận và các phần thi
  static async getQuestionsForTeacher(userId: string, role: UserRole, examId: string) {
    await loadOwnedExam({ id: userId, role }, examId)

    const [questions, sections] = await Promise.all([
      prisma.question.findMany({
        where: { examId },
        orderBy: { position: 'asc' },
        include: {
          options: {
            orderBy: { position: 'asc' },
          },
        },
      }),
      SectionsService.listForExam(examId),
    ])

    return { questions: sortByDisplayOrder(questions, sections.map((s) => s.id)), sections }
  }

  // Dành cho học sinh: Tuyệt đối KHÔNG trả về isCorrect, đáp án chấp nhận hay tiêu chí chấm
  static async getQuestionsForStudent(participantId: string, examId: string) {
    const participant = await prisma.participant.findUnique({
      where: { id: participantId },
      include: {
        exam: {
          include: {
            sections: {
              orderBy: { position: 'asc' },
              include: {
                media: {
                  where: { kind: { in: [MediaKind.SECTION_AUDIO, MediaKind.SECTION_IMAGE] } },
                  select: { id: true, kind: true, mimeType: true, size: true, durationSeconds: true },
                },
              },
            },
          },
        },
        plays: { select: { sectionId: true, plays: true } },
      },
    })

    if (!participant || participant.examId !== examId) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không thuộc kỳ thi này.')
    }

    if (participant.status !== ParticipantStatus.APPROVED && participant.status !== ParticipantStatus.IN_PROGRESS) {
      throw new AppError(403, 'NOT_APPROVED', 'Bạn chưa được duyệt để xem đề thi.')
    }

    if (participant.exam.status !== ExamStatus.ACTIVE) {
      throw new AppError(409, 'EXAM_NOT_ACTIVE', 'Kỳ thi chưa bắt đầu hoặc đã kết thúc.')
    }

    // Đổi trạng thái sang IN_PROGRESS nếu mới là APPROVED
    if (participant.status === ParticipantStatus.APPROVED) {
      await prisma.participant.update({
        where: { id: participantId },
        data: { status: ParticipantStatus.IN_PROGRESS },
      })
    }

    const questions = await prisma.question.findMany({
      where: { examId },
      orderBy: { position: 'asc' },
      select: {
        id: true,
        type: true,
        topic: true,
        prompt: true,
        position: true,
        points: true,
        sectionId: true,
        minWords: true,
        maxWords: true,
        prepSeconds: true,
        maxRecordSeconds: true,
        maxAttempts: true,
        options: {
          orderBy: { position: 'asc' },
          select: {
            id: true,
            text: true,
            position: true,
            // isCorrect bị LOẠI BỎ hoàn toàn!
          },
        },
        // acceptedAnswers và rubric không bao giờ gửi cho học sinh
      },
    })

    const sections = participant.exam.sections ?? []
    const plays = new Map((participant.plays ?? []).map((p) => [p.sectionId, p.plays]))
    const ordered = sortByDisplayOrder(questions, sections.map((s) => s.id))

    return {
      questions: ordered.map((q) => ({
        id: q.id,
        type: q.type,
        topic: q.topic,
        text: q.prompt,
        points: q.points,
        position: q.position,
        sectionId: q.sectionId ?? null,
        minWords: q.minWords ?? null,
        maxWords: q.maxWords ?? null,
        prepSeconds: q.prepSeconds ?? null,
        maxRecordSeconds: q.maxRecordSeconds ?? null,
        maxAttempts: q.maxAttempts ?? null,
        options: q.options.map((opt) => ({
          id: opt.id,
          text: opt.text,
          position: opt.position,
        })),
      })),
      sections: sections.map((s) => {
        const audio = s.media.find((m) => m.kind === MediaKind.SECTION_AUDIO)
        const image = s.media.find((m) => m.kind === MediaKind.SECTION_IMAGE)
        return {
          id: s.id,
          skill: s.skill,
          title: s.title,
          instructions: s.instructions,
          passage: s.passage,
          position: s.position,
          maxPlays: s.maxPlays,
          allowSeek: s.allowSeek,
          playsUsed: plays.get(s.id) ?? 0,
          audio: audio ? { mediaId: audio.id, mimeType: audio.mimeType, size: audio.size, durationSeconds: audio.durationSeconds } : null,
          image: image ? { mediaId: image.id, mimeType: image.mimeType } : null,
        }
      }),
      exam: {
        id: participant.exam.id,
        title: participant.exam.title,
        durationSeconds: participant.exam.durationSeconds,
        startsAt: participant.exam.startsAt,
        endsAt: participant.exam.endsAt,
      },
    }
  }

  static async createQuestion(userId: string, role: UserRole, examId: string, data: CreateQuestionInput) {
    await loadOwnedExam({ id: userId, role }, examId, true)
    const section = await findSectionRef(examId, data.sectionId)
    assertTypeAllowed(data.type, section)

    // Xác định position nếu không truyền
    let position = data.position
    if (!position) {
      const max = await prisma.question.aggregate({
        where: { examId },
        _max: { position: true },
      })
      position = (max._max.position ?? 0) + 1
    }

    const options = optionRows(data)
    const question = await prisma.question.create({
      data: {
        examId,
        ...contentFields(data),
        position,
        options: options.length ? { create: options } : undefined,
      },
      include: {
        options: { orderBy: { position: 'asc' } },
      },
    })

    return { question }
  }

  // Sửa toàn bộ nội dung một câu (đề chưa bắt đầu nên chưa có bài làm nào gắn với phương án cũ)
  static async updateQuestion(userId: string, role: UserRole, examId: string, questionId: string, data: UpdateQuestionInput) {
    await loadOwnedExam({ id: userId, role }, examId, true)
    const current = await prisma.question.findFirst({ where: { id: questionId, examId }, select: { id: true, sectionId: true } })
    if (!current) {
      throw new AppError(404, 'QUESTION_NOT_FOUND', 'Câu hỏi không thuộc kỳ thi này.')
    }
    const section = await findSectionRef(examId, data.sectionId)
    assertTypeAllowed(data.type, section)

    const question = await prisma.$transaction(async (tx) => {
      // Chuyển sang phần khác thì đưa câu xuống cuối phần mới
      let position: number | undefined
      if ((data.sectionId ?? null) !== current.sectionId) {
        const max = await tx.question.aggregate({ where: { examId }, _max: { position: true } })
        position = (max._max.position ?? 0) + 1
      }
      await tx.option.deleteMany({ where: { questionId } })
      const options = optionRows(data)
      return tx.question.update({
        where: { id: questionId },
        data: {
          ...contentFields(data),
          position,
          options: options.length ? { create: options } : undefined,
        },
        include: { options: { orderBy: { position: 'asc' } } },
      })
    })

    return { question }
  }

  // Sắp xếp lại toàn bộ câu hỏi theo danh sách id mới
  static async reorderQuestions(userId: string, role: UserRole, examId: string, questionIds: string[]) {
    await loadOwnedExam({ id: userId, role }, examId, true)
    const existing = await prisma.question.findMany({ where: { examId }, select: { id: true } })
    const unique = new Set(questionIds)
    if (unique.size !== questionIds.length || existing.length !== questionIds.length || existing.some((q) => !unique.has(q.id))) {
      throw new AppError(400, 'INVALID_ORDER', 'Danh sách câu hỏi không khớp với đề thi. Vui lòng tải lại trang.')
    }

    // Hai bước để không vướng ràng buộc duy nhất (examId, position) khi đổi chỗ
    await prisma.$transaction(async (tx) => {
      for (const [i, id] of questionIds.entries()) {
        await tx.question.update({ where: { id }, data: { position: -(i + 1) } })
      }
      for (const [i, id] of questionIds.entries()) {
        await tx.question.update({ where: { id }, data: { position: i + 1 } })
      }
    })

    return QuestionsService.getQuestionsForTeacher(userId, role, examId)
  }

  // Nhập hàng loạt câu hỏi (từ file) trong một transaction: thêm vào cuối đề hoặc thay thế toàn bộ đề
  static async importQuestions(userId: string, role: UserRole, examId: string, data: ImportQuestionsInput) {
    const exam = await prisma.exam.findUnique({ where: { id: examId } })
    if (!exam) {
      throw new AppError(404, 'EXAM_NOT_FOUND', 'Không tìm thấy kỳ thi.')
    }

    if (role !== UserRole.ADMIN && exam.ownerId !== userId) {
      throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền sửa câu hỏi của kỳ thi này.')
    }

    if (exam.status !== ExamStatus.WAITING && exam.status !== ExamStatus.DRAFT) {
      throw new AppError(409, 'INVALID_EXAM_STATE', 'Không thể nhập câu hỏi khi kỳ thi đã bắt đầu hoặc kết thúc.')
    }

    // Câu có ghi phần thi phải thuộc một phần của đề này và đúng kiểu câu của phần
    const sectionIds = Array.from(new Set(data.questions.map((q) => q.sectionId).filter((id): id is string => Boolean(id))))
    const sections = sectionIds.length
      ? await prisma.examSection.findMany({ where: { examId, id: { in: sectionIds } }, select: { id: true, skill: true } })
      : []
    const sectionById = new Map(sections.map((s) => [s.id, s]))
    data.questions.forEach((q, i) => {
      const section = q.sectionId ? sectionById.get(q.sectionId) : null
      if (q.sectionId && !section) {
        throw new AppError(404, 'SECTION_NOT_FOUND', `Câu ${i + 1}: không tìm thấy phần thi trong đề này.`)
      }
      try {
        assertTypeAllowed(q.type, section ?? null)
      } catch (err) {
        if (err instanceof AppError) err.message = `Câu ${i + 1}: ${err.message}`
        throw err
      }
    })

    const questions = await prisma.$transaction(async (tx) => {
      if (data.replace) {
        await tx.question.deleteMany({ where: { examId } })
      }

      const max = data.replace
        ? null
        : await tx.question.aggregate({
            where: { examId },
            _max: { position: true },
          })
      const startPosition = (max?._max.position ?? 0) + 1

      // Tạo sẵn id để ghi câu hỏi và phương án bằng 2 lệnh createMany thay vì hàng trăm lệnh lẻ
      const rows = data.questions.map((q, idx) => ({
        id: randomUUID(),
        examId,
        ...contentFields(q),
        position: startPosition + idx,
      }))

      await tx.question.createMany({ data: rows })
      await tx.option.createMany({
        data: data.questions.flatMap((q, idx) =>
          optionRows(q).map((opt, optIdx) => ({
            questionId: rows[idx]!.id,
            text: opt.text,
            isCorrect: opt.isCorrect,
            position: optIdx,
          }))
        ),
      })

      return tx.question.findMany({
        where: { id: { in: rows.map((r) => r.id) } },
        orderBy: { position: 'asc' },
        include: { options: { orderBy: { position: 'asc' } } },
      })
    })

    await prisma.auditLog.create({
      data: {
        examId,
        actorId: userId,
        action: 'QUESTIONS_IMPORTED',
        metadata: { count: questions.length, replace: data.replace },
      },
    })

    return { questions, imported: questions.length, replaced: data.replace }
  }

  static async deleteQuestion(userId: string, role: UserRole, examId: string, questionId: string) {
    await loadOwnedExam({ id: userId, role }, examId, true)

    // Chỉ xoá câu thuộc đúng kỳ thi trên đường dẫn
    const deleted = await prisma.question.deleteMany({
      where: { id: questionId, examId },
    })
    if (deleted.count === 0) {
      throw new AppError(404, 'QUESTION_NOT_FOUND', 'Câu hỏi không thuộc kỳ thi này.')
    }

    return { ok: true }
  }
}
