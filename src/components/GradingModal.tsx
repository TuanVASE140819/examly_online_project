import { useEffect, useState } from 'react'
import { CheckCircle2, PenLine, ShieldAlert, X, XCircle } from 'lucide-react'
import { api } from '../api/client'
import type { GradeInput, GradingQuestion, ParticipantSubmissionDetail, Student, SubmissionResult } from '../api/types'
import { formatPoints, formatScore } from '../lib/format'
import { teacherMediaUrl } from '../lib/examMedia'
import { countWords, formatClock, questionTypeLabels } from '../lib/skills'
import { SkillChip, SkillScores } from './skills/SkillBits'

interface Props {
  examId: string
  student: Student
  notify: (message: string) => void
  onClose: () => void
  onGraded: (participantId: string, submission: SubmissionResult) => void
}

const toNumber = (value: string) => Number(value.replace(',', '.'))

// Giáo viên xem bài làm của một thí sinh: trắc nghiệm và điền từ đã chấm tự động,
// tự luận và Nói chấm tay (nhập điểm hoặc theo tiêu chí), điền từ có thể ghi đè điểm.
export function GradingModal({ examId, student, notify, onClose, onGraded }: Props) {
  const [detail, setDetail] = useState<ParticipantSubmissionDetail | null>(null)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    api
      .getParticipantSubmission(examId, student.id)
      .then(setDetail)
      .catch((err) => setError(err.message))
  }, [examId, student.id])

  const saveGrade = async (question: GradingQuestion, index: number, input: GradeInput) => {
    setSavingId(question.id)
    try {
      const submission = await api.gradeEssay(examId, student.id, question.id, input)
      const awarded = input.rubricScores ? input.rubricScores.reduce((sum, v) => sum + v, 0) : input.points!
      setDetail(
        (prev) =>
          prev && {
            ...prev,
            submission,
            questions: prev.questions.map((q) =>
              q.id === question.id && q.answer
                ? {
                    ...q,
                    answer: {
                      ...q.answer,
                      awardedPoints: Math.round(awarded * 100) / 100,
                      rubricScores: input.rubricScores ?? null,
                      feedback: input.feedback === undefined ? q.answer.feedback : input.feedback || null,
                    },
                  }
                : q
            ),
          }
      )
      onGraded(student.id, submission)
      notify(
        submission.pendingEssays
          ? `Đã lưu điểm câu ${index + 1}. Còn ${submission.pendingEssays} câu chờ chấm.`
          : `Đã chấm xong bài của ${student.name}: ${formatScore(submission.score)}/10.`
      )
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setSavingId(null)
    }
  }

  const submission = detail?.submission
  const sectionOf = (q: GradingQuestion) => detail?.sections.find((s) => s.id === q.sectionId) ?? null

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal grading-modal">
        <div className="modal-heading">
          <div>
            <div className="section-kicker">BÀI LÀM CỦA THÍ SINH</div>
            <h2>{student.name}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <p className="modal-copy">
          Lớp {student.className}
          {submission &&
            (submission.pendingEssays
              ? ` • Còn ${submission.pendingEssays} câu chờ chấm tay — điểm tổng sẽ có khi chấm xong.`
              : ` • Điểm chính thức: ${formatScore(submission.score)}/10.`)}
        </p>
        {submission?.skillScores && submission.skillScores.length > 0 && <SkillScores scores={submission.skillScores} />}

        {error && (
          <div className="error-message">
            <ShieldAlert size={15} />
            {error}
          </div>
        )}
        {!detail && !error && <span className="loading-state">Đang tải bài làm...</span>}

        {detail && (
          <ol className="question-list">
            {detail.questions.map((q, i) => {
              const section = sectionOf(q)
              const startsSection = section && detail.questions[i - 1]?.sectionId !== q.sectionId
              return (
                <li key={q.id} className="question-item">
                  {startsSection && (
                    <div className="grading-section-title">
                      <SkillChip skill={section.skill} /> {section.title}
                    </div>
                  )}
                  <div className="question-item-head">
                    <span className="question-number">CÂU {i + 1}</span>
                    {q.type !== 'MULTIPLE_CHOICE' && <span className="type-chip">{questionTypeLabels[q.type]}</span>}
                    <span className="points-chip">{formatPoints(q.points)} điểm</span>
                  </div>
                  <p>{q.text}</p>
                  {q.type === 'MULTIPLE_CHOICE' && <ChoiceReview question={q} />}
                  {q.type === 'SHORT_ANSWER' && (
                    <ShortAnswerReview question={q} saving={savingId === q.id} onSave={(input) => void saveGrade(q, i, input)} />
                  )}
                  {q.type === 'ESSAY' &&
                    (q.answer?.textAnswer?.trim() ? (
                      <>
                        <div className="essay-answer">{q.answer.textAnswer}</div>
                        <p className="word-info">
                          {countWords(q.answer.textAnswer)} từ
                          {q.minWords || q.maxWords ? ` (yêu cầu ${q.minWords ?? '…'}–${q.maxWords ?? '…'} từ)` : ''}
                        </p>
                        <ManualGrader question={q} saving={savingId === q.id} onSave={(input) => void saveGrade(q, i, input)} />
                      </>
                    ) : (
                      <p className="essay-note">Học sinh bỏ trống câu này (0 điểm).</p>
                    ))}
                  {q.type === 'SPEAKING' &&
                    (q.answer?.recording ? (
                      <>
                        <RecordingPlayer examId={examId} recording={q.answer.recording} />
                        <ManualGrader question={q} saving={savingId === q.id} onSave={(input) => void saveGrade(q, i, input)} />
                      </>
                    ) : (
                      <p className="essay-note">Học sinh không có bản ghi âm cho câu này (0 điểm).</p>
                    ))}
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </div>
  )
}

function ChoiceReview({ question }: { question: GradingQuestion }) {
  return (
    <>
      <ul className="question-options">
        {question.options.map((o, j) => {
          const chosen = question.answer?.selectedOptionId === o.id
          return (
            <li key={o.id} className={`${o.isCorrect ? 'correct' : ''} ${chosen && !o.isCorrect ? 'wrong' : ''}`}>
              <span className="option-letter">{String.fromCharCode(65 + j)}</span>
              <span>
                {o.text}
                {chosen && <em className="chosen-label"> — học sinh chọn</em>}
              </span>
              {o.isCorrect ? <CheckCircle2 size={15} /> : chosen && <XCircle size={15} />}
            </li>
          )
        })}
      </ul>
      {!question.answer?.selectedOptionId && <p className="essay-note">Học sinh bỏ trống câu này.</p>}
    </>
  )
}

// Câu điền từ: máy chấm theo đáp án chấp nhận; giáo viên ghi đè được khi học sinh viết đúng nhưng khác đáp án mẫu
function ShortAnswerReview({ question, saving, onSave }: { question: GradingQuestion; saving: boolean; onSave: (input: GradeInput) => void }) {
  const answer = question.answer
  const text = answer?.textAnswer?.trim()
  const overridden = answer?.awardedPoints !== null && answer?.awardedPoints !== undefined
  const current = overridden ? answer!.awardedPoints! : answer?.autoCorrect ? question.points : 0
  const [draft, setDraft] = useState(String(current))

  return (
    <div className="short-review">
      <div className={`short-answer ${answer?.autoCorrect ? 'right' : 'wrong'}`}>
        {text ? (
          <>
            {answer?.autoCorrect ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
            <span>{text}</span>
          </>
        ) : (
          <span className="muted">Học sinh bỏ trống (0 điểm)</span>
        )}
      </div>
      <div className="accepted-answers">
        <span>Đáp án chấp nhận:</span>
        {question.acceptedAnswers.map((a) => (
          <code key={a}>{a}</code>
        ))}
      </div>
      {text && (
        <form
          className="grade-row"
          onSubmit={(e) => {
            e.preventDefault()
            const points = toNumber(draft)
            if (!(points >= 0 && points <= question.points)) return
            onSave({ points })
          }}
        >
          <label>Điểm</label>
          <input type="number" min={0} max={question.points} step={0.25} value={draft} onChange={(e) => setDraft(e.target.value)} />
          <span>/ {formatPoints(question.points)}</span>
          <button type="submit" className="button secondary small-button" disabled={saving}>
            <PenLine size={14} /> {saving ? 'Đang lưu...' : 'Ghi đè điểm'}
          </button>
          <span className={`grade-status ${overridden ? 'graded' : ''}`}>{overridden ? 'Giáo viên chấm lại' : 'Máy chấm'}</span>
        </form>
      )}
    </div>
  )
}

// Chấm tay câu tự luận / Nói: theo tiêu chí (nếu câu có rubric) hoặc nhập thẳng điểm; kèm nhận xét
function ManualGrader({ question, saving, onSave }: { question: GradingQuestion; saving: boolean; onSave: (input: GradeInput) => void }) {
  const answer = question.answer
  const rubric = question.rubric
  const graded = answer?.awardedPoints !== null && answer?.awardedPoints !== undefined
  const [scores, setScores] = useState<string[]>(() => (rubric ? rubric.map((_, i) => (answer?.rubricScores?.[i] !== undefined ? String(answer.rubricScores[i]) : '')) : []))
  const [points, setPoints] = useState(graded ? String(answer!.awardedPoints) : '')
  const [feedback, setFeedback] = useState(answer?.feedback ?? '')
  const [problem, setProblem] = useState('')

  const rubricTotal = scores.reduce((sum, v) => sum + (toNumber(v) || 0), 0)

  const submit = () => {
    setProblem('')
    if (rubric) {
      const values = scores.map(toNumber)
      const bad = values.findIndex((v, i) => !(v >= 0 && v <= rubric[i]!.maxPoints) || scores[i] === '')
      if (bad >= 0) {
        setProblem(`Điểm tiêu chí "${rubric[bad]!.name}" phải từ 0 đến ${formatPoints(rubric[bad]!.maxPoints)}.`)
        return
      }
      onSave({ rubricScores: values, feedback: feedback.trim() || null })
      return
    }
    const value = toNumber(points)
    if (points === '' || !(value >= 0 && value <= question.points)) {
      setProblem(`Điểm phải từ 0 đến ${formatPoints(question.points)}.`)
      return
    }
    onSave({ points: value, feedback: feedback.trim() || null })
  }

  return (
    <form
      className="manual-grader"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      {rubric ? (
        <div className="rubric-grid">
          {rubric.map((c, i) => (
            <label key={c.name} className="rubric-score">
              <span>{c.name}</span>
              <input
                type="number"
                min={0}
                max={c.maxPoints}
                step={0.25}
                value={scores[i] ?? ''}
                onChange={(e) => setScores((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))}
              />
              <small>/ {formatPoints(c.maxPoints)}</small>
            </label>
          ))}
          <div className="rubric-total">
            Tổng <b>{formatPoints(rubricTotal)}</b> / {formatPoints(question.points)}
          </div>
        </div>
      ) : (
        <div className="grade-row">
          <label>Điểm</label>
          <input type="number" min={0} max={question.points} step={0.25} value={points} onChange={(e) => setPoints(e.target.value)} />
          <span>/ {formatPoints(question.points)}</span>
        </div>
      )}
      <textarea className="feedback-input" value={feedback} onChange={(e) => setFeedback(e.target.value)} placeholder="Nhận xét cho học sinh (không bắt buộc)" maxLength={2000} />
      {problem && <p className="speaking-error">{problem}</p>}
      <div className="grade-row">
        <button type="submit" className="button primary small-button" disabled={saving}>
          <PenLine size={14} /> {saving ? 'Đang lưu...' : graded ? 'Cập nhật điểm' : 'Lưu điểm'}
        </button>
        <span className={`grade-status ${graded ? 'graded' : ''}`}>{graded ? `Đã chấm ${formatPoints(answer!.awardedPoints!)} điểm` : 'Chưa chấm'}</span>
      </div>
    </form>
  )
}

function RecordingPlayer({ examId, recording }: { examId: string; recording: NonNullable<NonNullable<GradingQuestion['answer']>['recording']> }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState('')

  useEffect(() => {
    let cancelled = false
    teacherMediaUrl(examId, recording.mediaId, recording.mimeType)
      .then((u) => !cancelled && setUrl(u))
      .catch((err: Error) => !cancelled && setFailed(err.message))
    return () => {
      cancelled = true
    }
  }, [examId, recording.mediaId, recording.mimeType])

  return (
    <div className="recording-review">
      <span>Bản ghi âm{recording.durationSeconds ? ` • ${formatClock(recording.durationSeconds)}` : ''}</span>
      {failed ? <p className="speaking-error">{failed}</p> : url ? <audio src={url} controls preload="metadata" /> : <small>Đang tải bản ghi...</small>}
    </div>
  )
}
