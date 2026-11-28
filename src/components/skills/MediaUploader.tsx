import { useRef, useState } from 'react'
import { Headphones, ImagePlus, Trash2, Upload } from 'lucide-react'
import { api } from '../../api/client'
import type { MediaMeta } from '../../api/types'
import { readAudioDuration, teacherMediaUrl } from '../../lib/examMedia'
import { formatBytes, formatClock } from '../../lib/skills'
import { MediaImage } from './SkillBits'

// Giới hạn mặc định của máy chủ (MAX_AUDIO_BYTES, MAX_IMAGE_BYTES); kiểm tra sớm để khỏi tải lên vô ích
const LIMITS = {
  audio: { bytes: 15 * 1024 * 1024, accept: '.mp3,.m4a,.wav,.ogg', label: 'MP3, M4A, WAV hoặc OGG, tối đa 15 MB' },
  image: { bytes: 3 * 1024 * 1024, accept: '.png,.jpg,.jpeg,.webp', label: 'PNG, JPG hoặc WEBP, tối đa 3 MB' },
}

interface Props {
  examId: string
  sectionId: string
  kind: 'audio' | 'image'
  media: MediaMeta | null
  editable: boolean
  onChange: (media: MediaMeta | null) => void
  notify: (message: string) => void
}

// Tải lên / thay / xoá audio của phần Nghe hoặc ảnh minh hoạ của một phần
export function MediaUploader({ examId, sectionId, kind, media, editable, onChange, notify }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const limit = LIMITS[kind]

  const pick = async (file: File | undefined) => {
    if (!file) return
    if (file.size > limit.bytes) {
      notify(`Tệp ${file.name} quá lớn. Chỉ nhận ${limit.label}.`)
      return
    }
    setProgress(0)
    try {
      const duration = kind === 'audio' ? await readAudioDuration(file) : null
      const saved = await api.uploadSectionMedia(examId, sectionId, kind, file, duration, setProgress)
      setPreviewUrl(null)
      onChange(saved)
      notify(kind === 'audio' ? 'Đã tải tệp âm thanh cho phần Nghe.' : 'Đã tải ảnh minh hoạ.')
    } catch (err) {
      notify((err as Error).message)
    } finally {
      setProgress(null)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  const remove = async () => {
    if (!media || !window.confirm(kind === 'audio' ? 'Xoá tệp âm thanh của phần này?' : 'Xoá ảnh minh hoạ của phần này?')) return
    try {
      await api.deleteSectionMedia(examId, sectionId, kind)
      setPreviewUrl(null)
      onChange(null)
    } catch (err) {
      notify((err as Error).message)
    }
  }

  const listen = async () => {
    if (!media) return
    try {
      setPreviewUrl(await teacherMediaUrl(examId, media.id, media.mimeType))
    } catch (err) {
      notify((err as Error).message)
    }
  }

  return (
    <div className={`media-uploader ${kind}`}>
      <input ref={inputRef} type="file" accept={limit.accept} hidden onChange={(e) => void pick(e.target.files?.[0])} />
      {media ? (
        <div className="media-current">
          {kind === 'audio' ? (
            <span className="media-icon">
              <Headphones size={16} />
            </span>
          ) : (
            <MediaImage mediaId={media.id} load={() => teacherMediaUrl(examId, media.id, media.mimeType)} alt={media.fileName} />
          )}
          <div className="media-info">
            <strong title={media.fileName}>{media.fileName}</strong>
            <span>
              {formatBytes(media.size)}
              {media.durationSeconds ? ` • ${formatClock(media.durationSeconds)}` : ''}
            </span>
            {kind === 'audio' &&
              (previewUrl ? (
                <audio src={previewUrl} controls controlsList="nodownload" className="speaking-playback" />
              ) : (
                <button type="button" className="text-link" onClick={() => void listen()}>
                  Nghe thử
                </button>
              ))}
          </div>
          {editable && (
            <div className="media-actions">
              <button type="button" className="button secondary small-button" disabled={progress !== null} onClick={() => inputRef.current?.click()}>
                <Upload size={13} /> Thay
              </button>
              <button type="button" className="icon-button small danger" title="Xoá tệp" onClick={() => void remove()}>
                <Trash2 size={15} />
              </button>
            </div>
          )}
        </div>
      ) : editable ? (
        <button type="button" className={`media-empty ${kind === 'audio' ? 'required' : ''}`} disabled={progress !== null} onClick={() => inputRef.current?.click()}>
          {kind === 'audio' ? <Headphones size={16} /> : <ImagePlus size={16} />}
          <span>
            <strong>{kind === 'audio' ? 'Tải âm thanh bài nghe' : 'Thêm ảnh minh hoạ'}</strong>
            <small>{limit.label}</small>
          </span>
        </button>
      ) : kind === 'audio' ? (
        <p className="media-missing">Phần này chưa có tệp âm thanh.</p>
      ) : null}
      {progress !== null && (
        <div className="media-progress">
          <span style={{ width: `${Math.round(progress * 100)}%` }} />
          <small>Đang tải lên {Math.round(progress * 100)}%</small>
        </div>
      )}
    </div>
  )
}
