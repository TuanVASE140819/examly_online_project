import express, { type Request } from 'express'
import { AppError } from '../middleware/errorHandler.js'

// Kiểm tra tệp tải lên bằng cả đuôi tệp lẫn chữ ký ở đầu tệp (magic bytes),
// để tệp khác bị đổi đuôi không lọt vào hệ thống.

export type FileKind = {
  ext: string
  mime: string
  matches: (d: Buffer) => boolean
}

const startsWith = (d: Buffer, bytes: number[], offset = 0) =>
  d.length >= offset + bytes.length && bytes.every((b, i) => d[offset + i] === b)

const ascii = (d: Buffer, text: string, offset = 0) => d.subarray(offset, offset + text.length).toString('latin1') === text

// Các chữ ký dùng chung
const isMp3 = (d: Buffer) => ascii(d, 'ID3') || (d.length >= 2 && d[0] === 0xff && (d[1]! & 0xe0) === 0xe0)
// MP4 / M4A: hộp "ftyp" nằm ở byte 4–8
const isMp4 = (d: Buffer) => ascii(d, 'ftyp', 4)
const isWav = (d: Buffer) => ascii(d, 'RIFF') && ascii(d, 'WAVE', 8)
const isOgg = (d: Buffer) => ascii(d, 'OggS')
// WebM / Matroska: phần đầu EBML
const isWebm = (d: Buffer) => startsWith(d, [0x1a, 0x45, 0xdf, 0xa3])
const isPng = (d: Buffer) => startsWith(d, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const isJpeg = (d: Buffer) => startsWith(d, [0xff, 0xd8, 0xff])
const isWebp = (d: Buffer) => ascii(d, 'RIFF') && ascii(d, 'WEBP', 8)

export const DOCUMENT_KINDS: FileKind[] = [
  { ext: '.pdf', mime: 'application/pdf', matches: (d) => d.subarray(0, 1024).includes('%PDF-') },
  {
    ext: '.docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    // .docx là tệp nén ZIP
    matches: (d) => startsWith(d, [0x50, 0x4b, 0x03, 0x04]),
  },
  {
    ext: '.doc',
    mime: 'application/msword',
    // Word 97-2003 dùng định dạng OLE
    matches: (d) => startsWith(d, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  },
]

// Audio đề Nghe do giáo viên tải lên
export const AUDIO_KINDS: FileKind[] = [
  { ext: '.mp3', mime: 'audio/mpeg', matches: isMp3 },
  { ext: '.m4a', mime: 'audio/mp4', matches: isMp4 },
  { ext: '.wav', mime: 'audio/wav', matches: isWav },
  { ext: '.ogg', mime: 'audio/ogg', matches: isOgg },
]

export const IMAGE_KINDS: FileKind[] = [
  { ext: '.png', mime: 'image/png', matches: isPng },
  { ext: '.jpg', mime: 'image/jpeg', matches: isJpeg },
  { ext: '.jpeg', mime: 'image/jpeg', matches: isJpeg },
  { ext: '.webp', mime: 'image/webp', matches: isWebp },
]

// Bản ghi âm từ MediaRecorder: Chrome/Android ghi WebM, Firefox ghi Ogg hoặc WebM, Safari iOS ghi MP4.
// Không có tên tệp nên chỉ nhận diện theo nội dung.
export const RECORDING_KINDS: FileKind[] = [
  { ext: '.webm', mime: 'audio/webm', matches: isWebm },
  { ext: '.ogg', mime: 'audio/ogg', matches: isOgg },
  { ext: '.m4a', mime: 'audio/mp4', matches: isMp4 },
  { ext: '.wav', mime: 'audio/wav', matches: isWav },
]

export const kindsLabel = (kinds: FileKind[]) => Array.from(new Set(kinds.map((k) => k.ext))).join(', ')

export function cleanFileName(raw: unknown) {
  const name = String(raw ?? '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .normalize('NFC')
    .trim()
  if (name.length <= 180) return name
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot) : ''
  return name.slice(0, 180 - ext.length) + ext
}

export type UploadedFile = { fileName: string; mimeType: string; size: number; data: Buffer }

// Thân yêu cầu là nội dung tệp dạng nhị phân thô (một tệp mỗi yêu cầu).
// Đặt sau middleware xác thực để người lạ không làm máy chủ phải nhận cả tệp.
export const rawBody = (limitBytes: number) => express.raw({ type: () => true, limit: limitBytes })

function requireBody(req: Request, label: string): Buffer {
  const data = req.body
  if (!Buffer.isBuffer(data) || data.length === 0) {
    throw new AppError(400, 'EMPTY_FILE', `Tệp ${label} trống.`)
  }
  return data
}

// Tệp có tên ở ?name=: đuôi tệp phải thuộc danh sách và nội dung phải khớp đuôi
export function readNamedFile(req: Request, kinds: FileKind[], acceptedLabel: string): UploadedFile {
  const fileName = cleanFileName(req.query['name'])
  if (!fileName) {
    throw new AppError(400, 'FILE_NAME_REQUIRED', 'Thiếu tên tệp tải lên.')
  }
  const data = requireBody(req, fileName)

  const kind = kinds.find((k) => fileName.toLowerCase().endsWith(k.ext))
  if (!kind) {
    throw new AppError(415, 'UNSUPPORTED_FILE', `Chỉ nhận tệp ${acceptedLabel}.`)
  }
  if (!kind.matches(data)) {
    throw new AppError(415, 'UNSUPPORTED_FILE', `Tệp ${fileName} không phải tệp ${kind.ext.slice(1).toUpperCase()} hợp lệ.`)
  }

  return { fileName, mimeType: kind.mime, size: data.length, data }
}

// Tệp không có tên (bản ghi âm): nhận diện loại tệp theo nội dung
export function readDetectedFile(req: Request, kinds: FileKind[], baseName: string, acceptedLabel: string): UploadedFile {
  const data = requireBody(req, baseName)
  const kind = kinds.find((k) => k.matches(data))
  if (!kind) {
    throw new AppError(415, 'UNSUPPORTED_FILE', `Chỉ nhận ${acceptedLabel}.`)
  }
  return { fileName: `${baseName}${kind.ext}`, mimeType: kind.mime, size: data.length, data }
}
