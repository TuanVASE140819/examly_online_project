import { Mic, X } from 'lucide-react'
import type { TeacherQuestion, TeacherSection } from '../../api/types'
import { teacherMediaUrl } from '../../lib/examMedia'
import { formatPoints } from '../../lib/format'
import { formatClock } from '../../lib/skills'
import { ListeningPlayer } from './ListeningPlayer'
import { MediaImage, ReadingPassage, SkillChip } from './SkillBits'

interface Props {
  examId: string
  examName: string
  questions: TeacherQuestion[]
  sections: TeacherSection[]
  onClose: () => void
}

// Giáo viên xem đề dưới góc nhìn học sinh (không hiện đáp án đúng); bài nghe phát không giới hạn
export function ExamPreview({ examId, examName, questions, sections, onClose }: Props) {
  // Nhóm câu liên tiếp cùng phần, giữ thứ tự hiển thị của đề
  const groups: { section: TeacherSection | null; items: { q: TeacherQuestion; index: number }[] }[] = []
  questions.forEach((q, index) => {
    const last = groups[groups.length - 1]
    if (last && (last.section?.id ?? null) === q.sectionId) last.items.push({ q, index })
    else groups.push({ section: sections.find((s) => s.id === q.sectionId) ?? null, items: [{ q, index }] })
  })

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="modal preview-modal">
        <div className="modal-heading">
          <div>
            <div className="section-kicker">XEM TRƯỚC NHƯ HỌC SINH</div>
            <h2>{examName}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <p className="modal-copy">Học sinh thấy đề như dưới đây, không có đáp án đúng. Bài nghe ở chế độ xem trước phát không giới hạn lượt.</p>

        {groups.map((group, g) => {
          const section = group.section
          return (
            <div key={`${section?.id ?? 'general'}-${g}`} className="preview-section">
              {section && (
                <div className="section-intro">
                  <div className="section-intro-head">
                    <SkillChip skill={section.skill} />
                  </div>
                  <h3>{section.title}</h3>
                  {section.instructions && <p className="section-instructions">{section.instructions}</p>}
                </div>
              )}
              {section?.skill === 'LISTENING' && section.audio && (
                <ListeningPlayer
                  mediaId={section.audio.id}
                  load={() => teacherMediaUrl(examId, section.audio!.id, section.audio!.mimeType)}
                  sizeBytes={section.audio.size}
                  durationSeconds={section.audio.durationSeconds}
                  maxPlays={section.maxPlays}
                  playsUsed={0}
                  allowSeek={section.allowSeek}
                  active
                />
              )}
              {section?.image && (
                <MediaImage
                  mediaId={section.image.id}
                  load={() => teacherMediaUrl(examId, section.image!.id, section.image!.mimeType)}
                  alt={section.image.fileName}
                />
              )}
              {section?.passage && <ReadingPassage text={section.passage} />}

              {group.items.map(({ q, index }) => (
                <div key={q.id} className="preview-question">
                  <div className="question-meta">
                    <span className="question-number">CÂU {index + 1}</span>
                    <span className="topic-chip">{q.topic}</span>
                    <span className="points-chip">{formatPoints(q.points)} điểm</span>
                  </div>
                  <h4>{q.text}</h4>
                  {q.type === 'MULTIPLE_CHOICE' && (
                    <div className="options-list">
                      {q.options.map((o, i) => (
                        <div key={o.id} className="answer-option">
                          <span className="option-letter">{String.fromCharCode(65 + i)}</span>
                          <span>{o.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {q.type === 'SHORT_ANSWER' && <input className="short-answer-input" disabled placeholder="Học sinh nhập câu trả lời ngắn..." />}
                  {q.type === 'ESSAY' && (
                    <div className="preview-note">
                      Ô viết bài có đếm từ
                      {q.minWords || q.maxWords
                        ? ` • yêu cầu ${q.minWords && q.maxWords ? `${q.minWords}–${q.maxWords}` : q.minWords ? `tối thiểu ${q.minWords}` : `tối đa ${q.maxWords}`} từ`
                        : ''}
                    </div>
                  )}
                  {q.type === 'SPEAKING' && (
                    <div className="preview-note">
                      <Mic size={14} /> Chuẩn bị {q.prepSeconds ?? 30} giây, ghi tối đa {formatClock(q.maxRecordSeconds ?? 60)}, được ghi {q.maxAttempts ?? 2} lần
                    </div>
                  )}
                </div>
              ))}
            </div>
          )
        })}
        <div className="modal-actions">
          <button type="button" className="button primary" onClick={onClose}>
            Đóng
          </button>
        </div>
      </div>
    </div>
  )
}
