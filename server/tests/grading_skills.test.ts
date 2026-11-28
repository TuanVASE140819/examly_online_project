import { describe, it, expect } from 'vitest'
import { QuestionType, Skill } from '@prisma/client'
import { gradeAnswers, isShortAnswerCorrect, normalizeShortAnswer } from '../src/modules/submissions/grading.js'
import { sectionProblems } from '../src/modules/exams/exams.service.js'

describe('Chấm câu điền từ (trả lời ngắn)', () => {
  it('Chuẩn hoá: nháy cong của bàn phím điện thoại, khoảng trắng thừa, chữ hoa, dấu câu cuối', () => {
    expect(normalizeShortAnswer('  Don’t   WORRY. ')).toBe("don't worry")
    expect(normalizeShortAnswer('went!?')).toBe('went')
    expect(normalizeShortAnswer('   ')).toBe('')
  })

  it('Khớp một trong các đáp án chấp nhận; bỏ trống hay sai chính tả là sai', () => {
    expect(isShortAnswerCorrect('HANOI', ['Hanoi', 'Ha Noi'])).toBe(true)
    expect(isShortAnswerCorrect(' ha   noi. ', ['Hanoi', 'Ha Noi'])).toBe(true)
    expect(isShortAnswerCorrect('Ha Nội', ['Hanoi', 'Ha Noi'])).toBe(false)
    expect(isShortAnswerCorrect('', ['x'])).toBe(false)
    expect(isShortAnswerCorrect(null, ['x'])).toBe(false)
    expect(isShortAnswerCorrect('If I were you, I would study harder.', ['If I were you I would study harder'])).toBe(false)
    expect(isShortAnswerCorrect('if I were you, I would study harder', ['If I were you, I would study harder.'])).toBe(true)
  })
})

