import { useEffect, useState } from 'react'
import { BookOpen, Headphones, ImageOff, Languages, Mic, PenLine } from 'lucide-react'
import type { Skill, SkillScore } from '../../api/types'
import { skillLabels } from '../../lib/skills'
import { formatPoints, formatScore } from '../../lib/format'

export function SkillIcon({ skill, size = 15 }: { skill: Skill; size?: number }) {
  switch (skill) {
    case 'LISTENING':
      return <Headphones size={size} />
    case 'READING':
      return <BookOpen size={size} />
    case 'WRITING':
      return <PenLine size={size} />
    case 'SPEAKING':
      return <Mic size={size} />
    default:
      return <Languages size={size} />
  }
}

export function SkillChip({ skill }: { skill: Skill }) {
  return (
    <span className={`skill-chip skill-${skill.toLowerCase()}`}>
      <SkillIcon skill={skill} size={12} /> {skillLabels[skill]}
    </span>
  )
}

// Điểm từng kỹ năng (thang 10)
export function SkillScores({ scores }: { scores: SkillScore[] }) {
  return (
    <div className="skill-scores">
      {scores.map((s) => (
        <div key={s.skill} className={`skill-score skill-${s.skill.toLowerCase()}`}>
          <span className="skill-score-icon">
            <SkillIcon skill={s.skill} size={16} />
          </span>
          <div>
            <span>{skillLabels[s.skill]}</span>
            <strong>{s.score === null ? 'Chờ chấm' : `${formatScore(s.score)}/10`}</strong>
            <small>
              {formatPoints(s.earned)}/{formatPoints(s.total)} điểm{s.pending ? ` • ${s.pending} câu chờ chấm` : ''}
            </small>
          </div>
        </div>
      ))}
    </div>
  )
}

// Bài đọc / đoạn văn: giữ nguyên xuống dòng, mỗi đoạn cách nhau một dòng trống
export function ReadingPassage({ text }: { text: string }) {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
  return (
    <div className="reading-passage">
      {paragraphs.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
    </div>
  )
}

// Ảnh của đề tải qua API (cần token) rồi hiển thị bằng object URL
export function MediaImage({ mediaId, load, alt }: { mediaId: string; load: () => Promise<string>; alt: string }) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    setUrl(null)
    setFailed(false)
    load()
      .then((u) => !cancelled && setUrl(u))
      .catch(() => !cancelled && setFailed(true))
    return () => {
      cancelled = true
    }
    // Chỉ tải lại khi đổi tệp
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaId])

  if (failed)
    return (
      <div className="media-image failed">
        <ImageOff size={18} /> Không tải được ảnh
      </div>
    )
  if (!url) return <div className="media-image loading">Đang tải ảnh...</div>
  return <img className="media-image" src={url} alt={alt} draggable={false} />
}
