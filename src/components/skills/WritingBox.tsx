import { useEffect, type ClipboardEvent } from 'react'
import { countWords } from '../../lib/skills'

// Văn bản học sinh vừa tự sao chép / cắt từ ô trả lời trong bài: dán lại không bị coi là dán từ ngoài vào
let lastInternalCopy = ''
let copyListeners = 0

const normalize = (text: string) => text.replace(/\s+/g, ' ').trim()

function rememberCopy() {
  const el = document.activeElement
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    const { selectionStart: start, selectionEnd: end, value } = el
    if (start !== null && end !== null && end > start) lastInternalCopy = normalize(value.slice(start, end))
  }
}

// Dán đoạn dài hơn ngưỡng này được báo cho giáo viên
export const LARGE_PASTE_CHARS = 200

interface Props {
  value: string
  onChange: (value: string) => void
  minWords: number | null
  maxWords: number | null
  onLargePaste: (length: number) => void
  label: string
  maxLength?: number
}

// Ô viết bài: đếm từ theo thời gian thực, nhắc số từ tối thiểu / tối đa (chỉ nhắc, không chặn nộp bài)
export function WritingBox({ value, onChange, minWords, maxWords, onLargePaste, label, maxLength = 10000 }: Props) {
  useEffect(() => {
    if (copyListeners++ === 0) {
      document.addEventListener('copy', rememberCopy, true)
      document.addEventListener('cut', rememberCopy, true)
    }
    return () => {
      if (--copyListeners === 0) {
        document.removeEventListener('copy', rememberCopy, true)
        document.removeEventListener('cut', rememberCopy, true)
      }
    }
  }, [])

  const words = countWords(value)
  const tone = maxWords && words > maxWords ? 'over' : minWords && words < minWords ? 'under' : words > 0 ? 'ok' : ''

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text')
    if (text.length >= LARGE_PASTE_CHARS && normalize(text) !== lastInternalCopy) onLargePaste(text.length)
  }

  return (
    <>
      <textarea
        className="essay-input"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPaste={onPaste}
        placeholder="Nhập bài làm..."
        maxLength={maxLength}
        spellCheck={false}
        autoCorrect="off"
        autoCapitalize="sentences"
        aria-label={label}
      />
      <div className="essay-count">
        <span className={`word-count ${tone}`}>
          {words} từ
          {minWords || maxWords
            ? ` • yêu cầu ${minWords && maxWords ? `${minWords}–${maxWords}` : minWords ? `tối thiểu ${minWords}` : `tối đa ${maxWords}`} từ`
            : ''}
        </span>
        <span>
          {value.length}/{maxLength} ký tự
        </span>
      </div>
    </>
  )
}
