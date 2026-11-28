import type { Request } from 'express'
import { Prisma, UserRole } from '@prisma/client'
import { prisma } from '../../lib/prisma.js'
import { AppError } from '../../middleware/errorHandler.js'
import { DOCUMENT_KINDS, rawBody, readNamedFile, type UploadedFile } from '../../lib/files.js'

export type { UploadedFile }

export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_ASSIGNMENT_FILES = 5
export const MAX_SUBMISSION_FILES = 3

export const ACCEPTED_FILES_LABEL = 'PDF hoặc Word (.pdf, .doc, .docx)'

// Thông tin tệp trả về cho giao diện; không bao giờ kèm nội dung tệp trong danh sách
export const attachmentSelect = {
  id: true,
  fileName: true,
  mimeType: true,
  size: true,
  createdAt: true,
} satisfies Prisma.AttachmentSelect

export const attachmentList = { select: attachmentSelect, orderBy: { createdAt: 'asc' as const } }

// Tệp gửi lên dạng nhị phân thô (một tệp mỗi yêu cầu), tên tệp nằm ở ?name=.
// Đặt sau middleware xác thực để người lạ không làm máy chủ phải nhận 10 MB dữ liệu.
export const rawFileBody = rawBody(MAX_FILE_BYTES)

// Chỉ nhận PDF và Word; kiểm tra cả đuôi tệp lẫn chữ ký ở đầu tệp
export function readUploadedFile(req: Request): UploadedFile {
  return readNamedFile(req, DOCUMENT_KINDS, ACCEPTED_FILES_LABEL)
}

type Actor = { id: string; role: UserRole }

export class AttachmentsService {
  // Giáo viên của lớp và quản trị viên tải được mọi tệp của lớp.
  // Học sinh tải được tệp đề bài của lớp mình và tệp bài làm của chính mình.
  static async getForDownload(actor: Actor, attachmentId: string) {
    const file = await prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: {
        ...attachmentSelect,
        data: true,
        assignment: { select: { classroom: { select: { id: true, teacherId: true } } } },
        submission: {
          select: { studentId: true, assignment: { select: { classroom: { select: { id: true, teacherId: true } } } } },
        },
      },
    })
    const classroom = file?.assignment?.classroom ?? file?.submission?.assignment.classroom
    if (!file || !classroom) {
      throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Không tìm thấy tệp đính kèm.')
    }

    let allowed = actor.role === UserRole.ADMIN || classroom.teacherId === actor.id
    if (!allowed && actor.role === UserRole.STUDENT) {
      allowed = file.submission
        ? file.submission.studentId === actor.id
        : Boolean(
            await prisma.classMember.findUnique({
              where: { classId_studentId: { classId: classroom.id, studentId: actor.id } },
              select: { id: true },
            })
          )
    }
    // Không cho biết tệp có tồn tại hay không khi người xem không có quyền
    if (!allowed) {
      throw new AppError(404, 'ATTACHMENT_NOT_FOUND', 'Không tìm thấy tệp đính kèm.')
    }

    return { fileName: file.fileName, mimeType: file.mimeType, data: Buffer.from(file.data) }
  }
}
