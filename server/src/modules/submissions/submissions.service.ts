import { ExamStatus, ParticipantStatus, Prisma, QuestionType, SubmitReason, UserRole } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { AppError } from '../../middleware/errorHandler.js'
import { socketEmitter } from '../../sockets/socketEmitter.js'
import { gradeAnswers, isShortAnswerCorrect } from './grading.js'
import { rubricSchema } from '../questions/questions.schemas.js'
import { sortByDisplayOrder } from '../questions/questions.service.js'
import type { GradeEssayInput, SaveAnswerInput, SubmitExamInput } from './submissions.schemas.js'

// Câu trả lời ngắn (điền từ) tối đa 300 ký tự
const MAX_SHORT_ANSWER = 300

// Dữ liệu cần để chấm: đáp án đúng, đáp án chấp nhận và kỹ năng của phần chứa câu
const gradingQuestionArgs = {
  include: {
    options: { where: { isCorrect: true } },
    section: { select: { skill: true, position: true } },
  },
} satisfies Prisma.QuestionFindManyArgs

const gradingAnswerArgs = {
  include: { recording: { select: { id: true } } },
} satisfies Prisma.AnswerFindManyArgs

const toJson = (value: unknown) => (value === undefined ? Prisma.DbNull : (value as Prisma.InputJsonValue))

// Bài nộp gửi cho thí sinh: điểm, số câu đúng và điểm từng kỹ năng chỉ có sau khi giáo viên công bố
export function toStudentSubmission<T extends { score: number | null; correctCount: number }>(submission: T | null, published: boolean) {
  if (!submission) return null
  return published
    ? { ...submission, resultsPublished: true }
    : { ...submission, score: null, correctCount: null, skillScores: null, resultsPublished: false }
}

export class SubmissionsService {
  // Lấy danh sách câu trả lời đã lưu và thông tin thời gian làm bài
  static async getCurrentSubmission(participantId: string) {
    const participant = await prisma.participant.findUnique({
      where: { id: participantId },
      include: {
        exam: true,
        submission: true,
        answers: {
          select: {
            questionId: true,
            selectedOptionId: true,
            textAnswer: true,
            savedAt: true,
            recordingAttempts: true,
            recording: { select: { id: true, durationSeconds: true, mimeType: true } },
          },
        },
        plays: { select: { sectionId: true, plays: true } },
      },
    })

    if (!participant) {
      throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Không tìm thấy thí sinh.')
    }

    let secondsRemaining = participant.exam.durationSeconds
    if (participant.exam.endsAt) {
      const ms = new Date(participant.exam.endsAt).getTime() - Date.now()
      secondsRemaining = Math.max(0, Math.floor(ms / 1000))
    }

    const answersMap: Record<string, string | null> = {}
    const textAnswers: Record<string, string> = {}
    const recordings: Record<string, { mediaId: string; durationSeconds: number | null; mimeType: string; attemptsUsed: number }> = {}
    for (const a of participant.answers) {
      answersMap[a.questionId] = a.selectedOptionId
      if (a.textAnswer) textAnswers[a.questionId] = a.textAnswer
      if (a.recording) {
        recordings[a.questionId] = {
          mediaId: a.recording.id,
          durationSeconds: a.recording.durationSeconds,
          mimeType: a.recording.mimeType,
          attemptsUsed: a.recordingAttempts,
        }
      }
    }
    // Số lượt nghe đã dùng theo từng phần Nghe
    const plays: Record<string, number> = {}
    for (const p of participant.plays ?? []) plays[p.sectionId] = p.plays

    return {
      submitted: participant.status === ParticipantStatus.SUBMITTED,
      submission: toStudentSubmission(participant.submission, Boolean(participant.exam.resultsPublished)),
      resultsPublished: Boolean(participant.exam.resultsPublished),
      answers: answersMap,
      textAnswers,
      recordings,
      plays,
      secondsRemaining,
      examStatus: participant.exam.status,
    }
  }