describe('Điểm theo kỹ năng của đề chia phần', () => {
  const listening = { skill: Skill.LISTENING, position: 1 }
  const reading = { skill: Skill.READING, position: 2 }
  const writing = { skill: Skill.WRITING, position: 3 }
  const speaking = { skill: Skill.SPEAKING, position: 4 }

  // Tổng 7 điểm: kiến thức chung 1, nghe 1, đọc 1, viết 2, nói 2
  const questions = [
    { id: 'g1', type: QuestionType.MULTIPLE_CHOICE, points: 1, options: [{ id: 'g1-ok' }], section: null },
    { id: 'l1', type: QuestionType.SHORT_ANSWER, points: 1, options: [], acceptedAnswers: ['library'], section: listening },
    { id: 'r1', type: QuestionType.MULTIPLE_CHOICE, points: 1, options: [{ id: 'r1-ok' }], section: reading },
    { id: 'w1', type: QuestionType.ESSAY, points: 2, options: [], section: writing },
    { id: 's1', type: QuestionType.SPEAKING, points: 2, options: [], section: speaking },
  ]

  const baseAnswers = () => [
    { questionId: 'g1', selectedOptionId: 'g1-ok' },
    { questionId: 'l1', selectedOptionId: null, textAnswer: 'The Library.' },
    { questionId: 'r1', selectedOptionId: 'r1-wrong' },
    { questionId: 'w1', selectedOptionId: null, textAnswer: 'My essay', awardedPoints: null as number | null },
    { questionId: 's1', selectedOptionId: null, recording: { id: 'rec-1' }, awardedPoints: null as number | null },
  ]

  it('Câu Viết và Nói chờ chấm: chưa có điểm tổng, kỹ năng còn chờ chấm cũng chưa có điểm', () => {
    const result = gradeAnswers(questions, baseAnswers())
    expect(result.score).toBeNull()
    expect(result.pendingEssays).toBe(2)
    // Câu tự chấm: g1 đúng, l1 sai vì "The Library" khác "library", r1 sai
    expect(result.correctCount).toBe(1)
    expect(result.totalQuestions).toBe(3)
    expect(result.skillScores).toEqual([
      { skill: Skill.GENERAL, earned: 1, total: 1, score: 10, pending: 0 },
      { skill: Skill.LISTENING, earned: 0, total: 1, score: 0, pending: 0 },
      { skill: Skill.READING, earned: 0, total: 1, score: 0, pending: 0 },
      { skill: Skill.WRITING, earned: 0, total: 2, score: null, pending: 1 },
      { skill: Skill.SPEAKING, earned: 0, total: 2, score: null, pending: 1 },
    ])
  })

  it('Chấm xong tất cả: điểm tổng thang 10 và điểm từng kỹ năng thang 10', () => {
    const answers = baseAnswers()
    answers[1]!.textAnswer = 'library'
    answers[3]!.awardedPoints = 1.5
    answers[4]!.awardedPoints = 2
    const result = gradeAnswers(questions, answers)
    // (1 + 1 + 0 + 1.5 + 2) / 7 * 10 = 7.857 -> 7.9
    expect(result.score).toBe(7.9)
    expect(result.pendingEssays).toBe(0)
    expect(result.correctCount).toBe(2)
    expect(result.skillScores?.map((s) => [s.skill, s.score])).toEqual([
      [Skill.GENERAL, 10],
      [Skill.LISTENING, 10],
      [Skill.READING, 0],
      [Skill.WRITING, 7.5],
      [Skill.SPEAKING, 10],
    ])
  })

  it('Câu Nói không có bản ghi âm tính 0 điểm, không phải chờ chấm', () => {
    const answers = baseAnswers().filter((a) => a.questionId !== 's1')
    answers[3]!.awardedPoints = 2
    const result = gradeAnswers(questions, answers)
    expect(result.pendingEssays).toBe(0)
    expect(result.skillScores?.find((s) => s.skill === Skill.SPEAKING)).toEqual({ skill: Skill.SPEAKING, earned: 0, total: 2, score: 0, pending: 0 })
  })

  it('Giáo viên ghi đè điểm câu điền từ: dùng điểm của giáo viên thay cho kết quả chấm tự động', () => {
    const answers = baseAnswers()
    ;(answers[1] as { awardedPoints?: number }).awardedPoints = 1
    answers[3]!.awardedPoints = 0
    answers[4]!.awardedPoints = 0
    const result = gradeAnswers(questions, answers)
    expect(result.correctCount).toBe(2)
    expect(result.skillScores?.find((s) => s.skill === Skill.LISTENING)?.score).toBe(10)
  })

  it('Đề không chia phần thì không có điểm kỹ năng (giữ nguyên kết quả như trước)', () => {
    const plain = questions.map((q) => ({ ...q, section: null }))
    expect(gradeAnswers(plain, baseAnswers()).skillScores).toBeUndefined()
  })
})

describe('Kiểm tra đề chia phần trước khi bắt đầu thi', () => {
  it('Phần trống, phần Nghe thiếu audio và phần Đọc thiếu bài đọc đều bị báo', () => {
    const problems = sectionProblems([
      { skill: Skill.LISTENING, title: 'Part 1', passage: null, _count: { questions: 2 }, media: [] },
      { skill: Skill.READING, title: 'Part 2', passage: '  ', _count: { questions: 3 }, media: [] },
      { skill: Skill.WRITING, title: 'Part 3', passage: null, _count: { questions: 0 }, media: [] },
    ])
    expect(problems).toEqual(['Phần "Part 1" chưa có tệp âm thanh.', 'Phần "Part 2" chưa có bài đọc.', 'Phần "Part 3" chưa có câu hỏi.'])
  })

  it('Phần đủ học liệu thì hợp lệ; phần Đọc chỉ có ảnh (biển báo, thông báo) cũng được', () => {
    expect(
      sectionProblems([
        { skill: Skill.LISTENING, title: 'Nghe', passage: null, _count: { questions: 2 }, media: [{ kind: 'SECTION_AUDIO' }] },
        { skill: Skill.READING, title: 'Đọc', passage: null, _count: { questions: 1 }, media: [{ kind: 'SECTION_IMAGE' }] },
      ])
    ).toEqual([])
  })
})
