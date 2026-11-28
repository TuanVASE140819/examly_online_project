import { ExamStatus, MediaKind, Prisma, Skill, UserRole } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { AppError } from '../../middleware/errorHandler.js'
import { mediaStorage, sectionMediaCache } from '../../lib/storage.js'
import type { UploadedFile } from '../../lib/files.js'
import type { CreateSectionInput, UpdateSectionInput } from './sections.schemas.js'

export type Actor = { id: string; role: UserRole }

// Thông tin media trả về cho giao diện; không bao giờ kèm nội dung tệp
export const mediaMetaSelect = {
  id: true,
  kind: true,
  fileName: true,
  mimeType: true,
  size: true,
  durationSeconds: true,
  createdAt: true,
} satisfies Prisma.ExamMediaSelect

const sectionInclude = {
  media: { where: { kind: { in: [MediaKind.SECTION_AUDIO, MediaKind.SECTION_IMAGE] } }, select: mediaMetaSelect },
} satisfies Prisma.ExamSectionInclude

type SectionWithMedia = Prisma.ExamSectionGetPayload<{ include: typeof sectionInclude }>

export function toTeacherSection(s: SectionWithMedia) {
  return {
    id: s.id,
    skill: s.skill,
    title: s.title,
    instructions: s.instructions,
    passage: s.passage,
    position: s.position,
    maxPlays: s.maxPlays,
    allowSeek: s.allowSeek,
    audio: s.media.find((m) => m.kind === MediaKind.SECTION_AUDIO) ?? null,
    image: s.media.find((m) => m.kind === MediaKind.SECTION_IMAGE) ?? null,
  }
}

// Giáo viên chủ đề (hoặc quản trị viên) mới thao tác được với đề.
// editable: chỉ cho sửa đề khi kỳ thi chưa bắt đầu.
export async function loadOwnedExam(actor: Actor, examId: string, editable = false) {
  const exam = await prisma.exam.findUnique({ where: { id: examId } })
  if (!exam) {
    throw new AppError(404, 'EXAM_NOT_FOUND', 'Không tìm thấy kỳ thi.')
  }
  if (actor.role !== UserRole.ADMIN && exam.ownerId !== actor.id) {
    throw new AppError(403, 'FORBIDDEN', 'Bạn không có quyền với đề thi của kỳ thi này.')
  }
  if (editable && exam.status !== ExamStatus.WAITING && exam.status !== ExamStatus.DRAFT) {
    throw new AppError(409, 'INVALID_EXAM_STATE', 'Không thể sửa đề khi kỳ thi đã bắt đầu hoặc kết thúc.')
  }
  return exam
}

async function findSection(examId: string, sectionId: string) {
  const section = await prisma.examSection.findFirst({ where: { id: sectionId, examId } })
  if (!section) {
    throw new AppError(404, 'SECTION_NOT_FOUND', 'Không tìm thấy phần thi trong đề này.')
  }
  return section
}

// Thời lượng audio do trình duyệt đọc được gửi kèm ở ?duration= (giây), chỉ để hiển thị
export function parseDuration(raw: unknown): number | null {
  const value = Number(raw)
  return Number.isFinite(value) && value > 0 && value < 6 * 3600 ? Math.round(value * 10) / 10 : null
}

export class SectionsService {
  static async listForExam(examId: string) {
    const sections = await prisma.examSection.findMany({ where: { examId }, orderBy: { position: 'asc' }, include: sectionInclude })
    return sections.map(toTeacherSection)
  }

  static async create(actor: Actor, examId: string, data: CreateSectionInput) {
    await loadOwnedExam(actor, examId, true)
    const max = await prisma.examSection.aggregate({ where: { examId }, _max: { position: true } })
    const section = await prisma.examSection.create({
      data: {
        examId,
        skill: data.skill,
        title: data.title,
        instructions: data.instructions || null,
        passage: data.passage || null,
        maxPlays: data.skill === Skill.LISTENING ? data.maxPlays : 0,
        allowSeek: data.allowSeek,
        position: (max._max.position ?? 0) + 1,
      },
      include: sectionInclude,
    })

    await prisma.auditLog.create({
      data: { examId, actorId: actor.id, action: 'SECTION_CREATED', metadata: { sectionId: section.id, skill: section.skill } },
    })

    return { section: toTeacherSection(section) }
  }