  // Autosave đáp án từng câu
  static async saveAnswer(participantId: string, questionId: string, data: SaveAnswerInput) {
    const participant = await prisma.participant.findUnique({
      where: { id: participantId },
      include: { exam: true },
    })

    if (!participant) {
      throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Không tìm thấy thí sinh.')
    }

    if (participant.status === ParticipantStatus.SUBMITTED) {
      throw new AppError(409, 'ALREADY_SUBMITTED', 'Bài thi đã được nộp. Không thể thay đổi đáp án.')
    }

    if (participant.status !== ParticipantStatus.APPROVED && participant.status !== ParticipantStatus.IN_PROGRESS) {
      throw new AppError(403, 'NOT_APPROVED', 'Thí sinh chưa được duyệt để làm bài.')
    }

    if (participant.exam.status !== ExamStatus.ACTIVE) {
      throw new AppError(409, 'EXAM_NOT_ACTIVE', 'Kỳ thi chưa bắt đầu hoặc đã kết thúc.')
    }

    // Kiểm tra hết giờ
    if (participant.exam.endsAt && new Date() > new Date(participant.exam.endsAt)) {
      throw new AppError(409, 'EXAM_TIMEOUT', 'Thời gian làm bài đã kết thúc.')
    }

    // Xác nhận câu hỏi thuộc về kỳ thi này
    const question = await prisma.question.findFirst({
      where: { id: questionId, examId: participant.examId },
    })

    if (!question) {
      throw new AppError(404, 'QUESTION_NOT_FOUND', 'Câu hỏi không thuộc kỳ thi này.')
    }

    if (question.type === QuestionType.SPEAKING) {
      throw new AppError(400, 'INVALID_ANSWER', 'Câu Nói được trả lời bằng bản ghi âm.')
    }
    const isText = question.type === QuestionType.ESSAY || question.type === QuestionType.SHORT_ANSWER
    if (isText ? data.textAnswer === undefined : data.selectedOptionId === undefined) {
      throw new AppError(
        400,
        'INVALID_ANSWER',
        isText ? 'Câu tự luận / điền từ cần gửi nội dung câu trả lời.' : 'Câu trắc nghiệm cần gửi phương án đã chọn.'
      )
    }
    if (question.type === QuestionType.SHORT_ANSWER && (data.textAnswer?.length ?? 0) > MAX_SHORT_ANSWER) {
      throw new AppError(400, 'ANSWER_TOO_LONG', `Câu trả lời ngắn tối đa ${MAX_SHORT_ANSWER} ký tự.`)
    }
    const answerData = isText ? { textAnswer: data.textAnswer } : { selectedOptionId: data.selectedOptionId }

    // Cập nhật trạng thái sang IN_PROGRESS nếu đang là APPROVED
    if (participant.status === ParticipantStatus.APPROVED) {
      await prisma.participant.update({
        where: { id: participantId },
        data: { status: ParticipantStatus.IN_PROGRESS },
      })
    }

    // Upsert đáp án
    const answer = await prisma.answer.upsert({
      where: {
        participantId_questionId: {
          participantId,
          questionId,
        },
      },
      update: answerData,
      create: {
        participantId,
        questionId,
        ...answerData,
      },
    })

    return {
      saved: true,
      savedAt: answer.savedAt,
    }
  }

  // Nộp bài và chấm điểm server-side trong transaction
  static async submitExam(participantId: string, data: SubmitExamInput) {
    const participant = await prisma.participant.findUnique({
      where: { id: participantId },
      include: {
        exam: true,
        submission: true,
      },
    })

    if (!participant) {
      throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Không tìm thấy thí sinh.')
    }

    // Chống nộp lặp lại (Idempotency)
    if (participant.submission) {
      return {
        submission: participant.submission,
        alreadySubmitted: true,
        resultsPublished: Boolean(participant.exam.resultsPublished),
      }
    }

    if (participant.status !== ParticipantStatus.APPROVED && participant.status !== ParticipantStatus.IN_PROGRESS) {
      throw new AppError(403, 'NOT_APPROVED', 'Thí sinh chưa được duyệt để làm bài.')
    }

    // Cho phép nộp khi kỳ thi đang diễn ra hoặc vừa kết thúc (nộp tự động khi hết giờ)
    if (participant.exam.status !== ExamStatus.ACTIVE && participant.exam.status !== ExamStatus.ENDED) {
      throw new AppError(409, 'EXAM_NOT_ACTIVE', 'Kỳ thi chưa bắt đầu.')
    }

    const examId = participant.examId

    // Thực hiện chấm điểm trong Transaction
    const result = await prisma.$transaction(async (tx) => {
      // 1. Lấy tất cả câu hỏi, đáp án đúng và kỹ năng của từng câu
      const questions = await tx.question.findMany({ where: { examId }, ...gradingQuestionArgs })

      // 2. Lấy tất cả câu trả lời của thí sinh
      const answers = await tx.answer.findMany({ where: { participantId }, ...gradingAnswerArgs })

      // 3. Tính điểm: trắc nghiệm và điền từ chấm ngay, tự luận và Nói chờ giáo viên chấm
      const { score, correctCount, totalQuestions, pendingEssays, skillScores } = gradeAnswers(questions, answers)

      // 4. Tạo bản ghi Submission
      const submission = await tx.submission.create({
        data: {
          participantId,
          examId,
          reason: data.reason === 'TIMEOUT' ? SubmitReason.TIMEOUT : SubmitReason.MANUAL,
          score,
          maxScore: 10.0,
          correctCount,
          totalQuestions,
          pendingEssays,
          skillScores: skillScores ?? undefined,
          gradedAt: pendingEssays > 0 ? null : new Date(),
        },
      })

      // 5. Cập nhật trạng thái Participant sang SUBMITTED
      await tx.participant.update({
        where: { id: participantId },
        data: { status: ParticipantStatus.SUBMITTED },
      })

      // 6. Ghi Audit Log
      await tx.auditLog.create({
        data: {
          examId,
          actorId: participantId,
          action: 'EXAM_SUBMITTED',
          metadata: { score, correctCount, totalQuestions, pendingEssays, reason: data.reason },
        },
      })

      return submission
    })

    // Thông báo realtime tới giáo viên và học sinh
    socketEmitter.participantSubmitted(examId, {
      participantId: participant.id,
      score: result.score,
      pendingEssays: result.pendingEssays,
      submittedAt: result.submittedAt.toISOString(),
    })

    return {
      submission: result,
      alreadySubmitted: false,
      resultsPublished: Boolean(participant.exam.resultsPublished),
    }
  }

