// File mẫu để giáo viên soạn đề rồi nhập vào hệ thống

const headerStyle = { fontWeight: 'bold', backgroundColor: '#EDF1FF' } as const

export async function downloadExcelTemplate() {
  const { default: writeExcelFile } = await import('write-excel-file/browser')
  const header = ['Chủ đề', 'Câu hỏi', 'A', 'B', 'C', 'D', 'E', 'F', 'Đáp án đúng', 'Điểm'].map((value) => ({ value, ...headerStyle }))
  const rows = [
    ['Địa lý', 'Thủ đô của Việt Nam là gì?', 'Hà Nội', 'Huế', 'Đà Nẵng', 'TP. Hồ Chí Minh', '', '', 'A', 1],
    ['Toán', '2 + 3 bằng bao nhiêu?', '4', '5', '6', '', '', '', 'B', 1],
    ['Toán', 'Số nào là số nguyên tố?', '4', '6', '7', '9', '', '', 'C', 1],
    // Để trống phương án và đáp án: câu tự luận
    ['Toán', 'Giải thích vì sao 7 là số nguyên tố.', '', '', '', '', '', '', '', 2],
    // Để trống phương án nhưng ghi đáp án: câu điền từ (nhiều đáp án ngăn cách bằng |)
    ['Tiếng Anh', 'Complete: She ___ (go) to school every day.', '', '', '', '', '', '', 'goes', 1],
    ['Tiếng Anh', 'Where does Tom work?', '', '', '', '', '', '', 'library | the library | at the library', 1],
  ]
  await writeExcelFile([header, ...rows], {
    columns: [{ width: 14 }, { width: 48 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 12 }, { width: 12 }, { width: 13 }, { width: 8 }],
  }).toFile('mau-nhap-de-thi.xlsx')
}

export const TEXT_TEMPLATE = `Chủ đề: Địa lý
Câu 1: Thủ đô của Việt Nam là gì?
A. Hà Nội
B. Huế
C. Đà Nẵng
D. TP. Hồ Chí Minh
Đáp án: A

Chủ đề: Toán
Câu 2: 2 + 3 bằng bao nhiêu?
A. 4
*B. 5
C. 6

Câu 3: 3 × 3 bằng bao nhiêu?
A. 6     B. 8     C. 9     D. 12
Đáp án: C

Câu 4 (2 điểm): Giải thích vì sao 7 là số nguyên tố.

Chủ đề: Tiếng Anh
Câu 5: Complete: She ___ (go) to school every day.
Đáp án: goes

Câu 6: Where does Tom work?
Đáp án: library | the library | at the library
`

export function downloadTextTemplate() {
  // BOM để Notepad/Word trên Windows nhận đúng tiếng Việt
  const blob = new Blob(['﻿' + TEXT_TEMPLATE.replace(/\n/g, '\r\n')], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'mau-nhap-de-thi.txt'
  link.click()
  URL.revokeObjectURL(url)
}
