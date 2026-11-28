import { QuestionType, Skill } from '@prisma/client'

type GradedQuestion = {
  id: string
  type: QuestionType
  points: number
  // Chỉ cần các phương án đúng (isCorrect = true)
  options: { id: string }[]
  // Câu điền từ: các đáp án chấp nhận
  acceptedAnswers?: string[]
  // Phần chứa câu (để tính điểm từng kỹ năng); không có thì tính vào Kiến thức ngôn ngữ
  section?: { skill: Skill; position: number } | null
}

type GradedAnswer = {
  questionId: string
  selectedOptionId: string | null
  textAnswer?: string | null
  awardedPoints?: number | null
  // Câu Nói: có bản ghi âm hay chưa
  recording?: { id: string } | null
}

export type SkillScore = {
  skill: Skill
  earned: number
  total: number
  // Thang 10; null khi kỹ năng còn câu chờ chấm
  score: number | null
  pending: number
}

const toTen = (earned: number, total: number) => (total > 0 ? Math.round((earned / total) * 10 * 10) / 10 : 0)
const roundPoints = (value: number) => Math.round(value * 100) / 100

// Chuẩn hoá câu trả lời ngắn trước khi so khớp: Unicode NFC, nháy cong của bàn phím điện thoại thành nháy thẳng,
// gộp khoảng trắng, không phân biệt hoa thường, bỏ dấu câu ở cuối.
export function normalizeShortAnswer(value: string) {
  return value
    .normalize('NFC')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
    .replace(/[\s.,!?;:]+$/u, '')
    .trim()
}

export function isShortAnswerCorrect(answer: string | null | undefined, accepted: string[] | undefined) {
  const given = normalizeShortAnswer(answer ?? '')
  if (!given) return false
  return (accepted ?? []).some((a) => normalizeShortAnswer(a) === given)
}

// Điểm quy về thang 10 theo số điểm (points) của từng câu.
// - Trắc nghiệm và điền từ chấm tự động (giáo viên có thể ghi đè điểm câu điền từ).
// - Tự luận và Nói lấy điểm giáo viên chấm; câu bỏ trống tính 0 điểm.
// - Còn câu chờ chấm tay thì score = null.
// - skillScores chỉ có khi đề chia theo phần (có câu thuộc một phần).
export function gradeAnswers(questions: GradedQuestion[], answers: GradedAnswer[]) {
  const byQuestion = new Map(answers.map((a) => [a.questionId, a]))
  let earned = 0
  let totalPoints = 0
  let correctCount = 0
  let totalQuestions = 0
  let pendingEssays = 0

  const sectioned = questions.some((q) => q.section)
  const skills = new Map<Skill, SkillScore & { order: number }>()

  for (const q of questions) {
    totalPoints += q.points
    const answer = byQuestion.get(q.id)
    let gained = 0
    let pending = false

    if (q.type === QuestionType.ESSAY || q.type === QuestionType.SPEAKING) {
      const answered = q.type === QuestionType.ESSAY ? Boolean(answer?.textAnswer?.trim()) : Boolean(answer?.recording)
      if (answered) {
        if (answer!.awardedPoints === null || answer!.awardedPoints === undefined) pending = true
        else gained = answer!.awardedPoints
      }
    } else if (q.type === QuestionType.SHORT_ANSWER) {
      totalQuestions++
      const override = answer?.awardedPoints
      gained = override !== null && override !== undefined ? override : isShortAnswerCorrect(answer?.textAnswer, q.acceptedAnswers) ? q.points : 0
      if (gained >= q.points) correctCount++
    } else {
      totalQuestions++
      const correctOptId = q.options[0]?.id
      if (correctOptId && answer?.selectedOptionId === correctOptId) {
        correctCount++
        gained = q.points
      }
    }

    if (pending) pendingEssays++
    earned += gained

    if (sectioned) {
      const skill = q.section?.skill ?? Skill.GENERAL
      const entry = skills.get(skill) ?? { skill, earned: 0, total: 0, score: null, pending: 0, order: q.section ? q.section.position : -1 }
      entry.earned += gained
      entry.total += q.points
      if (pending) entry.pending++
      entry.order = Math.min(entry.order, q.section ? q.section.position : -1)
      skills.set(skill, entry)
    }
  }

  const score = toTen(earned, totalPoints)
  const skillScores: SkillScore[] | undefined = sectioned
    ? Array.from(skills.values())
        .sort((a, b) => a.order - b.order)
        .map(({ order: _order, ...s }) => ({
          ...s,
          earned: roundPoints(s.earned),
          total: roundPoints(s.total),
          score: s.pending > 0 ? null : toTen(s.earned, s.total),
        }))
    : undefined

  return { score: pendingEssays > 0 ? null : score, correctCount, totalQuestions, pendingEssays, skillScores }
}