  // Giáo viên xem bài làm của một thí sinh (kèm đáp án đúng) để chấm câu tự luận
  static async getParticipantSubmission(userId: string, role: UserRole, examId: string, participantId: string) {
    await assertExamOwner(userId, role, examId)

    const participant = await prisma.participant.findFirst({
      where: { id: participantId, examId },
      include: {
        submission: true,
        answers: { include: { recording: { select: { id: true, durationSeconds: true, mimeType: true } } } },
      },
    })
    if (!participant) {
      throw new AppError(404, 'PARTICIPANT_NOT_FOUND', 'Không tìm thấy thí sinh trong kỳ thi này.')
    }

    const [rawQuestions, sections] = await Promise.all([
      prisma.question.findMany({
        where: { examId },
        orderBy: { position: 'asc' },
        include: { options: { orderBy: { position: 'asc' } } },
      }),
      prisma.examSection.findMany({
        where: { examId },
        orderBy: { position: 'asc' },
        select: { id: true, skill: true, title: true, position: true },
      }),
    ])
    const questions = sortByDisplayOrder(rawQuestions, sections.map((s) => s.id))
    const answers = new Map(participant.answers.map((a) => [a.questionId, a]))

    return {
      participant: {
        id: participant.id,
        name: participant.displayName,
        className: participant.className,
        status: participant.status,
      },
      submission: participant.submission,
      sections,
      questions: questions.map((q) => {
        const answer = answers.get(q.id)
        return {
          id: q.id,
          type: q.type,
          topic: q.topic,
          prompt: q.prompt,
          points: q.points,
          position: q.position,
          sectionId: q.sectionId ?? null,
          acceptedAnswers: q.acceptedAnswers ?? [],
          minWords: q.minWords ?? null,
          maxWords: q.maxWords ?? null,
          maxRecordSeconds: q.maxRecordSeconds ?? null,
          rubric: parseRubric(q.rubric),
          options: q.options.map((o) => ({ id: o.id, text: o.text, position: o.position, isCorrect: o.isCorrect })),
          answer: answer
            ? {
                selectedOptionId: answer.selectedOptionId,
                textAnswer: answer.textAnswer,
                awardedPoints: answer.awardedPoints,
                rubricScores: Array.isArray(answer.rubricScores) ? (answer.rubricScores as number[]) : null,
                feedback: answer.feedback ?? null,
                recording: answer.recording
                  ? { mediaId: answer.recording.id, durationSeconds: answer.recording.durationSeconds, mimeType: answer.recording.mimeType }
                  : null,
                // Câu điền từ: kết quả chấm tự động (trước khi giáo viên ghi đè)
                autoCorrect: q.type === QuestionType.SHORT_ANSWER ? isShortAnswerCorrect(answer.textAnswer, q.acceptedAnswers) : null,
              }
            : null,
        }
      }),
    }
  }

