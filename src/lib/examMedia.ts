import { api } from '../api/client'

// Audio/ảnh của đề và bản ghi âm cần token nên không gắn thẳng đường dẫn vào thẻ <audio>/<img> được:
// tải về dạng Blob một lần rồi dùng object URL. Cache theo phiên để mỗi tệp chỉ tải một lần.
const urlCache = new Map<string, Promise<string>>()

function cached(key: string, load: () => Promise<Blob>, mimeType?: string) {
  let pending = urlCache.get(key)
  if (!pending) {
    pending = load().then((blob) => URL.createObjectURL(mimeType ? new Blob([blob], { type: mimeType }) : blob))
    pending.catch(() => urlCache.delete(key))
    urlCache.set(key, pending)
  }
  return pending
}

// Thí sinh: audio/ảnh của đề và bản ghi âm của chính mình
export const studentMediaUrl = (mediaId: string, mimeType?: string) =>
  cached(`student:${mediaId}`, () => api.downloadStudentMedia(mediaId), mimeType)

// Giáo viên: audio/ảnh của đề và bản ghi âm của học sinh
export const teacherMediaUrl = (examId: string, mediaId: string, mimeType?: string) =>
  cached(`teacher:${mediaId}`, () => api.downloadExamMedia(examId, mediaId), mimeType)

// Giải phóng bộ nhớ khi rời phiên thi
export function clearMediaCache(prefix: 'student' | 'teacher') {
  for (const [key, pending] of urlCache) {
    if (!key.startsWith(`${prefix}:`)) continue
    urlCache.delete(key)
    pending.then((url) => URL.revokeObjectURL(url)).catch(() => undefined)
  }
}

// Định dạng ghi âm trình duyệt hỗ trợ: Chrome/Android/Firefox ghi Opus, Safari iOS ghi MP4/AAC
export function pickRecorderMime(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined
  const candidates = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4', 'audio/webm']
  return candidates.find((type) => MediaRecorder.isTypeSupported?.(type))
}

export const canRecordAudio = () => typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)

// Lỗi xin quyền micro thành thông báo dễ hiểu
export function microphoneErrorMessage(err: unknown) {
  const name = (err as { name?: string })?.name
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Trình duyệt đang chặn micro. Bấm biểu tượng ổ khoá cạnh thanh địa chỉ, cho phép Micro rồi thử lại.'
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'Không tìm thấy micro trên thiết bị này.'
  if (name === 'NotReadableError') return 'Micro đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi thử lại.'
  return 'Không mở được micro. Hãy kiểm tra thiết bị và thử lại.'
}

// Đọc thời lượng tệp âm thanh ngay trên trình duyệt (để hiển thị cho giáo viên và học sinh)
export function readAudioDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const audio = new Audio()
    let settled = false
    const done = (value: number | null) => {
      if (settled) return
      settled = true
      URL.revokeObjectURL(url)
      resolve(value)
    }
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? Math.round(audio.duration * 10) / 10 : null)
    audio.onerror = () => done(null)
    window.setTimeout(() => done(null), 5000)
    audio.src = url
  })
}

// Thanh mức âm lượng micro: trả về hàm dừng
export function watchLevel(stream: MediaStream, onLevel: (level: number) => void) {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!AudioCtx) return () => undefined
  const ctx = new AudioCtx()
  // Safari tạo AudioContext ở trạng thái tạm dừng nếu không nằm trong thao tác bấm
  void ctx.resume().catch(() => undefined)
  const source = ctx.createMediaStreamSource(stream)
  const analyser = ctx.createAnalyser()
  analyser.fftSize = 512
  source.connect(analyser)
  const data = new Uint8Array(analyser.fftSize)
  let frame = 0
  const tick = () => {
    analyser.getByteTimeDomainData(data)
    let sum = 0
    for (const v of data) sum += ((v - 128) / 128) ** 2
    onLevel(Math.min(1, Math.sqrt(sum / data.length) * 3))
    frame = requestAnimationFrame(tick)
  }
  tick()
  return () => {
    cancelAnimationFrame(frame)
    source.disconnect()
    void ctx.close().catch(() => undefined)
  }
}
