import { env } from '../config/env.js'

// Nơi lưu nội dung media của đề thi (audio, ảnh, bản ghi âm).
// Nghiệp vụ chỉ gọi qua driver này nên sau có thể chuyển sang kho ngoài (S3, Cloudflare R2)
// mà không phải sửa các service. Khi đó cần thêm việc dọn object, vì cascade của Postgres
// chỉ xoá bản ghi chứ không xoá được tệp ở kho ngoài.

export type StoredMedia = { storage: string; storageKey: string | null; data: Uint8Array | null }

interface MediaStorageDriver {
  // Các cột cần ghi vào bản ghi ExamMedia
  save(data: Buffer): Promise<StoredMedia>
  load(media: StoredMedia): Promise<Buffer>
}

// Lưu thẳng trong cột bytea như tệp đính kèm bài tập (Render gói miễn phí không có ổ đĩa lâu dài)
const dbDriver: MediaStorageDriver = {
  async save(data) {
    return { storage: 'db', storageKey: null, data }
  },
  async load(media) {
    if (!media.data) throw new Error(`Media lưu ở "${media.storage}" nhưng không có dữ liệu trong database`)
    return Buffer.from(media.data)
  },
}

const drivers: Record<string, MediaStorageDriver> = { db: dbDriver }

export const mediaStorage = {
  save: (data: Buffer) => drivers[env.STORAGE_DRIVER]!.save(data),
  load: (media: StoredMedia) => {
    const driver = drivers[media.storage]
    if (!driver) throw new Error(`Chưa hỗ trợ kho lưu trữ "${media.storage}"`)
    return driver.load(media)
  },
}

// Cache audio/ảnh của đề trong RAM. Cả phòng thi tải cùng một tệp gần như cùng lúc khi kỳ thi bắt đầu;
// không có cache thì mỗi yêu cầu tạo một bản sao tệp trong bộ nhớ (Render free chỉ có 512 MB)
// và kéo lại từ database. Media của đề không sửa được khi kỳ thi đang diễn ra nên cache luôn đúng;
// khi giáo viên thay hoặc xoá tệp thì gọi forget().
class BufferCache {
  private items = new Map<string, Buffer>()
  private loading = new Map<string, Promise<Buffer>>()
  private bytes = 0

  constructor(private maxBytes: number) {}

  async get(id: string, load: () => Promise<Buffer>): Promise<Buffer> {
    const hit = this.items.get(id)
    if (hit) {
      // Đưa lên cuối để là mục dùng gần nhất
      this.items.delete(id)
      this.items.set(id, hit)
      return hit
    }
    // Nhiều yêu cầu cùng lúc dùng chung một lần đọc database
    let pending = this.loading.get(id)
    if (!pending) {
      pending = load()
        .then((buf) => {
          this.put(id, buf)
          return buf
        })
        .finally(() => this.loading.delete(id))
      this.loading.set(id, pending)
    }
    return pending
  }

  forget(id: string) {
    const buf = this.items.get(id)
    if (buf) {
      this.bytes -= buf.length
      this.items.delete(id)
    }
  }

  private put(id: string, buf: Buffer) {
    if (buf.length > this.maxBytes) return
    this.forget(id)
    this.items.set(id, buf)
    this.bytes += buf.length
    for (const [key, value] of this.items) {
      if (this.bytes <= this.maxBytes) break
      this.items.delete(key)
      this.bytes -= value.length
    }
  }
}

export const sectionMediaCache = new BufferCache(64 * 1024 * 1024)