  // Giáo viên chấm (hoặc chấm lại) một câu chấm tay rồi tính lại điểm bài thi.
  // Nhận câu tự luận, câu Nói và câu điền từ (ghi đè kết quả chấm tự động khi học sinh viết đúng
  // nhưng khác đáp án mẫu). Điểm nhập thẳng hoặc theo từng tiêu chí của rubric.
  static async gradeEssay(
    userId: string,
    role: UserRole,
    examId: string,
    participantId: string,
    questionId: string,
    data: GradeEssayInput
  ) {
    await assertExamOwner(userId, role, examId)

    const answer = await prisma.answer.findUnique({
      where: { participantId_questionId: { participantId, questionId } },
      include: { question: true, participant: { include: { submission: true } }, recording: { select: { id: true } } },
    })
    if (!answer || answer.question.examId !== examId || answer.participant.examId !== examId) {
      throw new AppError(404, 'ANSWER_NOT_FOUND', 'Thí sinh chưa trả lời câu hỏi này.')
    }
    const type = answer.question.type
    if (type === QuestionType.MULTIPLE_CHOICE) {
      throw new AppError(400, 'NOT_ESSAY', 'Câu trắc nghiệm đã được chấm tự động, không chấm tay được.')
    }
    if (!answer.participant.submission) {
      throw new AppError(409, 'NOT_SUBMITTED', 'Thí sinh chưa nộp bài.')
    }
    const answered = type === QuestionType.SPEAKING ? Boolean(answer.recording) : Boolean(answer.textAnswer?.trim())
    if (!answered) {
      throw new AppError(400, 'EMPTY_ANSWER', 'Câu bỏ trống được tính 0 điểm, không cần chấm.')
    }

    let rawPoints: number
    let rubricScores: number[] | null = null
    if (data.rubricScores) {
      const rubric = parseRubric(answer.question.rubric)
      if (!rubric || rubric.length !== data.rubricScores.length) {
        throw new AppError(400, 'RUBRIC_MISMATCH', 'Điểm tiêu chí không khớp với tiêu chí chấm của câu này.')
      }
      data.rubricScores.forEach((value, i) => {
        if (value > rubric[i]!.maxPoints) {
          throw new AppError(400, 'RUBRIC_MISMATCH', `Tiêu chí "${rubric[i]!.name}" tối đa ${rubric[i]!.maxPoints} điểm.`)
        }
      })
      rubricScores = data.rubricScores.map((v) => Math.round(v * 100) / 100)
      rawPoints = rubricScores.reduce((sum, v) => sum + v, 0)
    } else {
      rawPoints = data.points!
    }
    const points = Math.round(rawPoints * 100) / 100
    if (points > answer.question.points) {
      throw new AppError(400, 'POINTS_EXCEEDED', `Điểm tối đa của câu này là ${answer.question.points}.`)
    }

    // Chỉ ghi các cột thay đổi: nhập thẳng điểm thì bỏ điểm tiêu chí cũ (nếu có)
    const update: Prisma.AnswerUpdateInput = { awardedPoints: points }
    if (rubricScores) update.rubricScores = rubricScores
    else if (answer.rubricScores !== null && answer.rubricScores !== undefined) update.rubricScores = Prisma.DbNull
    if (data.feedback !== undefined) update.feedback = data.feedback || null

    const submission = await prisma.$transaction(async (tx) => {
      await tx.answer.update({ where: { id: answer.id }, data: update })

      const questions = await tx.question.findMany({ where: { examId }, ...gradingQuestionArgs })
      const answers = await tx.answer.findMany({ where: { participantId }, ...gradingAnswerArgs })
      const graded = gradeAnswers(questions, answers)

      return tx.submission.update({
        where: { participantId },
        data: {
          score: graded.score,
          correctCount: graded.correctCount,
          pendingEssays: graded.pendingEssays,
          skillScores: toJson(graded.skillScores),
          gradedAt: graded.pendingEssays > 0 ? null : new Date(),
        },
      })
    })

    await prisma.auditLog.create({
      data: {
        examId,
        actorId: userId,
        action: 'ESSAY_GRADED',
        metadata: { participantId, questionId, points, ...(rubricScores ? { rubricScores } : {}) },
      },
    })

    socketEmitter.submissionGraded(examId, {
      participantId,
      score: submission.score,
      pendingEssays: submission.pendingEssays,
    })

    return { submission, awardedPoints: points }
  }
}

// Tiêu chí chấm lưu dạng JSON; dữ liệu hỏng thì coi như không có rubric
function parseRubric(value: unknown) {
  const parsed = rubricSchema.safeParse(value)
  return parsed.success ? parsed.data : null
}

async function assertExamOwner(userId: string, role: UserRole, examId: string) {
  const exam = await prisma.exam.findUnique({ where: { id: examId }, select: { ownerId: true } })
  if (!exam) {
    throw new AppError(404, 'EXAM_NOT_FOUND', 'Không tìm thấy kỳ thi.')
  }
  if (role !== UserRole.ADMIN && exam.ownerId !== userId) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền xem hoặc chấm bài của kỳ thi này.')
  }
}
