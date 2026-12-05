import { useState } from 'react'
import { ArrowDown, ArrowUp, CheckCircle2, Eye, FileUp, Layers, ListChecks, Mic, PenLine, Plus, Trash2 } from 'lucide-react'
import { api } from '../../api/client'
import type { NewQuestionInput, Room, SectionInput, TeacherExamContent, TeacherQuestion, TeacherSection } from '../../api/types'
import { EmptyState } from '../common'
import { formatPoints } from '../../lib/format'
import { countWords, formatClock, questionTypeLabels, skillLabels } from '../../lib/skills'
import { ImportQuestionsModal } from '../ImportQuestionsModal'
import { ExamPreview } from './ExamPreview'
import { MediaUploader } from './MediaUploader'
import { QuestionFormModal } from './QuestionFormModal'
import { SectionFormModal } from './SectionFormModal'
import { ReadingPassage, SkillChip } from './SkillBits'

// Ví dụ: "8 câu trắc nghiệm • 2 câu tự luận • tổng 12 điểm, quy về thang 10"
function questionSummary(questions: TeacherQuestion[]) {
  const total = questions.reduce((sum, q) => sum + q.points, 0)
  const counts = (['MULTIPLE_CHOICE', 'SHORT_ANSWER', 'ESSAY', 'SPEAKING'] as const)
    .map((type) => [type, questions.filter((q) => q.type === type).length] as const)
    .filter(([, n]) => n > 0)
    .map(([type, n]) => `${n} câu ${questionTypeLabels[type].toLowerCase()}`)
  return `${counts.join(' • ')} • tổng ${formatPoints(total)} điểm, quy về thang 10.`
}

interface Props {
  room: Room
  editable: boolean
  questions: TeacherQuestion[]
  sections: TeacherSection[]
  onContent: (content: Partial<TeacherExamContent>) => void
  onImport: () => void
  notify: (message: string) => void
}

type QuestionForm = { initial: TeacherQuestion | null; sectionId: string | null }