  static async update(actor: Actor, examId: string, sectionId: string, data: UpdateSectionInput) {
    await loadOwnedExam(actor, examId, true)
    const current = await findSection(examId, sectionId)
    const section = await prisma.examSection.update({
      where: { id: sectionId },
      data: {
        title: data.title,
        instructions: data.instructions === undefined ? undefined : data.instructions || null,
        passage: data.passage === undefined ? undefined : data.passage || null,
        maxPlays: current.skill === Skill.LISTENING ? data.maxPlays : undefined,
        allowSeek: data.allowSeek,
      },
      include: sectionInclude,
    })
    return { section: toTeacherSection(section) }
  }

  // Xoá phần kéo theo câu hỏi và media của phần (cascade)
  static async remove(actor: Actor, examId: string, sectionId: string) {
    await loadOwnedExam(actor, examId, true)
    await findSection(examId, sectionId)
    const media = await prisma.examMedia.findMany({ where: { sectionId }, select: { id: true } })
    await prisma.examSection.delete({ where: { id: sectionId } })
    media.forEach((m) => sectionMediaCache.forget(m.id))

    await prisma.auditLog.create({ data: { examId, actorId: actor.id, action: 'SECTION_DELETED', metadata: { sectionId } } })
    return { ok: true }
  }

  static async reorder(actor: Actor, examId: string, sectionIds: string[]) {
    await loadOwnedExam(actor, examId, true)
    const existing = await prisma.examSection.findMany({ where: { examId }, select: { id: true } })
    const unique = new Set(sectionIds)
    if (unique.size !== sectionIds.length || existing.length !== sectionIds.length || existing.some((s) => !unique.has(s.id))) {
      throw new AppError(400, 'INVALID_ORDER', 'Danh sách phần không khớp với đề thi. Vui lòng tải lại trang.')
    }

    // Hai bước để không vướng ràng buộc duy nhất (examId, position) khi đổi chỗ
    await prisma.$transaction(async (tx) => {
      for (const [i, id] of sectionIds.entries()) {
        await tx.examSection.update({ where: { id }, data: { position: -(i + 1) } })
      }
      for (const [i, id] of sectionIds.entries()) {
        await tx.examSection.update({ where: { id }, data: { position: i + 1 } })
      }
    })

    return { sections: await SectionsService.listForExam(examId) }
  }

  // Tải lên (hoặc thay) audio của phần Nghe / ảnh minh hoạ của phần
  static async uploadMedia(
    actor: Actor,
    examId: string,
    sectionId: string,
    kind: 'SECTION_AUDIO' | 'SECTION_IMAGE',
    file: UploadedFile,
    durationSeconds: number | null
  ) {
    await loadOwnedExam(actor, examId, true)
    const section = await findSection(examId, sectionId)
    if (kind === MediaKind.SECTION_AUDIO && section.skill !== Skill.LISTENING) {
      throw new AppError(400, 'AUDIO_NOT_ALLOWED', 'Chỉ phần Nghe mới có tệp âm thanh.')
    }

    const stored = await mediaStorage.save(file.data)
    const { media, replacedId } = await prisma.$transaction(async (tx) => {
      const old = await tx.examMedia.findFirst({ where: { sectionId, kind }, select: { id: true } })
      if (old) await tx.examMedia.delete({ where: { id: old.id } })
      const media = await tx.examMedia.create({
        data: {
          examId,
          sectionId,
          kind,
          fileName: file.fileName,
          mimeType: file.mimeType,
          size: file.size,
          durationSeconds: kind === MediaKind.SECTION_AUDIO ? durationSeconds : null,
          ...stored,
        },
        select: mediaMetaSelect,
      })
      return { media, replacedId: old?.id ?? null }
    })
    if (replacedId) sectionMediaCache.forget(replacedId)

    await prisma.auditLog.create({
      data: { examId, actorId: actor.id, action: 'SECTION_MEDIA_UPLOADED', metadata: { sectionId, kind, size: file.size } },
    })

    return { media }
  }

  static async removeMedia(actor: Actor, examId: string, sectionId: string, kind: 'SECTION_AUDIO' | 'SECTION_IMAGE') {
    await loadOwnedExam(actor, examId, true)
    await findSection(examId, sectionId)
    const media = await prisma.examMedia.findMany({ where: { sectionId, kind }, select: { id: true } })
    await prisma.examMedia.deleteMany({ where: { sectionId, kind } })
    media.forEach((m) => sectionMediaCache.forget(m.id))
    return { ok: true }
  }
}
