import * as XLSX from 'xlsx';

/**
 * Generates and downloads a standard multi-school timetable Excel template (.xlsx)
 * that any student or club can fill in and import directly.
 */
export function downloadStandardTemplateXlsx(): void {
  const tkbRows: unknown[][] = [
    [
      'Mã HP',
      'Tên HP',
      'Tín chỉ',
      'Mã lớp',
      'Loại lớp',
      'Thứ',
      'Tiết BĐ',
      'Tiết KT',
      'Thời gian',
      'Phòng',
      'Tuần',
      'Giảng viên',
      'Ghi chú',
    ],
    [
      'INT101',
      'Nhập môn lập trình',
      3,
      'INT101-01',
      'LT',
      2,
      1,
      3,
      '07:00-09:30',
      'A1-302',
      '1-15',
      'Nguyễn Văn A',
      'Lớp mẫu 1',
    ],
    [
      'INT101',
      'Nhập môn lập trình',
      3,
      'INT101-02',
      'LT',
      4,
      7,
      9,
      '13:00-15:30',
      'B2-204',
      '1-15',
      'Trần Thị B',
      'Lớp mẫu 2',
    ],
    [
      'ECO201',
      'Kinh tế vi mô',
      3,
      'ECO201-01',
      'LT',
      3,
      4,
      6,
      '09:45-12:15',
      'C3-105',
      '1-15',
      'Lê Văn C',
      'Hoặc dùng cột Thời gian',
    ],
    [
      'ENG102',
      'Tiếng Anh chuyên ngành',
      2,
      'ENG102-01',
      'LT',
      5,
      1,
      2,
      '07:00-08:50',
      'D1-401',
      '1-15',
      'Phạm Thị D',
      '',
    ],
  ];

  const guideRows: unknown[][] = [
    ['Cột', 'Bắt buộc?', 'Định dạng hỗ trợ', 'Ví dụ'],
    ['Mã HP', 'Có', 'Mã môn học bất kỳ', 'INT101, MI1121, QTKD101'],
    ['Tên HP', 'Nên có', 'Tên đầy đủ của môn học', 'Nhập môn lập trình'],
    ['Tín chỉ', 'Không', 'Số tín chỉ', '2, 3, 4'],
    ['Mã lớp', 'Có', 'Mã lớp học phần hoặc số nhóm', '159908, INT101-01, 01'],
    ['Loại lớp', 'Không', 'LT, BT, TH, TN, LT+BT...', 'LT, TH'],
    ['Thứ', 'Có', '2..7, CN, T2..T7, Thứ hai..Chủ nhật', '2, T5, CN'],
    ['Tiết BĐ / Tiết KT', 'Có (nếu thiếu Thời gian)', 'Số tiết bắt đầu & kết thúc', '1 và 3, hoặc 7 và 9'],
    ['Thời gian', 'Có (nếu thiếu Tiết)', 'Giờ học hoặc Ca/Slot/Khoảng tiết', '07:00-09:30, Ca 1, 1-3'],
    ['Phòng', 'Không', 'Phòng học / giảng đường', 'A1-302, Online'],
    ['Tuần', 'Không', 'Khoảng tuần, chuỗi Edusoft, chẵn/lẻ', '1-15, 123456789012345'],
    ['Giảng viên', 'Không', 'Tên giảng viên', 'Nguyễn Văn A'],
    ['Ghi chú', 'Không', 'Ghi chú tùy ý', ''],
  ];

  const wb = XLSX.utils.book_new();
  const wsTkb = XLSX.utils.aoa_to_sheet(tkbRows);
  wsTkb['!cols'] = [
    { wch: 12 },
    { wch: 28 },
    { wch: 9 },
    { wch: 14 },
    { wch: 10 },
    { wch: 7 },
    { wch: 9 },
    { wch: 9 },
    { wch: 14 },
    { wch: 12 },
    { wch: 14 },
    { wch: 18 },
    { wch: 24 },
  ];

  const wsGuide = XLSX.utils.aoa_to_sheet(guideRows);
  wsGuide['!cols'] = [{ wch: 18 }, { wch: 22 }, { wch: 36 }, { wch: 26 }];

  XLSX.utils.book_append_sheet(wb, wsTkb, 'TKB');
  XLSX.utils.book_append_sheet(wb, wsGuide, 'Huong_dan');
  XLSX.writeFile(wb, 'Mau_TKB_Chuan.xlsx');
}