// Khu soạn đề của giáo viên: câu hỏi chung và các phần Nghe / Đọc / Viết / Nói / Kiến thức ngôn ngữ
export function ExamContentPanel({ room, editable, questions, sections, onContent, onImport, notify }: Props) {
  const [questionForm, setQuestionForm] = useState<QuestionForm | null>(null)
  const [sectionForm, setSectionForm] = useState<{ initial: TeacherSection | null } | null>(null)
  const [sectionImport, setSectionImport] = useState<TeacherSection | null>(null)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)

  const numberOf = new Map(questions.map((q, i) => [q.id, i + 1]))
  const unsectioned = questions.filter((q) => !q.sectionId)

  // Sau thao tác đổi cấu trúc đề thì tải lại để có đúng thứ tự hiển thị từ máy chủ
  const reload = async () => onContent(await api.getTeacherQuestions(room.id))

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const saveQuestion = async (input: NewQuestionInput, keepOpen: boolean) => {
    if (questionForm?.initial) {
      await api.updateQuestion(room.id, questionForm.initial.id, input)
      notify('Đã lưu thay đổi của câu hỏi.')
    } else {
      await api.createQuestion(room.id, input)
      notify('Đã lưu câu hỏi vào đề thi.')
    }
    await reload()
    if (!keepOpen) setQuestionForm(null)
  }

  const removeQuestion = (q: TeacherQuestion) =>
    window.confirm(`Xóa câu hỏi "${q.text}"?`) &&
    run(async () => {
      await api.deleteQuestion(room.id, q.id)
      await reload()
      notify('Đã xóa câu hỏi.')
    })

  // Đổi chỗ với câu liền kề trong cùng nhóm (cùng phần)
  const moveQuestion = (q: TeacherQuestion, dir: -1 | 1) => {
    const group = questions.filter((x) => (x.sectionId ?? null) === (q.sectionId ?? null))
    const at = group.findIndex((x) => x.id === q.id)
    const other = group[at + dir]
    if (!other) return
    const order = questions.map((x) => (x.id === q.id ? other.id : x.id === other.id ? q.id : x.id))
    void run(async () => onContent(await api.reorderQuestions(room.id, order)))
  }

  const saveSection = async (input: SectionInput) => {
    if (sectionForm?.initial) {
      const updated = await api.updateSection(room.id, sectionForm.initial.id, input)
      onContent({ sections: sections.map((s) => (s.id === updated.id ? updated : s)) })
      notify('Đã lưu phần thi.')
    } else {
      const created = await api.createSection(room.id, input)
      onContent({ sections: [...sections, created] })
      notify(`Đã tạo phần ${skillLabels[created.skill]}. Thêm câu hỏi vào phần này nhé.`)
    }
    setSectionForm(null)
  }

  const removeSection = (s: TeacherSection) => {
    const count = questions.filter((q) => q.sectionId === s.id).length
    if (!window.confirm(`Xóa phần "${s.title}"${count ? ` cùng ${count} câu hỏi và tệp đính kèm của phần` : ''}?`)) return
    void run(async () => {
      await api.deleteSection(room.id, s.id)
      await reload()
      notify('Đã xóa phần thi.')
    })
  }

  const moveSection = (s: TeacherSection, dir: -1 | 1) => {
    const at = sections.findIndex((x) => x.id === s.id)
    const other = sections[at + dir]
    if (!other) return
    const order = sections.map((x) => (x.id === s.id ? other.id : x.id === other.id ? s.id : x.id))
    void run(async () => {
      await api.reorderSections(room.id, order)
      await reload()
    })
  }

  const updateSectionMedia = (sectionId: string, kind: 'audio' | 'image', media: TeacherSection['audio']) =>
    onContent({ sections: sections.map((s) => (s.id === sectionId ? { ...s, [kind]: media } : s)) })

  const renderQuestion = (q: TeacherQuestion, group: TeacherQuestion[]) => {
    const at = group.findIndex((x) => x.id === q.id)
    return (
      <li key={q.id} className="question-item">
        <div className="question-item-head">
          <span className="question-number">CÂU {numberOf.get(q.id)}</span>
          <span className="topic-chip">{q.topic}</span>
          {q.type !== 'MULTIPLE_CHOICE' && <span className="type-chip">{questionTypeLabels[q.type]}</span>}
          <span className="points-chip">{formatPoints(q.points)} điểm</span>
          {editable && (
            <div className="row-actions">
              <button className="icon-button small" title="Đưa lên" disabled={busy || at === 0} onClick={() => moveQuestion(q, -1)}>
                <ArrowUp size={14} />
              </button>
              <button className="icon-button small" title="Đưa xuống" disabled={busy || at === group.length - 1} onClick={() => moveQuestion(q, 1)}>
                <ArrowDown size={14} />
              </button>
              <button className="icon-button small" title="Sửa câu hỏi" onClick={() => setQuestionForm({ initial: q, sectionId: q.sectionId })}>
                <PenLine size={14} />
              </button>
              <button className="icon-button small danger" title="Xóa câu hỏi" disabled={busy} onClick={() => void removeQuestion(q)}>
                <Trash2 size={14} />
              </button>
            </div>
          )}
        </div>
        <p>{q.text}</p>
        {q.type === 'MULTIPLE_CHOICE' && (
          <ul className="question-options">
            {q.options.map((o, j) => (
              <li key={o.id} className={o.isCorrect ? 'correct' : ''}>
                <span className="option-letter">{String.fromCharCode(65 + j)}</span>
                <span>{o.text}</span>
                {o.isCorrect && <CheckCircle2 size={15} />}
              </li>
            ))}
          </ul>
        )}
        {q.type === 'SHORT_ANSWER' && (
          <div className="accepted-answers">
            <span>Đáp án chấp nhận:</span>
            {q.acceptedAnswers.map((a) => (
              <code key={a}>{a}</code>
            ))}
          </div>
        )}
        {q.type === 'ESSAY' && (
          <p className="essay-note">
            Học sinh tự viết câu trả lời — bạn chấm điểm sau khi học sinh nộp bài.
            {q.minWords || q.maxWords ? ` Yêu cầu ${q.minWords ?? '…'}–${q.maxWords ?? '…'} từ.` : ''}
          </p>
        )}
        {q.type === 'SPEAKING' && (
          <p className="essay-note">
            <Mic size={13} /> Chuẩn bị {q.prepSeconds ?? 30} giây • ghi tối đa {formatClock(q.maxRecordSeconds ?? 60)} • {q.maxAttempts ?? 2} lần ghi
          </p>
        )}
        {q.rubric && (
          <div className="rubric-summary">
            {q.rubric.map((c) => (
              <span key={c.name}>
                {c.name} <b>{formatPoints(c.maxPoints)}</b>
              </span>
            ))}
          </div>
        )}
      </li>
    )
  }

  return (
    <section className="panel questions-panel">
      <div className="panel-heading">
        <div>
          <div className="section-kicker">ĐỀ THI</div>
          <h2>
            Câu hỏi <span className="count-badge">{questions.length}</span>
          </h2>
        </div>
        <div className="table-actions">
          <button className="button secondary" disabled={!questions.length} onClick={() => setPreview(true)}>
            <Eye size={15} /> Xem trước
          </button>
          <button className="button secondary" disabled={!editable} onClick={onImport}>
            <FileUp size={15} /> Nhập từ file
          </button>
          <button className="button secondary keep-mobile" disabled={!editable} onClick={() => setSectionForm({ initial: null })}>
            <Layers size={15} /> Thêm phần
          </button>
          <button className="button primary small-button" disabled={!editable} onClick={() => setQuestionForm({ initial: null, sectionId: null })}>
            <Plus size={16} /> Thêm câu hỏi
          </button>
        </div>
      </div>

      {questions.length === 0 && sections.length === 0 ? (
        <EmptyState
          icon={<ListChecks size={24} />}
          title="Đề thi chưa có câu hỏi"
          detail="Thêm từng câu, nhập cả đề từ file Excel/Word, hoặc bấm “Thêm phần” để ra đề Tiếng Anh 4 kỹ năng Nghe – Nói – Đọc – Viết. Cần ít nhất 1 câu hỏi để bắt đầu kỳ thi."
        />
      ) : (
        <>
          {sections.length === 0 && editable && (
            <div className="skills-hint">
              <Layers size={15} /> Ra đề Tiếng Anh 4 kỹ năng? Bấm <strong>Thêm phần</strong> để chia đề thành các phần Nghe, Đọc, Viết, Nói (có bài nghe, bài đọc và ghi âm).
            </div>
          )}
          {unsectioned.length > 0 &&
            (sections.length > 0 ? (
              <div className="section-card general">
                <div className="section-card-head">
                  <span className="nav-group-general">Câu hỏi chung</span>
                  <span className="section-meta">{unsectioned.length} câu không thuộc phần nào</span>
                </div>
                <ol className="question-list">{unsectioned.map((q) => renderQuestion(q, unsectioned))}</ol>
              </div>
            ) : (
              <ol className="question-list">{unsectioned.map((q) => renderQuestion(q, unsectioned))}</ol>
            ))}

          {sections.map((s, i) => {
            const items = questions.filter((q) => q.sectionId === s.id)
            const points = items.reduce((sum, q) => sum + q.points, 0)
            return (
              <div key={s.id} className={`section-card skill-${s.skill.toLowerCase()}`}>
                <div className="section-card-head">
                  <SkillChip skill={s.skill} />
                  <h3>{s.title}</h3>
                  <span className="section-meta">
                    {items.length} câu • {formatPoints(points)} điểm
                    {s.skill === 'LISTENING' && ` • ${s.maxPlays ? `${s.maxPlays} lượt nghe` : 'nghe không giới hạn'}${s.allowSeek ? ', được tua' : ''}`}
                  </span>
                  {editable && (
                    <div className="row-actions">
                      <button className="icon-button small" title="Đưa phần lên" disabled={busy || i === 0} onClick={() => moveSection(s, -1)}>
                        <ArrowUp size={14} />
                      </button>
                      <button className="icon-button small" title="Đưa phần xuống" disabled={busy || i === sections.length - 1} onClick={() => moveSection(s, 1)}>
                        <ArrowDown size={14} />
                      </button>
                      <button className="icon-button small" title="Sửa phần" onClick={() => setSectionForm({ initial: s })}>
                        <PenLine size={14} />
                      </button>
                      <button className="icon-button small danger" title="Xóa phần" disabled={busy} onClick={() => removeSection(s)}>
                        <Trash2 size={14} />
                      </button>
                    </div>
                  )}
                </div>
                {s.instructions && <p className="section-instructions">{s.instructions}</p>}

                <div className="section-materials">
                  {s.skill === 'LISTENING' && (
                    <MediaUploader
                      examId={room.id}
                      sectionId={s.id}
                      kind="audio"
                      media={s.audio}
                      editable={editable}
                      notify={notify}
                      onChange={(m) => updateSectionMedia(s.id, 'audio', m)}
                    />
                  )}
                  {(editable || s.image) && (
                    <MediaUploader
                      examId={room.id}
                      sectionId={s.id}
                      kind="image"
                      media={s.image}
                      editable={editable}
                      notify={notify}
                      onChange={(m) => updateSectionMedia(s.id, 'image', m)}
                    />
                  )}
                </div>
                {s.passage ? (
                  <details className="passage-preview">
                    <summary>Bài đọc • {countWords(s.passage)} từ</summary>
                    <ReadingPassage text={s.passage} />
                  </details>
                ) : (
                  s.skill === 'READING' && !s.image && <p className="media-missing">Phần Đọc chưa có bài đọc — bấm biểu tượng bút để thêm.</p>
                )}

                {items.length > 0 ? (
                  <ol className="question-list">{items.map((q) => renderQuestion(q, items))}</ol>
                ) : (
                  <p className="media-missing">Phần này chưa có câu hỏi.</p>
                )}
                {editable && (
                  <button className="text-link add-in-section" onClick={() => setQuestionForm({ initial: null, sectionId: s.id })}>
                    <Plus size={14} /> Thêm câu vào phần này
                  </button>
                )}
              </div>
            )
          })}
        </>
      )}
      {questions.length > 0 && <p className="panel-note">{questionSummary(questions)}</p>}
      {!editable && <p className="panel-note">Đề thi đã khóa vì kỳ thi đã bắt đầu hoặc kết thúc.</p>}

      {questionForm && (
        <QuestionFormModal
          key={questionForm.initial?.id ?? `new-${questionForm.sectionId ?? 'general'}`}
          sections={sections}
          initial={questionForm.initial}
          defaultSectionId={questionForm.sectionId}
          onClose={() => setQuestionForm(null)}
          onSave={saveQuestion}
        />
      )}
      {sectionForm && <SectionFormModal initial={sectionForm.initial} onClose={() => setSectionForm(null)} onSave={saveSection} />}
      {sectionImport && (
        <ImportQuestionsModal
          examName={room.name}
          existingCount={questions.filter((q) => q.sectionId === sectionImport.id).length}
          section={{ id: sectionImport.id, label: skillLabels[sectionImport.skill] }}
          onClose={() => setSectionImport(null)}
          onImport={async (inputs) => {
            const created = await api.importQuestions(room.id, inputs, false)
            onContent(await api.getTeacherQuestions(room.id))
            setSectionImport(null)
            notify(`Đã nhập ${created.length} câu hỏi vào phần ${skillLabels[sectionImport.skill]}.`)
          }}
        />
      )}
      {preview && <ExamPreview examId={room.id} examName={room.name} questions={questions} sections={sections} onClose={() => setPreview(false)} />}
    </section>
  )
}
