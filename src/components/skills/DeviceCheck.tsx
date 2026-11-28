import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, Headphones, Mic, Volume2 } from 'lucide-react'
import { canRecordAudio, microphoneErrorMessage, pickRecorderMime, watchLevel } from '../../lib/examMedia'
import { LevelMeter } from './SpeakingRecorder'

type Status = 'unchecked' | 'ok' | 'problem'

// Kiểm tra loa / tai nghe và micro ở phòng chờ, trước khi vào đề.
// Làm trước khi bật chế độ chống chụp màn hình vì hộp xin quyền micro có thể làm cửa sổ thi mất focus.
export function DeviceCheck({ needSpeaker, needMic }: { needSpeaker: boolean; needMic: boolean }) {
  const [speaker, setSpeaker] = useState<Status>('unchecked')
  const [askHeard, setAskHeard] = useState(false)
  const [mic, setMic] = useState<Status>('unchecked')
  const [micError, setMicError] = useState('')
  const [testing, setTesting] = useState(false)
  const [level, setLevel] = useState(0)
  const [sampleUrl, setSampleUrl] = useState<string | null>(null)
  const peak = useRef(0)

  useEffect(() => () => {
    if (sampleUrl) URL.revokeObjectURL(sampleUrl)
  }, [sampleUrl])

  // Phát tiếng "bíp" ngắn bằng Web Audio, không cần tệp mẫu
  const playTone = async () => {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!AudioCtx) return
    const ctx = new AudioCtx()
    const osc = ctx.createOscillator()
    const gain = ctx.createGain()
    osc.frequency.setValueAtTime(523, ctx.currentTime)
    osc.frequency.setValueAtTime(659, ctx.currentTime + 0.35)
    osc.frequency.setValueAtTime(784, ctx.currentTime + 0.7)
    gain.gain.setValueAtTime(0.0001, ctx.currentTime)
    gain.gain.exponentialRampToValueAtTime(0.25, ctx.currentTime + 0.05)
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.1)
    osc.connect(gain).connect(ctx.destination)
    osc.start()
    osc.stop(ctx.currentTime + 1.15)
    osc.onended = () => void ctx.close().catch(() => undefined)
    setAskHeard(true)
  }

  // Ghi thử 3 giây rồi phát lại cho học sinh tự nghe
  const testMic = async () => {
    if (!canRecordAudio()) {
      setMic('problem')
      setMicError('Trình duyệt này không hỗ trợ ghi âm. Hãy dùng Chrome, Edge, Firefox hoặc Safari mới.')
      return
    }
    setMicError('')
    setTesting(true)
    peak.current = 0
    let stream: MediaStream
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true } })
    } catch (err) {
      setTesting(false)
      setMic('problem')
      setMicError(microphoneErrorMessage(err))
      return
    }
    const stopLevel = watchLevel(stream, (v) => {
      peak.current = Math.max(peak.current, v)
      setLevel(v)
    })
    const mimeType = pickRecorderMime()
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
    const chunks: Blob[] = []
    recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data)
    recorder.onstop = () => {
      stopLevel()
      stream.getTracks().forEach((t) => t.stop())
      setLevel(0)
      setTesting(false)
      const sample = new Blob(chunks, { type: recorder.mimeType || mimeType || 'audio/webm' })
      if (sample.size === 0) {
        setMic('problem')
        setMicError('Micro không ghi được âm thanh. Hãy kiểm tra micro rồi thử lại.')
        return
      }
      setSampleUrl(URL.createObjectURL(sample))
      setMic('ok')
      // Một số trình duyệt không đo được mức âm lượng; chỉ nhắc, học sinh tự nghe lại để kiểm tra
      if (peak.current < 0.02) setMicError('Âm lượng thu được rất nhỏ. Hãy nghe lại bản ghi thử; nếu không nghe rõ, hãy nói gần micro hơn.')
    }
    recorder.start()
    window.setTimeout(() => recorder.state !== 'inactive' && recorder.stop(), 3000)
  }

  return (
    <div className="device-check">
      <div className="section-kicker">KIỂM TRA THIẾT BỊ</div>
      <p>Đề có phần {[needSpeaker && 'Nghe', needMic && 'Nói'].filter(Boolean).join(' và ')}. Hãy kiểm tra trước khi vào thi.</p>

      {needSpeaker && (
        <div className={`device-row ${speaker}`}>
          <span className="device-icon">
            <Headphones size={17} />
          </span>
          <div>
            <strong>Loa / tai nghe</strong>
            {speaker === 'ok' ? (
              <span className="device-ok">
                <CheckCircle2 size={13} /> Nghe rõ
              </span>
            ) : askHeard ? (
              <span className="device-ask">
                Bạn có nghe thấy tiếng bíp không?
                <button type="button" className="text-link" onClick={() => setSpeaker('ok')}>
                  Có
                </button>
                <button type="button" className="text-link" onClick={() => setSpeaker('problem')}>
                  Không
                </button>
              </span>
            ) : (
              <span>Bấm phát để nghe thử.</span>
            )}
            {speaker === 'problem' && <span className="device-error">Hãy tăng âm lượng, cắm lại tai nghe rồi phát thử lần nữa.</span>}
          </div>
          <button type="button" className="button secondary small-button" onClick={() => void playTone()}>
            <Volume2 size={14} /> Phát thử
          </button>
        </div>
      )}

      {needMic && (
        <div className={`device-row ${mic}`}>
          <span className="device-icon">
            <Mic size={17} />
          </span>
          <div>
            <strong>Micro</strong>
            {testing ? (
              <>
                <span>Hãy nói vài câu (3 giây)...</span>
                <LevelMeter level={level} />
              </>
            ) : mic === 'ok' ? (
              <span className="device-ok">
                <CheckCircle2 size={13} /> Micro hoạt động — nghe lại bản ghi thử bên dưới
              </span>
            ) : (
              <span>Trình duyệt sẽ hỏi quyền dùng micro, hãy bấm Cho phép.</span>
            )}
            {micError && <span className="device-error">{micError}</span>}
            {sampleUrl && !testing && <audio src={sampleUrl} controls controlsList="nodownload" className="speaking-playback" />}
          </div>
          <button type="button" className="button secondary small-button" disabled={testing} onClick={() => void testMic()}>
            <Mic size={14} /> {mic === 'unchecked' ? 'Ghi thử' : 'Thử lại'}
          </button>
        </div>
      )}
    </div>
  )
}
