import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Mic, RefreshCw, RotateCcw, Square, UploadCloud } from 'lucide-react'
import { api } from '../../api/client'
import type { RecordingInfo } from '../../api/types'
import { canRecordAudio, microphoneErrorMessage, pickRecorderMime, studentMediaUrl, watchLevel } from '../../lib/examMedia'
import { formatClock } from '../../lib/skills'

// Bản ghi đang chạy tự dừng khi giờ thi còn ít hơn chừng này giây, để kịp lưu trước khi nộp bài
export const RECORDING_STOP_BEFORE_END = 10

type Phase = 'idle' | 'preparing' | 'recording' | 'uploading' | 'failed'

interface Props {
  questionId: string
  prepSeconds: number
  maxRecordSeconds: number
  maxAttempts: number
  recording: RecordingInfo | null
  // Thời gian làm bài còn lại (giây)
  secondsLeft: number
  onSaved: (recording: RecordingInfo) => void
  // Đăng ký hàm "dừng ghi và chờ lưu xong" để trang làm bài gọi trước khi nộp bài
  registerFlush: (questionId: string, flush: (() => Promise<void>) | null) => void
}

const sleep = (ms: number) => new Promise((r) => window.setTimeout(r, ms))

export function SpeakingRecorder({ questionId, prepSeconds, maxRecordSeconds, maxAttempts, recording, secondsLeft, onSaved, registerFlush }: Props) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [level, setLevel] = useState(0)
  const [countdown, setCountdown] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null)

  const phaseRef = useRef<Phase>('idle')
  const streamRef = useRef<MediaStream | null>(null)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const stopLevelRef = useRef<(() => void) | null>(null)
  const timerRef = useRef<number | null>(null)
  const startedAt = useRef(0)
  // Bản ghi chưa gửi được (để thử gửi lại) và lời hứa của lần lưu đang chạy
  const pendingRef = useRef<{ blob: Blob; duration: number } | null>(null)
  const savingRef = useRef<Promise<void> | null>(null)
  const finishRef = useRef<(() => void) | null>(null)
  const onSavedRef = useRef(onSaved)
  onSavedRef.current = onSaved

  const attemptsUsed = recording?.attemptsUsed ?? 0
  const attemptsLeft = Math.max(0, maxAttempts - attemptsUsed)
  const busy = phase === 'preparing' || phase === 'recording' || phase === 'uploading'

  const go = (next: Phase) => {
    phaseRef.current = next
    setPhase(next)
  }

  const clearTimer = () => {
    if (timerRef.current !== null) window.clearInterval(timerRef.current)
    timerRef.current = null
  }

  // Tắt micro ngay khi không ghi nữa
  const releaseMic = () => {
    clearTimer()
    stopLevelRef.current?.()
    stopLevelRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setLevel(0)
  }

  // Gửi bản ghi lên máy chủ, tự thử lại khi mất mạng
  const save = (blob: Blob, duration: number) => {
    go('uploading')
    setError('')
    const run = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const saved = await api.uploadRecording(questionId, blob, duration)
          pendingRef.current = null
          onSavedRef.current(saved)
          go('idle')
          return
        } catch (err) {
          const e = err as Error & { status?: number }
          // Lỗi do máy chủ từ chối (hết lượt, hết giờ...) thì không thử lại
          if (e.status && e.status < 500 && e.status !== 429) {
            pendingRef.current = null
            setError(e.message)
            go('idle')
            return
          }
          if (attempt < 2) await sleep(1500 * (attempt + 1))
          else setError(`${e.message} Bản ghi vẫn còn trên máy, bấm "Gửi lại".`)
        }
      }
      pendingRef.current = { blob, duration }
      go('failed')
    })()
    savingRef.current = run.finally(() => {
      savingRef.current = null
      finishRef.current?.()
      finishRef.current = null
    })
    return savingRef.current
  }

  const beginRecording = () => {
    const stream = streamRef.current
    if (!stream) return
    clearTimer()
    const mimeType = pickRecorderMime()
    let recorder: MediaRecorder
    try {
      recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 32000 })
    } catch {
      releaseMic()
      setError('Trình duyệt này không ghi âm được. Hãy dùng Chrome, Edge, Firefox hoặc Safari mới.')
      go('idle')
      return
    }
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
    recorder.onstop = () => {
      const duration = Math.min(maxRecordSeconds, (performance.now() - startedAt.current) / 1000)
      releaseMic()
      recorderRef.current = null
      const blob = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
      if (blob.size === 0 || duration < 0.5) {
        setError('Bản ghi quá ngắn hoặc không có âm thanh. Hãy ghi lại.')
        go('idle')
        finishRef.current?.()
        finishRef.current = null
        return
      }
      void save(blob, Math.max(1, duration))
    }
    recorderRef.current = recorder
    recorder.start(1000)
    startedAt.current = performance.now()
    setElapsed(0)
    go('recording')
    timerRef.current = window.setInterval(() => {
      const seconds = (performance.now() - startedAt.current) / 1000
      setElapsed(seconds)
      if (seconds >= maxRecordSeconds) stop()
    }, 200)
  }

  const stop = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      clearTimer()
      recorderRef.current.stop()
    }
  }

  const cancelPreparing = () => {
    releaseMic()
    go('idle')
  }

  const start = async () => {
    if (busy || attemptsLeft <= 0) return
    if (recording && !window.confirm('Bản ghi mới sẽ thay bản đã lưu và tính thêm một lần ghi. Tiếp tục?')) return
    setError('')
    if (!canRecordAudio()) {
      setError('Trình duyệt này không hỗ trợ ghi âm. Hãy dùng Chrome, Edge, Firefox hoặc Safari mới.')
      return
    }
    try {
      streamRef.current = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
      })
    } catch (err) {
      setError(microphoneErrorMessage(err))
      return
    }
    stopLevelRef.current = watchLevel(streamRef.current, setLevel)
    if (prepSeconds <= 0) return beginRecording()

    const prepEnds = performance.now() + prepSeconds * 1000
    setCountdown(prepSeconds)
    go('preparing')
    timerRef.current = window.setInterval(() => {
      const left = Math.ceil((prepEnds - performance.now()) / 1000)
      setCountdown(Math.max(0, left))
      if (left <= 0) beginRecording()
    }, 200)
  }

  // Dừng ghi và chờ lưu xong: dùng khi nộp bài, hết giờ hoặc chuyển câu khi đang ghi
  const flush = (): Promise<void> => {
    if (phaseRef.current === 'preparing') {
      cancelPreparing()
      return Promise.resolve()
    }
    if (phaseRef.current === 'recording') {
      const done = new Promise<void>((resolve) => (finishRef.current = resolve))
      stop()
      return done
    }
    return savingRef.current ?? Promise.resolve()
  }
  const flushRef = useRef(flush)
  flushRef.current = flush

  useEffect(() => {
    registerFlush(questionId, () => flushRef.current())
    return () => {
      // Rời câu khi đang ghi: tự dừng và vẫn lưu bản ghi; trang làm bài vẫn chờ được lần lưu này khi nộp bài.
      // Dùng khoá riêng để lần mở lại câu này không bị xoá mất đăng ký.
      registerFlush(questionId, null)
      const pending = flushRef.current()
      const key = `${questionId}#${Date.now()}`
      registerFlush(key, () => pending)
      void pending.finally(() => registerFlush(key, null))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [questionId])

  // Sắp hết giờ: dừng ghi để kịp lưu trước khi bài được nộp
  useEffect(() => {
    if (secondsLeft > RECORDING_STOP_BEFORE_END) return
    if (phaseRef.current === 'recording') stop()
    if (phaseRef.current === 'preparing') cancelPreparing()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [secondsLeft])

  // Nghe lại bản ghi đã lưu
  useEffect(() => {
    setPlaybackUrl(null)
    if (!recording) return
    let cancelled = false
    studentMediaUrl(recording.mediaId, recording.mimeType)
      .then((url) => !cancelled && setPlaybackUrl(url))
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [recording?.mediaId])

  const lowTime = secondsLeft <= RECORDING_STOP_BEFORE_END + 5

  return (
    <div className="speaking-box">
      <div className="speaking-meta">
        <span>Chuẩn bị {prepSeconds} giây</span>
        <span>Ghi tối đa {formatClock(maxRecordSeconds)}</span>
        <span>
          Đã ghi {attemptsUsed}/{maxAttempts} lần
        </span>
      </div>

      {phase === 'preparing' && (
        <div className="speaking-stage preparing">
          <div className="speaking-count">{countdown}</div>
          <p>Chuẩn bị câu trả lời. Máy sẽ tự ghi âm khi hết giờ chuẩn bị.</p>
          <LevelMeter level={level} />
          <div className="speaking-actions">
            <button type="button" className="button secondary" onClick={cancelPreparing}>
              Huỷ
            </button>
            <button type="button" className="button primary" onClick={beginRecording}>
              <Mic size={15} /> Ghi âm ngay
            </button>
          </div>
        </div>
      )}

      {phase === 'recording' && (
        <div className="speaking-stage recording">
          <div className="rec-indicator">
            <span className="rec-dot" /> Đang ghi {formatClock(elapsed)} / {formatClock(maxRecordSeconds)}
          </div>
          <LevelMeter level={level} />
          <div className="speaking-actions">
            <button type="button" className="button primary" onClick={stop}>
              <Square size={14} /> Dừng & lưu
            </button>
          </div>
        </div>
      )}

      {phase === 'uploading' && (
        <div className="speaking-stage">
          <p className="speaking-status">
            <UploadCloud size={16} /> Đang lưu bản ghi lên máy chủ...
          </p>
        </div>
      )}

      {phase === 'failed' && (
        <div className="speaking-stage">
          <div className="speaking-actions">
            <button
              type="button"
              className="button primary"
              onClick={() => pendingRef.current && void save(pendingRef.current.blob, pendingRef.current.duration)}
            >
              <RefreshCw size={14} /> Gửi lại
            </button>
          </div>
        </div>
      )}

      {phase === 'idle' && (
        <div className="speaking-stage">
          {recording ? (
            <div className="speaking-saved">
              <p className="speaking-status saved">
                <CheckCircle2 size={16} /> Đã lưu bản ghi{recording.durationSeconds ? ` (${formatClock(recording.durationSeconds)})` : ''}
              </p>
              {playbackUrl && <audio className="speaking-playback" src={playbackUrl} controls controlsList="nodownload" preload="metadata" />}
            </div>
          ) : (
            <p className="speaking-hint">
              Bấm "Bắt đầu" khi sẵn sàng.{prepSeconds > 0 ? ` Bạn có ${prepSeconds} giây chuẩn bị, sau đó máy tự ghi âm.` : ''}
            </p>
          )}
          <div className="speaking-actions">
            {attemptsLeft > 0 ? (
              <button type="button" className="button primary" onClick={() => void start()} disabled={lowTime}>
                {recording ? <RotateCcw size={15} /> : <Mic size={15} />}
                {recording ? `Ghi lại (còn ${attemptsLeft} lần)` : 'Bắt đầu'}
              </button>
            ) : (
              <span className="speaking-hint">Đã dùng hết số lần ghi âm của câu này.</span>
            )}
          </div>
          {lowTime && attemptsLeft > 0 && <p className="speaking-hint">Sắp hết giờ làm bài, không bắt đầu ghi âm mới được nữa.</p>}
        </div>
      )}

      {error && <p className="speaking-error">{error}</p>}
      {(phase === 'recording' || phase === 'preparing') && secondsLeft < maxRecordSeconds + RECORDING_STOP_BEFORE_END && (
        <p className="speaking-hint">Sắp hết giờ: bản ghi sẽ tự dừng và được lưu khi còn {RECORDING_STOP_BEFORE_END} giây.</p>
      )}
    </div>
  )
}

export function LevelMeter({ level }: { level: number }) {
  return (
    <div className="level-meter" aria-hidden="true">
      <span style={{ width: `${Math.round(level * 100)}%` }} />
    </div>
  )
}
