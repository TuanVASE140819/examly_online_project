import { useEffect, useMemo, useState } from 'react'
import { Check, Plus, ShieldAlert, Wand2, X } from 'lucide-react'
import type { NewQuestionInput, QuestionType, RubricCriterion, TeacherQuestion, TeacherSection } from '../../api/types'
import {
  defaultRubric,
  QUESTION_TYPES_BY_SKILL,
  questionTypeLabels,
  rubricTotal,
  skillLabels,
  TRUE_FALSE_NOT_GIVEN,
  UNSECTIONED_TYPES,
} from '../../lib/skills'
import { formatPoints } from '../../lib/format'

const emptyOptions = () => ['', '', '', '']

const typeHints: Record<QuestionType, string> = {
  MULTIPLE_CHOICE: 'Chọn đáp án đúng bằng nút tròn bên trái. Đáp án đúng không bao giờ được gửi tới học sinh.',
  SHORT_ANSWER:
    'Học sinh gõ từ / cụm từ / câu trả lời ngắn. Máy chấm tự động: không phân biệt hoa thường, bỏ khoảng trắng thừa và dấu câu ở cuối. Ghi mỗi đáp án chấp nhận trên một dòng.',
  ESSAY: 'Học sinh tự viết bài; bạn chấm điểm sau khi học sinh nộp bài (có thể chấm theo tiêu chí).',
  SPEAKING: 'Học sinh ghi âm câu trả lời ngay trên trình duyệt; bạn nghe lại và chấm theo tiêu chí sau khi học sinh nộp bài.',
}

type RubricRow = { name: string; maxPoints: string }

const toRows = (rubric: RubricCriterion[]): RubricRow[] => rubric.map((c) => ({ name: c.name, maxPoints: String(c.maxPoints) }))
const toNumber = (value: string) => Number(value.replace(',', '.'))
const optionalInt = (value: string) => (value.trim() ? Math.round(toNumber(value)) : null)

interface Props {
  sections: TeacherSection[]
  // Có câu hỏi: sửa câu này; không có: thêm câu mới
  initial?: TeacherQuestion | null
  defaultSectionId?: string | null
  onClose: () => void
  onSave: (input: NewQuestionInput, keepOpen: boolean) => Promise<void>
}

