import { useEffect, useRef, useState } from 'react'
import { Headphones, Pause, Play, RotateCcw } from 'lucide-react'
import { formatBytes, formatClock } from '../../lib/skills'

interface Props {
  mediaId: string
  load: () => Promise<string>
  sizeBytes?: number
  durationSeconds: number | null
  // 0 = không giới hạn lượt nghe
  maxPlays: number
  playsUsed: number
  allowSeek: boolean
  // false: học sinh đang xem phần khác, audio tạm dừng
  active: boolean
  // Thí sinh: xin máy chủ một lượt nghe, trả về số lượt đã dùng.
  // Không truyền = giáo viên xem trước, nghe không giới hạn.
  onStartPlay?: () => Promise<number>
  notify?: (message: string) => void
}

type PlayState = 'idle' | 'playing' | 'paused' | 'ended'

// Player bài nghe tự dựng (không dùng controls mặc định nên không có nút tải xuống).
// Mỗi lần phát từ đầu tốn một lượt; tạm dừng rồi nghe tiếp không tốn lượt.
export function ListeningPlayer({ mediaId, load, sizeBytes, durationSeconds, maxPlays, playsUsed, allowSeek, active, onStartPlay, notify }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const loadRef = useRef(load)
  loadRef.current = load
  // Vị trí xa nhất đã nghe: không cho tua vượt quá khi phần không cho tua
  const furthest = useRef(0)
  // Máy chủ từ chối lượt nghe: lần dừng tiếp theo đưa player về trạng thái ban đầu
  const resetting = useRef(false)
  const [url, setUrl] = useState<string | null>(null)
  const [loadError, setLoadError] = useState('')
  const [state, setState] = useState<PlayState>('idle')
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(durationSeconds ?? 0)
  const [used, setUsed] = useState(playsUsed)

  useEffect(() => setUsed((u) => Math.max(u, playsUsed)), [playsUsed])

  // Tải trước audio ngay khi mở đề để lúc bấm phát không phải chờ
  useEffect(() => {
    let cancelled = false
    setUrl(null)
    setLoadError('')
    loadRef
      .current()
      .then((u) => !cancelled && setUrl(u))
      .catch((err: Error) => !cancelled && setLoadError(err.message))
    return () => {
      cancelled = true
    }
  }, [mediaId])

  useEffect(() => {
    if (!active) audioRef.current?.pause()
  }, [active])

  const limited = maxPlays > 0
  const remaining = limited ? Math.max(0, maxPlays - used) : Number.POSITIVE_INFINITY
  const preview = !onStartPlay

  const startFromBeginning = () => {
    const audio = audioRef.current
    if (!audio || !url || remaining <= 0) return
    audio.currentTime = 0
    furthest.current = 0
    // Gọi play() ngay trong thao tác bấm (Safari iOS chỉ cho phát âm thanh trong thao tác người dùng),
    // đồng thời xin máy chủ một lượt nghe; máy chủ từ chối thì dừng lại ngay.
    audio.play().catch(() => notify?.('Trình duyệt chưa cho phát âm thanh. Hãy bấm phát lại.'))
    if (!onStartPlay) return
    if (limited) setUsed((u) => u + 1)
    onStartPlay()
      .then((count) => setUsed(count))
      .catch((err: Error & { code?: string }) => {
        if (!audio.paused) resetting.current = true
        audio.pause()
        audio.currentTime = 0
        setState('idle')
        if (err.code === 'PLAYS_EXHAUSTED') setUsed(maxPlays)
        else if (limited) setUsed((u) => Math.max(playsUsed, u - 1))
        notify?.(err.message)
      })
  }

  const togglePause = () => {
    const audio = audioRef.current
    if (!audio) return
    if (state === 'playing') audio.pause()
    else if (state === 'paused') audio.play().catch(() => undefined)
  }

  const seekTo = (value: number) => {
    const audio = audioRef.current
    if (audio && allowSeek) audio.currentTime = value
  }

  const main =
    state === 'playing' ? (
      <button type="button" className="lp-main" onClick={togglePause} aria-label="Tạm dừng">
        <Pause size={18} />
      </button>
    ) : state === 'paused' ? (
      <button type="button" className="lp-main" onClick={togglePause} aria-label="Nghe tiếp">
        <Play size={18} />
      </button>
    ) : (
      <button type="button" className="lp-main" onClick={startFromBeginning} disabled={!url || remaining <= 0} aria-label="Phát bài nghe">
        <Play size={18} />
      </button>
    )

  const progress = duration > 0 ? Math.min(100, (time / duration) * 100) : 0

  return (
    <div className="listening-player">
      <audio
        ref={audioRef}
        src={url ?? undefined}
        preload="auto"
        controlsList="nodownload"
        onPlay={() => setState('playing')}
        onPause={(e) => {
          if (resetting.current) {
            resetting.current = false
            setState('idle')
          } else if (!e.currentTarget.ended) setState('paused')
        }}
        onEnded={() => setState('ended')}
        onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => {
          const t = e.currentTarget.currentTime
          setTime(t)
          if (!e.currentTarget.seeking) furthest.current = Math.max(furthest.current, t)
        }}
        onSeeking={(e) => {
          // Chặn tua tới (phím tắt media, công cụ trình duyệt) khi phần không cho tua
          if (!allowSeek && e.currentTarget.currentTime > furthest.current + 1) e.currentTarget.currentTime = furthest.current
        }}
      />
      <div className="lp-head">
        <span className="lp-icon">
          <Headphones size={16} />
        </span>
        <strong>Bài nghe</strong>
        <span className={`lp-plays ${limited && remaining === 0 ? 'none' : ''}`}>
          {preview ? 'Xem trước' : limited ? `Lượt nghe ${Math.min(used, maxPlays)}/${maxPlays}` : 'Không giới hạn lượt nghe'}
        </span>
      </div>
      {loadError ? (
        <p className="lp-error">{loadError}</p>
      ) : !url ? (
        <p className="lp-loading">Đang tải âm thanh{sizeBytes ? ` (${formatBytes(sizeBytes)})` : ''}...</p>
      ) : (
        <div className="lp-controls">
          {main}
          <div className="lp-track">
            {allowSeek ? (
              <input
                type="range"
                min={0}
                max={duration || 0}
                step={0.5}
                value={time}
                onChange={(e) => seekTo(Number(e.target.value))}
                aria-label="Tua bài nghe"
              />
            ) : (
              <div className="lp-bar" role="progressbar" aria-valuenow={Math.round(progress)} aria-valuemin={0} aria-valuemax={100}>
                <span style={{ width: `${progress}%` }} />
              </div>
            )}
          </div>
          <span className="lp-time">
            {formatClock(time)} / {formatClock(duration)}
          </span>
        </div>
      )}
      <div className="lp-foot">
        <span>
          {allowSeek ? 'Được tua.' : 'Không tua được.'} Tạm dừng rồi nghe tiếp không tốn lượt.
        </span>
        {url && (state === 'paused' || state === 'ended') && remaining > 0 && (
          <button type="button" className="text-link" onClick={startFromBeginning}>
            <RotateCcw size={13} /> Nghe lại từ đầu{limited && !preview ? ' (tốn 1 lượt)' : ''}
          </button>
        )}
        {!preview && limited && remaining === 0 && state !== 'playing' && state !== 'paused' && <span className="lp-done">Đã dùng hết lượt nghe</span>}
      </div>
    </div>
  )
}
