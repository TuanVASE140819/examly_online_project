import { useState } from 'react'
import { Check, ShieldAlert, X } from 'lucide-react'
import type { SectionInput, Skill, TeacherSection } from '../../api/types'
import { countWords, defaultSectionTitle, skillHints, skillLabels, SKILLS } from '../../lib/skills'
import { SkillIcon } from './SkillBits'

interface Props {
  // Có phần: sửa phần này (không đổi được kỹ năng); không có: thêm phần mới
  initial?: TeacherSection | null
  onClose: () => void
  onSave: (input: SectionInput) => Promise<void>
}

export function SectionFormModal({ initial, onClose, onSave }: Props) {
  const editing = Boolean(initial)
  const [skill, setSkill] = useState<Skill>(initial?.skill ?? 'LISTENING')
  const [title, setTitle] = useState(initial?.title ?? defaultSectionTitle.LISTENING)
  const [titleTouched, setTitleTouched] = useState(editing)
  const [instructions, setInstructions] = useState(initial?.instructions ?? '')
  const [passage, setPassage] = useState(initial?.passage ?? '')
  const [maxPlays, setMaxPlays] = useState(initial?.maxPlays ?? 2)
  const [allowSeek, setAllowSeek] = useState(initial?.allowSeek ?? false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const pickSkill = (next: Skill) => {
    setSkill(next)
    if (!titleTouched) setTitle(defaultSectionTitle[next])
  }

  const showPassage = skill === 'READING' || skill === 'GENERAL' || Boolean(passage)

  const save = async () => {
    if (!title.trim()) {
      setError('Vui lòng nhập tên phần.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSave({
        skill,
        title: title.trim(),
        instructions: instructions.trim() || null,
        passage: showPassage ? passage.trim() || null : null,
        maxPlays,
        allowSeek,
      })
    } catch (err) {
      setError((err as Error).message)
      setSaving(false)
    }
  }

  return (
    <div className="modal-backdrop">
      <form
        className="modal question-modal"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="modal-heading">
          <div>
            <div className="section-kicker">ĐỀ 4 KỸ NĂNG</div>
            <h2>{editing ? 'Sửa phần thi' : 'Thêm phần thi'}</h2>
          </div>
          <button type="button" className="icon-button" onClick={onClose}>
            <X size={20} />
          </button>
        </div>

        {editing ? (
          <p className="modal-copy">
            Phần <strong>{skillLabels[skill]}</strong>. Không đổi được kỹ năng của phần đã tạo vì kiểu câu hỏi trong phần phụ thuộc kỹ năng.
          </p>
        ) : (
          <div className="skill-picker" role="radiogroup" aria-label="Kỹ năng của phần">
            {SKILLS.map((s) => (
              <button
                type="button"
                key={s}
                role="radio"
                aria-checked={skill === s}
                className={`skill-option skill-${s.toLowerCase()} ${skill === s ? 'selected' : ''}`}
                onClick={() => pickSkill(s)}
              >
                <SkillIcon skill={s} size={18} />
                <strong>{skillLabels[s]}</strong>
                <span>{skillHints[s]}</span>
              </button>
            ))}
          </div>
        )}

        <label>Tên phần</label>
        <input
          value={title}
          onChange={(e) => {
            setTitle(e.target.value)
            setTitleTouched(true)
          }}
          placeholder="Ví dụ: Part 1 — Listen and choose"
          maxLength={160}
        />

        <label>Hướng dẫn làm bài (không bắt buộc)</label>
        <textarea
          className="compact-textarea"
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          placeholder="Ví dụ: You will hear a conversation twice. Choose the best answer A, B or C."
          maxLength={2000}
        />

        {showPassage && (
          <>
            <label>{skill === 'READING' ? 'Bài đọc' : 'Đoạn văn dùng chung (không bắt buộc)'}</label>
            <textarea
              className="passage-input"
              value={passage}
              onChange={(e) => setPassage(e.target.value)}
              placeholder="Dán bài đọc vào đây. Để một dòng trống giữa các đoạn."
              maxLength={20000}
            />
            <div className="essay-count">
              <span>{countWords(passage)} từ</span>
              <span>{passage.length}/20000 ký tự</span>
            </div>
          </>
        )}

        {skill === 'LISTENING' && (
          <div className="form-row">
            <div>
              <label>Số lượt nghe</label>
              <select className="select-input" value={maxPlays} onChange={(e) => setMaxPlays(Number(e.target.value))}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n} value={n}>
                    {n} lượt
                  </option>
                ))}
                <option value={0}>Không giới hạn</option>
              </select>
            </div>
            <div>
              <label>Tua bài nghe</label>
              <label className="check-row">
                <input type="checkbox" checked={allowSeek} onChange={(e) => setAllowSeek(e.target.checked)} />
                Cho phép học sinh tua
              </label>
            </div>
          </div>
        )}
        {skill === 'LISTENING' && <p className="modal-copy">Tải tệp âm thanh sau khi tạo phần (nút “Tải âm thanh” trong thẻ của phần).</p>}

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
          <button type="submit" className="button primary" disabled={saving}>
            <Check size={16} /> {editing ? 'Lưu thay đổi' : 'Tạo phần'}
          </button>
        </div>
      </form>
    </div>
  )
}