export function QuestionFormModal({ sections, initial, defaultSectionId, onClose, onSave }: Props) {
  const editing = Boolean(initial)
  const [sectionId, setSectionId] = useState<string>(initial?.sectionId ?? defaultSectionId ?? '')
  const section = sections.find((s) => s.id === sectionId) ?? null
  const allowedTypes = section ? QUESTION_TYPES_BY_SKILL[section.skill] : UNSECTIONED_TYPES

  const [type, setType] = useState<QuestionType>(initial?.type ?? allowedTypes[0]!)
  const [topic, setTopic] = useState(initial?.topic ?? '')
  const [prompt, setPrompt] = useState(initial?.text ?? '')
  const [points, setPoints] = useState(initial ? String(initial.points) : '1')
  const [options, setOptions] = useState<string[]>(initial?.type === 'MULTIPLE_CHOICE' ? initial.options.map((o) => o.text) : emptyOptions)
  const [correct, setCorrect] = useState(initial?.type === 'MULTIPLE_CHOICE' ? Math.max(0, initial.options.findIndex((o) => o.isCorrect)) : 0)
  const [accepted, setAccepted] = useState((initial?.acceptedAnswers ?? []).join('\n'))
  const [minWords, setMinWords] = useState(initial?.minWords ? String(initial.minWords) : '')
  const [maxWords, setMaxWords] = useState(initial?.maxWords ? String(initial.maxWords) : '')
  const [prepSeconds, setPrepSeconds] = useState(String(initial?.prepSeconds ?? 30))
  const [maxRecordSeconds, setMaxRecordSeconds] = useState(String(initial?.maxRecordSeconds ?? 60))
  const [maxAttempts, setMaxAttempts] = useState(String(initial?.maxAttempts ?? 2))
  // Câu mới: mặc định chấm theo tiêu chí với câu Nói và bài viết của phần Viết
  const rubricByDefault = (t: QuestionType) => t === 'SPEAKING' || (t === 'ESSAY' && section?.skill === 'WRITING')
  const [useRubric, setUseRubric] = useState(initial ? Boolean(initial.rubric?.length) : rubricByDefault(type))
  const [rubric, setRubric] = useState<RubricRow[]>(initial?.rubric ? toRows(initial.rubric) : [])
  // Tiêu chí chưa sửa tay thì tự chia lại khi đổi số điểm
  const [rubricTouched, setRubricTouched] = useState(Boolean(initial?.rubric?.length))
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const manual = type === 'ESSAY' || type === 'SPEAKING'
  const pointValue = toNumber(points)

  // Đổi phần mà kiểu câu hiện tại không dùng được trong phần mới thì chọn kiểu đầu tiên của phần
  useEffect(() => {
    if (!allowedTypes.includes(type)) setType(allowedTypes[0]!)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sectionId])

  useEffect(() => {
    if (!editing) setUseRubric(rubricByDefault(type))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, sectionId])

  useEffect(() => {
    if (!manual || rubricTouched || !(pointValue > 0)) return
    setRubric(toRows(defaultRubric(type as 'ESSAY' | 'SPEAKING', pointValue)))
  }, [type, pointValue, manual, rubricTouched])

  const rubricSum = useMemo(() => rubricTotal(rubric.map((r) => ({ name: r.name, maxPoints: toNumber(r.maxPoints) || 0 }))), [rubric])

  const updateOption = (index: number, value: string) => setOptions((prev) => prev.map((o, i) => (i === index ? value : o)))

  const removeOption = (index: number) => {
    setOptions((prev) => prev.filter((_, i) => i !== index))
    setCorrect((c) => (c === index ? 0 : c > index ? c - 1 : c))
  }

  const editRubric = (index: number, patch: Partial<RubricRow>) => {
    setRubricTouched(true)
    setRubric((prev) => prev.map((r, i) => (i === index ? { ...r, ...patch } : r)))
  }

  const validate = (): NewQuestionInput | string => {
    if (prompt.trim().length < 2) return 'Nội dung câu hỏi tối thiểu 2 ký tự.'
    if (!(pointValue > 0 && pointValue <= 100)) return 'Số điểm phải lớn hơn 0 và không quá 100.'
    const base = {
      type,
      topic: topic.trim() || (section ? skillLabels[section.skill] : 'Tổng quát'),
      prompt: prompt.trim(),
      points: pointValue,
      sectionId: sectionId || null,
      options: [] as NewQuestionInput['options'],
    }

    if (type === 'MULTIPLE_CHOICE') {
      const texts = options.map((o) => o.trim())
      if (texts.some((t) => !t)) return 'Vui lòng nhập đầy đủ nội dung các phương án.'
      return { ...base, options: texts.map((text, i) => ({ text, isCorrect: i === correct, position: i })) }
    }

    if (type === 'SHORT_ANSWER') {
      const acceptedAnswers = Array.from(new Set(accepted.split('\n').map((a) => a.trim()).filter(Boolean)))
      if (!acceptedAnswers.length) return 'Cần ít nhất 1 đáp án chấp nhận.'
      if (acceptedAnswers.length > 10) return 'Tối đa 10 đáp án chấp nhận.'
      return { ...base, acceptedAnswers }
    }

    let criteria: RubricCriterion[] | null = null
    if (useRubric) {
      criteria = rubric.map((r) => ({ name: r.name.trim(), maxPoints: toNumber(r.maxPoints) }))
      if (!criteria.length) return 'Cần ít nhất 1 tiêu chí chấm, hoặc bỏ chọn chấm theo tiêu chí.'
      if (criteria.some((c) => !c.name || !(c.maxPoints > 0))) return 'Mỗi tiêu chí cần có tên và điểm tối đa lớn hơn 0.'
      if (Math.abs(rubricTotal(criteria) - pointValue) > 0.001) {
        return `Tổng điểm các tiêu chí (${formatPoints(rubricTotal(criteria))}) phải bằng số điểm của câu (${formatPoints(pointValue)}).`
      }
    }

    if (type === 'ESSAY') {
      const min = optionalInt(minWords)
      const max = optionalInt(maxWords)
      if ((min !== null && !(min >= 1)) || (max !== null && !(max >= 1))) return 'Số từ phải là số nguyên dương.'
      if (min && max && min > max) return 'Số từ tối đa phải lớn hơn hoặc bằng số từ tối thiểu.'
      return { ...base, minWords: min, maxWords: max, rubric: criteria }
    }

    const prep = Math.round(toNumber(prepSeconds))
    const record = Math.round(toNumber(maxRecordSeconds))
    const attempts = Math.round(toNumber(maxAttempts))
    if (!(prep >= 0 && prep <= 300)) return 'Thời gian chuẩn bị từ 0 đến 300 giây.'
    if (!(record >= 10 && record <= 300)) return 'Thời lượng ghi âm từ 10 đến 300 giây.'
    if (!(attempts >= 1 && attempts <= 5)) return 'Số lần ghi âm từ 1 đến 5.'
    return { ...base, prepSeconds: prep, maxRecordSeconds: record, maxAttempts: attempts, rubric: criteria }
  }

  const save = async (keepOpen: boolean) => {
    const input = validate()
    if (typeof input === 'string') {
      setError(input)
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave(input, keepOpen)
      if (keepOpen) {
        setPrompt('')
        setOptions(type === 'MULTIPLE_CHOICE' && options.join('|') === TRUE_FALSE_NOT_GIVEN.join('|') ? TRUE_FALSE_NOT_GIVEN : emptyOptions())
        setCorrect(0)
        setAccepted('')
      }
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <form
        className="modal question-modal"
        onSubmit={(e) => {
          e.preventDefault()
          void save(false)
        }}
      >
        <div className="modal-heading">
          <div>
            <div className="section-kicker">SOẠN ĐỀ THI</div>
            <h2>{editing ? 'Sửa câu hỏi' : 'Thêm câu hỏi'}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {sections.length > 0 && (
          <>
            <label>Thuộc phần</label>
            <select className="select-input" value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
              <option value="">Câu hỏi chung (không thuộc phần nào)</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {skillLabels[s.skill]} — {s.title}
                </option>
              ))}
            </select>
          </>
        )}

        <div className="duration-options question-type-options" role="radiogroup" aria-label="Loại câu hỏi">
          {allowedTypes.map((t) => (
            <button type="button" key={t} role="radio" aria-checked={type === t} className={type === t ? 'selected' : ''} onClick={() => setType(t)}>
              {questionTypeLabels[t]}
            </button>
          ))}
        </div>
        <p className="modal-copy">{typeHints[type]}</p>

        <div className="form-row">
          <div>
            <label>Chủ đề</label>
            <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder={`Để trống sẽ là ${section ? skillLabels[section.skill] : 'Tổng quát'}`} />
          </div>
          <div className="points-field">
            <label>Số điểm</label>
            <input type="number" min={0.25} max={100} step={0.25} value={points} onChange={(e) => setPoints(e.target.value)} />
          </div>
        </div>
        <label>Nội dung câu hỏi</label>
        <textarea autoFocus value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Nhập nội dung câu hỏi..." />

        {type === 'MULTIPLE_CHOICE' && (
          <>
            <div className="label-row">
              <label>Các phương án</label>
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  setOptions(TRUE_FALSE_NOT_GIVEN)
                  setCorrect(0)
                }}
              >
                <Wand2 size={13} /> Mẫu True / False / Not Given
              </button>
            </div>
            {options.map((option, i) => (
              <div key={i} className="option-row">
                <input
                  type="radio"
                  name="correct-option"
                  checked={correct === i}
                  onChange={() => setCorrect(i)}
                  aria-label={`Đáp án đúng là ${String.fromCharCode(65 + i)}`}
                />
                <span className="option-letter">{String.fromCharCode(65 + i)}</span>
                <input type="text" value={option} onChange={(e) => updateOption(i, e.target.value)} placeholder={`Phương án ${String.fromCharCode(65 + i)}`} />
                {options.length > 2 && (
                  <button type="button" className="icon-button small danger" title="Xóa phương án" onClick={() => removeOption(i)}>
                    <X size={15} />
                  </button>
                )}
              </div>
            ))}
            {options.length < 6 && (
              <button type="button" className="text-link" onClick={() => setOptions((prev) => [...prev, ''])}>
                <Plus size={14} /> Thêm phương án
              </button>
            )}
          </>
        )}

        {type === 'SHORT_ANSWER' && (
          <>
            <label>Đáp án chấp nhận (mỗi dòng một đáp án)</label>
            <textarea className="compact-textarea" value={accepted} onChange={(e) => setAccepted(e.target.value)} placeholder={'library\nthe library'} />
          </>
        )}

        {type === 'ESSAY' && (
          <div className="form-row">
            <div>
              <label>Số từ tối thiểu</label>
              <input type="number" min={1} value={minWords} onChange={(e) => setMinWords(e.target.value)} placeholder="Không bắt buộc" />
            </div>
            <div>
              <label>Số từ tối đa</label>
              <input type="number" min={1} value={maxWords} onChange={(e) => setMaxWords(e.target.value)} placeholder="Không bắt buộc" />
            </div>
          </div>
        )}

        {type === 'SPEAKING' && (
          <div className="form-row three">
            <div>
              <label>Chuẩn bị (giây)</label>
              <input type="number" min={0} max={300} value={prepSeconds} onChange={(e) => setPrepSeconds(e.target.value)} />
            </div>
            <div>
              <label>Ghi tối đa (giây)</label>
              <input type="number" min={10} max={300} value={maxRecordSeconds} onChange={(e) => setMaxRecordSeconds(e.target.value)} />
            </div>
            <div>
              <label>Số lần ghi</label>
              <input type="number" min={1} max={5} value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} />
            </div>
          </div>
        )}

        {manual && (
          <div className="rubric-editor">
            <label className="check-row">
              <input type="checkbox" checked={useRubric} onChange={(e) => setUseRubric(e.target.checked)} />
              Chấm theo tiêu chí
            </label>
            {useRubric && (
              <>
                {rubric.map((row, i) => (
                  <div key={i} className="rubric-row">
                    <input value={row.name} onChange={(e) => editRubric(i, { name: e.target.value })} placeholder={`Tiêu chí ${i + 1}`} />
                    <input
                      type="number"
                      min={0.25}
                      step={0.25}
                      value={row.maxPoints}
                      onChange={(e) => editRubric(i, { maxPoints: e.target.value })}
                      aria-label={`Điểm tối đa tiêu chí ${i + 1}`}
                    />
                    {rubric.length > 1 && (
                      <button
                        type="button"
                        className="icon-button small danger"
                        title="Xóa tiêu chí"
                        onClick={() => {
                          setRubricTouched(true)
                          setRubric((prev) => prev.filter((_, j) => j !== i))
                        }}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                ))}
                <div className="rubric-foot">
                  {rubric.length < 6 && (
                    <button
                      type="button"
                      className="text-link"
                      onClick={() => {
                        setRubricTouched(true)
                        setRubric((prev) => [...prev, { name: '', maxPoints: '' }])
                      }}
                    >
                      <Plus size={14} /> Thêm tiêu chí
                    </button>
                  )}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => {
                      setRubricTouched(false)
                      if (pointValue > 0) setRubric(toRows(defaultRubric(type as 'ESSAY' | 'SPEAKING', pointValue)))
                    }}
                  >
                    <Wand2 size={13} /> Dùng tiêu chí mặc định
                  </button>
                  <span className={Math.abs(rubricSum - pointValue) > 0.001 ? 'rubric-sum bad' : 'rubric-sum'}>
                    Tổng {formatPoints(rubricSum)} / {formatPoints(pointValue || 0)} điểm
                  </span>
                </div>
              </>
            )}
          </div>
        )}

        {error && (
          <div className="error-message">
            <ShieldAlert size={15} />
            {error}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="button secondary" onClick={onClose}>
            Đóng
          </button>
          {!editing && (
            <button type="button" className="button secondary" disabled={saving} onClick={() => void save(true)}>
              Lưu & thêm câu khác
            </button>
          )}
          <button type="submit" className="button primary" disabled={saving}>
            <Check size={16} /> {editing ? 'Lưu thay đổi' : 'Lưu câu hỏi'}
          </button>
        </div>
      </form>
    </div>
  )
}
