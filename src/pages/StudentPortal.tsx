import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Check,
  CheckCircle2,
  Clock3,
  Flag,
  GraduationCap,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import { api, toStudentStatus } from '../api/client'
import { socketClient } from '../api/socket'
import type { AuthUser, QuestionItem, RecordingInfo, StudentSection, StudentSession, SubmissionResult } from '../api/types'
import { ExamlyLogo } from '../components/Logo'
import { DeviceCheck } from '../components/skills/DeviceCheck'
import { ListeningPlayer } from '../components/skills/ListeningPlayer'
import { MediaImage, ReadingPassage, SkillChip, SkillScores } from '../components/skills/SkillBits'
import { SpeakingRecorder } from '../components/skills/SpeakingRecorder'
import { WritingBox } from '../components/skills/WritingBox'
import { clearMediaCache, studentMediaUrl } from '../lib/examMedia'
import { useScreenshotGuard, type ScreenshotMethod } from '../lib/lockdown'
import { formatCountdown, formatPoints, formatScore, statusLabels } from '../lib/format'

type StudentPage = 'loading' | 'join' | 'waiting' | 'exam' | 'result'

type ViolationEvent = 'TAB_HIDDEN' | 'DEVTOOLS_OPEN' | 'SCREENSHOT_ATTEMPT' | 'LARGE_PASTE'

const violationText: Record<ViolationEvent, { title: string; detail: string }> = {
  TAB_HIDDEN: { title: 'Đã ghi nhận sự kiện rời trang', detail: 'Hệ thống ghi nhận trang thi bị ẩn.' },
  DEVTOOLS_OPEN: { title: 'Đã ghi nhận việc mở công cụ nhà phát triển', detail: 'Hệ thống phát hiện F12 / DevTools được mở trong giờ thi.' },
  SCREENSHOT_ATTEMPT: { title: 'Đã ghi nhận thao tác chụp màn hình', detail: 'Không được chụp màn hình trong giờ thi.' },
  LARGE_PASTE: { title: 'Đã ghi nhận việc dán đoạn văn dài', detail: 'Hệ thống ghi nhận một đoạn văn dài được dán vào bài làm.' },
}

// Hết giờ hoặc nộp bài: chờ bản ghi âm đang lưu tối đa chừng này rồi vẫn nộp
const RECORDING_FLUSH_TIMEOUT_MS = 8000

const escapeXml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// Nhãn chìm lặp lại tên, email và mã phòng của học sinh phủ lên đề thi:
// ảnh chụp hay ảnh chụp bằng điện thoại bị lộ ra ngoài vẫn truy được người chụp.
function watermarkImage(label: string) {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="340" height="190">` +
    `<text x="170" y="95" text-anchor="middle" transform="rotate(-22 170 95)" fill="#17233c" fill-opacity="0.08" ` +
    `font-family="Be Vietnam Pro, Segoe UI, sans-serif" font-size="13" font-weight="600">${escapeXml(label)}</text></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`
}

const pageLabels: Record<StudentPage, string> = {
  loading: 'Phòng thi',
  join: 'Tham gia thi',
  waiting: 'Phòng chờ',
  exam: 'Đang làm bài',
  result: 'Kết quả',
}

interface Props {
  user: AuthUser
  notify: (message: string) => void
  onPageChange: (label: string) => void
  devtoolsOpen: boolean
}

export function StudentPortal({ user, notify, onPageChange, devtoolsOpen }: Props) {
  const [page, setPage] = useState<StudentPage>(() => (api.getParticipantToken() ? 'loading' : 'join'))
  const [session, setSession] = useState<StudentSession | null>(null)
  const [joinClass, setJoinClass] = useState('')
  const [joinCode, setJoinCode] = useState('EXAM-')
  const [joinError, setJoinError] = useState('')
  const [joining, setJoining] = useState(false)
  const [opening, setOpening] = useState(false)
  const [questions, setQuestions] = useState<QuestionItem[]>([])
  const [sections, setSections] = useState<StudentSection[]>([])
  const [recordings, setRecordings] = useState<Record<string, RecordingInfo>>({})
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [texts, setTexts] = useState<Record<string, string>>({})
  const [questionIndex, setQuestionIndex] = useState(0)
  const [deadline, setDeadline] = useState(0)
  const [secondsLeft, setSecondsLeft] = useState(0)
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [showSubmit, setShowSubmit] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [tabWarning, setTabWarning] = useState<ViolationEvent | null>(null)
  const [result, setResult] = useState<SubmissionResult | null>(null)
  const submittingRef = useRef(false)
  const textsRef = useRef(texts)
  textsRef.current = texts
  // Câu tự luận được lưu khi học sinh ngừng gõ một lúc thay vì sau mỗi phím
  const textTimers = useRef(new Map<string, number>())
  // Câu Nói: hàm "dừng ghi và chờ lưu xong" của từng bản ghi, gọi trước khi nộp bài
  const recorderFlushes = useRef(new Map<string, () => Promise<void>>())

  const isAnswered = (q: QuestionItem) =>
    q.type === 'SPEAKING'
      ? Boolean(recordings[q.id])
      : q.type === 'ESSAY' || q.type === 'SHORT_ANSWER'
        ? Boolean(texts[q.id]?.trim())
        : Boolean(answers[q.id])
  const answeredCount = questions.filter(isAnswered).length
  const hasEssay = questions.some((q) => q.type === 'ESSAY' || q.type === 'SPEAKING')
  const hasSpeaking = questions.some((q) => q.type === 'SPEAKING')
  const currentQuestion = questions[questionIndex]
  const currentSection = currentQuestion?.sectionId ? (sections.find((s) => s.id === currentQuestion.sectionId) ?? null) : null
  const listeningSections = sections.filter((s) => s.skill === 'LISTENING' && s.audio)

  // Danh sách câu bên trái nhóm theo phần (số câu đánh liên tục toàn đề)
  const navGroups = useMemo(() => {
    const groups: { key: string; section: StudentSection | null; items: { q: QuestionItem; index: number }[] }[] = []
    questions.forEach((q, index) => {
      const last = groups[groups.length - 1]
      if (last && last.key === (q.sectionId ?? 'general')) last.items.push({ q, index })
      else groups.push({ key: q.sectionId ?? 'general', section: sections.find((s) => s.id === q.sectionId) ?? null, items: [{ q, index }] })
    })
    return groups
  }, [questions, sections])

  const registerFlush = useCallback((key: string, flush: (() => Promise<void>) | null) => {
    if (flush) recorderFlushes.current.set(key, flush)
    else recorderFlushes.current.delete(key)
  }, [])

  // Dừng các bản ghi đang chạy và chờ lưu xong (có giới hạn thời gian để vẫn nộp được bài)
  const flushRecordings = () => {
    const pending = Array.from(recorderFlushes.current.values()).map((flush) => flush().catch(() => undefined))
    if (!pending.length) return Promise.resolve()
    return Promise.race([Promise.all(pending).then(() => undefined), new Promise<void>((r) => window.setTimeout(r, RECORDING_FLUSH_TIMEOUT_MS))])
  }

  useEffect(() => {
    onPageChange(pageLabels[page])
  }, [page])

  const leaveSession = () => {
    api.setParticipantToken(null)
    socketClient.disconnect()
    setSession(null)
    textTimers.current.forEach((timer) => window.clearTimeout(timer))
    textTimers.current.clear()
    setQuestions([])
    setSections([])
    setRecordings({})
    recorderFlushes.current.clear()
    clearMediaCache('student')
    setAnswers({})
    setTexts({})
    setResult(null)
    setTabWarning(null)
    setShowSubmit(false)
    setPage('join')
  }

  const showResult = async () => {
    const current = await api.getCurrentSubmission()
    setResult(current.submission)
    setPage('result')
  }

  const openExam = async (s: StudentSession) => {
    setOpening(true)
    try {
      // Lấy đề trước: máy chủ chuyển thí sinh sang IN_PROGRESS khi phát đề
      const content = await api.getStudentQuestions(s.examId)
      const current = await api.getCurrentSubmission()
      if (current.submitted) {
        setResult(current.submission)
        setPage('result')
        return
      }
      const saved: Record<string, string> = {}
      for (const [questionId, optionId] of Object.entries(current.answers)) {
        if (optionId) saved[questionId] = optionId
      }
      setQuestions(content.questions)
      // Lượt nghe do máy chủ đếm: tải lại trang không lấy lại được lượt đã dùng
      setSections(content.sections.map((sec) => ({ ...sec, playsUsed: Math.max(sec.playsUsed, current.plays?.[sec.id] ?? 0) })))
      setRecordings(current.recordings ?? {})
      setAnswers(saved)
      setTexts(current.textAnswers ?? {})
      setQuestionIndex(0)
      setDeadline(Date.now() + current.secondsRemaining * 1000)
      setSecondsLeft(current.secondsRemaining)
      setSaveState('idle')
      setTabWarning(null)
      setSession((prev) => prev && { ...prev, status: 'in_progress' })
      setPage('exam')
    } catch (err: any) {
      notify(err.message)
    } finally {
      setOpening(false)
    }
  }

  // Đồng bộ phiên thi với máy chủ và điều hướng tới đúng màn hình
  const syncSession = async (): Promise<StudentSession | null> => {
    try {
      const s = await api.getStudentSession()
      setSession(s)
      socketClient.connect(api.getParticipantToken()!)
      socketClient.subscribeExam(s.examId)
      if (s.status === 'submitted' || s.status === 'absent' || s.examStatus === 'ended' || s.examStatus === 'cancelled') {
        await showResult()
      } else if (s.status === 'in_progress' && s.examStatus === 'active') {
        await openExam(s)
      } else {
        setPage('waiting')
      }
      return s
    } catch (err: any) {
      notify(err.message)
      if (err.status) leaveSession()
      else setPage((p) => (p === 'loading' ? 'join' : p))
      return null
    }
  }

  const submitExam = async (reason: 'MANUAL' | 'TIMEOUT') => {
    if (submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    try {
      await flushRecordings()
      await flushTextSaves()
      const submission = await api.submitExam(reason)
      setResult(submission)
      setSession((prev) => prev && { ...prev, status: 'submitted', score: submission.score ?? undefined })
      setShowSubmit(false)
      setPage('result')
      notify(
        reason === 'TIMEOUT'
          ? 'Hết giờ — bài làm đã được tự động nộp.'
          : !submission.resultsPublished
            ? 'Đã nộp bài. Điểm sẽ hiện khi giáo viên công bố.'
            : submission.pendingEssays
              ? 'Đã nộp bài. Phần tự luận / Nói đang chờ giáo viên chấm.'
              : 'Đã nộp bài. Máy chủ đã chấm điểm.'
      )
    } catch (err: any) {
      notify(err.message)
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  // Ref để timer và listener socket luôn gọi phiên bản hàm mới nhất
  const syncRef = useRef(syncSession)
  const submitRef = useRef(submitExam)
  syncRef.current = syncSession
  submitRef.current = submitExam

  useEffect(() => {
    if (api.getParticipantToken()) void syncRef.current()
  }, [])

  useEffect(() => {
    const onApproved = () => {
      setSession((prev) => prev && { ...prev, status: 'approved' })
      notify('Bạn đã được giáo viên duyệt vào phòng thi!')
    }
    const onRejected = () => {
      setSession((prev) => prev && { ...prev, status: 'rejected' })
      notify('Yêu cầu vào phòng của bạn đã bị từ chối.')
    }
    const onStatusChanged = (p: { status: string }) => {
      setSession((prev) => prev && { ...prev, status: toStudentStatus(p.status) })
    }
    const onStarted = () => {
      setSession((prev) => prev && { ...prev, examStatus: 'active' })
      notify('Kỳ thi đã bắt đầu!')
    }
    const onEnded = () => {
      notify('Kỳ thi đã kết thúc.')
      void syncRef.current()
    }
    const onGraded = (p: { pendingEssays: number }) => {
      api
        .getCurrentSubmission()
        .then((current) => setResult(current.submission))
        .catch(() => undefined)
      if (!p.pendingEssays) notify('Giáo viên đã chấm xong bài tự luận của bạn.')
    }
    // Giáo viên công bố (hoặc ẩn) điểm: tải lại kết quả từ máy chủ
    const onResultsPublished = (p: { published: boolean }) => {
      api
        .getCurrentSubmission()
        .then((current) => setResult(current.submission))
        .catch(() => undefined)
      if (p.published) notify('Giáo viên đã công bố điểm bài thi!')
    }

    socketClient.on('participant:approved', onApproved)
    socketClient.on('participant:rejected', onRejected)
    socketClient.on('participant:status-changed', onStatusChanged)
    socketClient.on('exam:started', onStarted)
    socketClient.on('exam:ended', onEnded)
    socketClient.on('submission:graded', onGraded)
    socketClient.on('exam:results-published', onResultsPublished)
    return () => {
      socketClient.off('participant:approved', onApproved)
      socketClient.off('participant:rejected', onRejected)
      socketClient.off('participant:status-changed', onStatusChanged)
      socketClient.off('exam:started', onStarted)
      socketClient.off('exam:ended', onEnded)
      socketClient.off('submission:graded', onGraded)
      socketClient.off('exam:results-published', onResultsPublished)
    }
  }, [])

  // Đồng hồ đếm ngược theo thời gian còn lại do máy chủ trả về; hết giờ thì tự nộp bài
  useEffect(() => {
    if (page !== 'exam' || !deadline) return
    const tick = () => {
      const left = Math.max(0, Math.round((deadline - Date.now()) / 1000))
      setSecondsLeft(left)
      if (left === 0) {
        window.clearInterval(timer)
        void submitRef.current('TIMEOUT')
      }
    }
    const timer = window.setInterval(tick, 1000)
    tick()
    return () => window.clearInterval(timer)
  }, [page, deadline])

  // Ghi nhận vi phạm trong giờ thi và gửi tới giáo viên giám sát
  const reportViolation = (eventType: ViolationEvent, extra?: Record<string, unknown>) => {
    setTabWarning(eventType)
    api
      .sendProctoringEvent(eventType, { ...extra, timestamp: Date.now(), userAgent: navigator.userAgent })
      .then((res) => {
        if (res.tabWarnings !== undefined) setSession((prev) => prev && { ...prev, tabWarnings: res.tabWarnings! })
      })
      .catch(() => undefined)
  }

  // Giám sát chuyển tab trong khi làm bài
  useEffect(() => {
    if (page !== 'exam') return
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') reportViolation('TAB_HIDDEN')
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [page])

  // Mỗi lần mở công cụ nhà phát triển (F12) trong giờ thi tính là một lượt cảnh báo
  useEffect(() => {
    if (page === 'exam' && devtoolsOpen) reportViolation('DEVTOOLS_OPEN')
  }, [page, devtoolsOpen])

  // Chống chụp màn hình: che đề khi cửa sổ không được chọn, báo các lần bấm tổ hợp chụp màn hình
  const screenCovered = useScreenshotGuard(page === 'exam', (method: ScreenshotMethod) => reportViolation('SCREENSHOT_ATTEMPT', { method }))
  const watermark = useMemo(() => watermarkImage([user.displayName, user.email, session?.joinCode].filter(Boolean).join(' • ')), [user.displayName, user.email, session?.joinCode])

  const joinRoom = async () => {
    setJoinError('')
    if (!joinClass.trim() || !joinCode.trim()) {
      setJoinError('Vui lòng nhập lớp và mã phòng thi.')
      return
    }
    setJoining(true)
    try {
      await api.joinExam(joinCode.trim(), joinClass.trim())
      const s = await syncSession()
      if (s?.status === 'pending') notify('Đã gửi yêu cầu tham gia. Vui lòng chờ giáo viên duyệt.')
    } catch (err: any) {
      setJoinError(err.message)
    } finally {
      setJoining(false)
    }
  }

  const selectAnswer = async (questionId: string, optionId: string) => {
    setAnswers((prev) => ({ ...prev, [questionId]: optionId }))
    setSaveState('saving')
    try {
      await api.saveAnswer(questionId, optionId)
      setSaveState('saved')
    } catch (err: any) {
      setSaveState('error')
      notify(`Chưa lưu được đáp án: ${err.message}`)
      if (err.code === 'EXAM_NOT_ACTIVE' || err.code === 'EXAM_TIMEOUT' || err.code === 'ALREADY_SUBMITTED') void syncRef.current()
    }
  }

  const persistText = async (questionId: string) => {
    window.clearTimeout(textTimers.current.get(questionId))
    textTimers.current.delete(questionId)
    try {
      await api.saveTextAnswer(questionId, textsRef.current[questionId] ?? '')
      setSaveState('saved')
    } catch (err: any) {
      setSaveState('error')
      notify(`Chưa lưu được bài làm: ${err.message}`)
      if (err.code === 'EXAM_NOT_ACTIVE' || err.code === 'EXAM_TIMEOUT' || err.code === 'ALREADY_SUBMITTED') void syncRef.current()
    }
  }

  const editText = (questionId: string, value: string) => {
    setTexts((prev) => ({ ...prev, [questionId]: value }))
    textsRef.current = { ...textsRef.current, [questionId]: value }
    setSaveState('saving')
    window.clearTimeout(textTimers.current.get(questionId))
    textTimers.current.set(questionId, window.setTimeout(() => void persistText(questionId), 800))
  }

  // Lưu ngay các câu tự luận đang chờ (trước khi nộp bài)
  const flushTextSaves = () => Promise.all(Array.from(textTimers.current.keys()).map(persistText))

  if (page === 'loading') {
    return (
      <div className="center-wrap">
        <span className="loading-state">Đang tải phiên thi...</span>
      </div>
    )
  }

  if (page === 'join' || !session) {
    return (
      <div className="student-layout">
        <div className="student-intro">
          <div className="eyebrow">
            <Sparkles size={14} /> SẴN SÀNG CHO THỬ THÁCH?
          </div>
          <h1>
            Tri thức mở ra
            <br />
            những <span>khả năng mới.</span>
          </h1>
          <p>Nhập lớp và mã phòng thi do giáo viên cung cấp để gửi yêu cầu tham gia.</p>
          <div className="feature-row">
            <div className="feature-icon">
              <Clock3 size={19} />
            </div>
            <div>
              <strong>Thời gian rõ ràng</strong>
              <span>Đồng hồ đếm ngược được máy chủ kiểm soát</span>
            </div>
          </div>
          <div className="feature-row">
            <div className="feature-icon">
              <ShieldCheck size={19} />
            </div>
            <div>
              <strong>Quy trình minh bạch</strong>
              <span>Chỉ vào thi sau khi giáo viên duyệt</span>
            </div>
          </div>
          <div className="student-art">
            <div className="art-orbit orbit-one" />
            <div className="art-orbit orbit-two" />
            <div className="art-card">
              <BookOpenCheck size={48} />
              <span>LEARN. THINK. GROW.</span>
            </div>
            <div className="floating-star star-one">✦</div>
            <div className="floating-star star-two">✳</div>
          </div>
        </div>

        <div className="join-card">
          <div className="form-top-icon">
            <GraduationCap size={24} />
          </div>
          <div className="section-kicker">THAM GIA KỲ THI</div>
          <h2>Chào {user.displayName.split(' ').slice(-1)[0]}!</h2>
          <p className="form-subtitle">Điền thông tin để gửi yêu cầu vào phòng thi.</p>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void joinRoom()
            }}
          >
            <label>Họ và tên (theo tài khoản)</label>
            <input value={user.displayName} disabled />
            <label>
              Lớp của bạn <span>*</span>
            </label>
            <input value={joinClass} onChange={(e) => setJoinClass(e.target.value)} placeholder="Ví dụ: 12A1" />
            <label>
              Mã phòng thi <span>*</span>
            </label>
            <div className="input-with-icon">
              <BookOpenCheck size={17} />
              <input
                value={joinCode}
                onChange={(e) => setJoinCode('EXAM-' + e.target.value.toUpperCase().replace(/^EXAM-?/, ''))}
                placeholder="EXAM-123"
              />
            </div>
            {joinError && (
              <div className="error-message">
                <ShieldAlert size={15} />
                {joinError}
              </div>
            )}
            <button className="button primary full-button" type="submit" disabled={joining}>
              {joining ? 'Đang gửi yêu cầu...' : 'Gửi yêu cầu tham gia'} <ArrowRight size={17} />
            </button>
          </form>
          <div className="privacy-note">
            <ShieldCheck size={15} /> Phiên thi được định danh bằng tài khoản {user.email}.
          </div>
        </div>
      </div>
    )
  }

  if (page === 'waiting') {
    const canEnter = (session.status === 'approved' || session.status === 'in_progress') && session.examStatus === 'active'
    const symbol = session.status === 'rejected' ? 'rejected' : session.status === 'pending' ? 'pending' : 'approved'
    return (
      <div className="center-wrap">
        <div className="waiting-card">
          <div className={`waiting-symbol ${symbol}`}>
            <span>{symbol === 'approved' ? <CheckCircle2 size={34} /> : symbol === 'rejected' ? <X size={34} /> : <Clock3 size={34} />}</span>
          </div>
          <div className="section-kicker">PHÒNG {session.joinCode}</div>
          <h1>
            {session.status === 'pending'
              ? 'Đang chờ giáo viên duyệt'
              : session.status === 'rejected'
              ? 'Yêu cầu chưa được chấp nhận'
              : canEnter
              ? 'Kỳ thi đã bắt đầu!'
              : 'Bạn đã được duyệt!'}
          </h1>
          <p>
            {session.status === 'pending'
              ? 'Yêu cầu của bạn đã được gửi. Trang sẽ tự động cập nhật khi giáo viên duyệt.'
              : session.status === 'rejected'
              ? 'Hãy liên hệ giáo viên để kiểm tra lại thông tin.'
              : canEnter
              ? 'Nhấn nút bên dưới để bắt đầu làm bài. Thời gian được máy chủ tính từ lúc kỳ thi bắt đầu.'
              : 'Vui lòng chờ giáo viên bắt đầu kỳ thi. Nút vào thi sẽ tự động sáng.'}
          </p>
          <div className="waiting-details">
            <div>
              <span>Thí sinh</span>
              <strong>{session.displayName}</strong>
            </div>
            <div>
              <span>Lớp</span>
              <strong>{session.className}</strong>
            </div>
            <div>
              <span>Phòng thi</span>
              <strong>{session.examTitle}</strong>
            </div>
            <div>
              <span>Thời lượng</span>
              <strong>{session.durationMinutes} phút</strong>
            </div>
            <div>
              <span>Trạng thái</span>
              <strong className={`inline-status ${session.status}`}>{statusLabels[session.status]}</strong>
            </div>
          </div>
          {session.status !== 'rejected' && (session.skills.includes('LISTENING') || session.skills.includes('SPEAKING')) && (
            <DeviceCheck needSpeaker={session.skills.includes('LISTENING')} needMic={session.skills.includes('SPEAKING')} />
          )}
          {canEnter && (
            <button className="button primary full-button" disabled={opening} onClick={() => void openExam(session)}>
              <Play size={17} /> {opening ? 'Đang tải đề thi...' : session.status === 'in_progress' ? 'Tiếp tục làm bài' : 'Vào làm bài thi'}
            </button>
          )}
          <div className="info-hint">
            <Activity size={16} /> Trạng thái duyệt và thời điểm bắt đầu thi được cập nhật theo thời gian thực từ giáo viên.
          </div>
          <button className="text-button" onClick={leaveSession}>
            <ArrowLeft size={15} /> Rời phòng thi
          </button>
        </div>
      </div>
    )
  }

  if (page === 'result') {
    const submitted = Boolean(result)
    const published = Boolean(result?.resultsPublished)
    // Chưa công bố hoặc còn câu tự luận chờ chấm: chưa có điểm để hiện
    const waitingScore = !published || Boolean(result?.pendingEssays)
    return (
      <div className="center-wrap">
        <div className="result-card">
          <div className={`result-icon ${submitted ? '' : 'neutral'}`}>{submitted ? <CheckCircle2 size={34} /> : <Flag size={34} />}</div>
          <div className="section-kicker">{submitted ? 'HOÀN THÀNH BÀI THI' : 'KỲ THI ĐÃ KẾT THÚC'}</div>
          <h1>
            {submitted
              ? waitingScore
                ? 'Bài làm đã được nộp!'
                : 'Bài làm đã được chấm điểm!'
              : session.status === 'absent'
                ? 'Bạn chưa làm bài thi này'
                : 'Kỳ thi đã kết thúc'}
          </h1>
          <p>
            {submitted
              ? `${session.displayName} • ${session.examTitle}`
              : 'Không có bài làm nào được ghi nhận cho bạn trong kỳ thi này.'}
          </p>
          {result && (
            <>
              <div className={`score-circle ${waitingScore ? 'pending' : ''}`}>
                <strong>
                  {!published ? (
                    'Chờ công bố'
                  ) : result.pendingEssays ? (
                    'Chờ chấm'
                  ) : (
                    <>
                      {formatScore(result.score)}
                      <small>/{result.maxScore}</small>
                    </>
                  )}
                </strong>
                <span>{!published ? 'ĐIỂM CHƯA CÔNG BỐ' : result.pendingEssays ? `${result.pendingEssays} CÂU CHỜ CHẤM` : 'ĐIỂM SỐ CHÍNH THỨC'}</span>
              </div>
              <div className="result-stats">
                {published && result.correctCount !== null && result.totalQuestions > 0 && (
                  <div>
                    <strong>
                      {result.correctCount}/{result.totalQuestions}
                    </strong>
                    <span>Câu tự chấm đúng</span>
                  </div>
                )}
                <div>
                  <strong>{session.tabWarnings}</strong>
                  <span>Lượt cảnh báo</span>
                </div>
              </div>
              {published && result.skillScores && result.skillScores.length > 0 && <SkillScores scores={result.skillScores} />}
              <p className="muted small-text">
                {!published
                  ? 'Bài làm đã được lưu và chấm trên máy chủ. Điểm sẽ hiện ở đây và trong mục Bảng điểm khi giáo viên công bố.'
                  : result.pendingEssays
                  ? 'Phần tự chấm đã có điểm. Điểm chính thức sẽ hiện ở đây ngay khi giáo viên chấm xong phần tự luận / Nói.'
                  : result.reason === 'TIMEOUT'
                    ? 'Bài làm được hệ thống tự động nộp khi hết giờ. Kết quả đã được lưu trên máy chủ.'
                    : 'Kết quả đã được chấm và lưu trữ chính thức trên máy chủ.'}
              </p>
            </>
          )}
          <button className="button primary full-button" onClick={leaveSession}>
            Tham gia phòng thi khác <ArrowRight size={16} />
          </button>
        </div>
      </div>
    )
  }

  // page === 'exam'
  return (
    <div className="exam-shell">
      <div className="exam-header">
        <div className="exam-brand">
          <div className="brand-mark">
            <ExamlyLogo size={20} />
          </div>
          <div>
            <strong>{session.examTitle}</strong>
            <span>MÃ PHÒNG: {session.joinCode}</span>
          </div>
        </div>
        <div className={`exam-timer ${secondsLeft < 300 ? 'urgent' : ''}`}>
          <Clock3 size={18} />
          <div>
            <small>THỜI GIAN CÒN LẠI</small>
            <strong>{formatCountdown(secondsLeft)}</strong>
          </div>
        </div>
        <button className="button primary" onClick={() => setShowSubmit(true)}>
          Nộp bài <ArrowRight size={16} />
        </button>
      </div>

      <div className="exam-progress">
        <div>
          <span>Tiến độ bài làm</span>
          <span className={`save-indicator ${saveState}`}>
            {saveState === 'saving' ? 'Đang lưu...' : saveState === 'saved' ? 'Đã lưu lên máy chủ' : saveState === 'error' ? 'Lưu thất bại' : ''}
          </span>
          <strong>
            {answeredCount}/{questions.length} câu
          </strong>
        </div>
        <div className="progress-track">
          <span style={{ width: `${questions.length ? (answeredCount / questions.length) * 100 : 0}%` }} />
        </div>
      </div>

      {tabWarning && (
        <div className="warning-banner">
          <ShieldAlert size={19} />
          <div>
            <strong>{violationText[tabWarning].title}</strong>
            <p>{violationText[tabWarning].detail} Sự kiện này được gửi tới giáo viên giám sát.</p>
          </div>
          <button onClick={() => setTabWarning(null)}>
            <X size={17} />
          </button>
        </div>
      )}

      {currentQuestion && (
        <div className="exam-body">
          <aside className="question-nav panel">
            <div className="section-kicker">DANH SÁCH CÂU HỎI</div>
            {navGroups.map((group) => (
              <div key={`${group.key}-${group.items[0]!.index}`} className="nav-group">
                {sections.length > 0 && (
                  <div className="nav-group-title">
                    {group.section ? <SkillChip skill={group.section.skill} /> : <span className="nav-group-general">Câu hỏi chung</span>}
                    {group.section && <span>{group.section.title}</span>}
                  </div>
                )}
                <div className="question-grid">
                  {group.items.map(({ q, index }) => (
                    <button
                      key={q.id}
                      className={`${index === questionIndex ? 'selected' : ''} ${isAnswered(q) ? 'answered' : ''}`}
                      onClick={() => setQuestionIndex(index)}
                    >
                      {index + 1}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            <div className="question-legend">
              <span>
                <i className="legend-current" /> Đang xem
              </span>
              <span>
                <i className="legend-answered" /> Đã trả lời
              </span>
              <span>
                <i className="legend-empty" /> Chưa làm
              </span>
            </div>
            <div className="exam-rule">
              <ShieldCheck size={17} />
              <p>Đáp án được tự động lưu lên máy chủ. Hết giờ, bài làm sẽ được nộp tự động.</p>
            </div>
          </aside>

          <div className={`question-stage ${currentSection?.passage ? 'split' : ''}`}>
          {(currentSection || listeningSections.length > 0) && (
            <section className="section-context panel" hidden={!currentSection}>
              {currentSection && (
                <div className="section-intro">
                  <div className="section-intro-head">
                    <SkillChip skill={currentSection.skill} />
                    <span className="section-kicker">
                      PHẦN {sections.findIndex((s) => s.id === currentSection.id) + 1}/{sections.length}
                    </span>
                  </div>
                  <h3>{currentSection.title}</h3>
                  {currentSection.instructions && <p className="section-instructions">{currentSection.instructions}</p>}
                </div>
              )}
              {/* Player của mọi phần Nghe luôn được giữ lại để chuyển câu, chuyển phần không làm mất vị trí đang nghe */}
              {listeningSections.map((sec) => (
                <div key={sec.id} hidden={sec.id !== currentSection?.id}>
                  <ListeningPlayer
                    mediaId={sec.audio!.mediaId}
                    load={() => studentMediaUrl(sec.audio!.mediaId, sec.audio!.mimeType)}
                    sizeBytes={sec.audio!.size}
                    durationSeconds={sec.audio!.durationSeconds}
                    maxPlays={sec.maxPlays}
                    playsUsed={sec.playsUsed}
                    allowSeek={sec.allowSeek}
                    active={sec.id === currentSection?.id}
                    notify={notify}
                    onStartPlay={() =>
                      api.usePlay(sec.id).then((r) => {
                        setSections((prev) => prev.map((x) => (x.id === sec.id ? { ...x, playsUsed: r.playsUsed } : x)))
                        return r.playsUsed
                      })
                    }
                  />
                </div>
              ))}
              {currentSection?.image && (
                <MediaImage
                  mediaId={currentSection.image.mediaId}
                  load={() => studentMediaUrl(currentSection.image!.mediaId, currentSection.image!.mimeType)}
                  alt={`Hình minh hoạ ${currentSection.title}`}
                />
              )}
              {currentSection?.passage && <ReadingPassage text={currentSection.passage} />}
            </section>
          )}
          <section className="question-card panel">
            <div className="question-meta">
              <span className="question-number">
                CÂU {questionIndex + 1} / {questions.length}
              </span>
              <span className="topic-chip">{currentQuestion.topic}</span>
            </div>
            <h2>{currentQuestion.text}</h2>
            {currentQuestion.type === 'SPEAKING' ? (
              <>
                <p className="select-hint">Câu Nói • {formatPoints(currentQuestion.points)} điểm. Bản ghi được lưu lên máy chủ ngay khi bạn dừng ghi.</p>
                <SpeakingRecorder
                  key={currentQuestion.id}
                  questionId={currentQuestion.id}
                  prepSeconds={currentQuestion.prepSeconds ?? 30}
                  maxRecordSeconds={currentQuestion.maxRecordSeconds ?? 60}
                  maxAttempts={currentQuestion.maxAttempts ?? 2}
                  recording={recordings[currentQuestion.id] ?? null}
                  secondsLeft={secondsLeft}
                  registerFlush={registerFlush}
                  onSaved={(saved) => {
                    // Bản ghi có thể lưu xong sau khi học sinh đã chuyển câu: currentQuestion ở đây là câu đang ghi
                    const questionId = currentQuestion.id
                    setRecordings((prev) => ({ ...prev, [questionId]: saved }))
                    setSaveState('saved')
                  }}
                />
              </>
            ) : currentQuestion.type === 'SHORT_ANSWER' ? (
              <>
                <p className="select-hint">Điền từ / trả lời ngắn • {formatPoints(currentQuestion.points)} điểm. Câu trả lời được tự động lưu khi bạn ngừng gõ.</p>
                <input
                  className="short-answer-input"
                  value={texts[currentQuestion.id] ?? ''}
                  onChange={(e) => editText(currentQuestion.id, e.target.value)}
                  placeholder="Nhập câu trả lời..."
                  maxLength={300}
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  aria-label={`Câu trả lời câu ${questionIndex + 1}`}
                />
              </>
            ) : currentQuestion.type === 'ESSAY' ? (
              <>
                <p className="select-hint">
                  Câu tự luận • {formatPoints(currentQuestion.points)} điểm. Nhập câu trả lời của bạn, bài làm được tự động lưu khi bạn ngừng gõ.
                </p>
                <WritingBox
                  value={texts[currentQuestion.id] ?? ''}
                  onChange={(value) => editText(currentQuestion.id, value)}
                  minWords={currentQuestion.minWords}
                  maxWords={currentQuestion.maxWords}
                  label={`Câu trả lời câu ${questionIndex + 1}`}
                  onLargePaste={(length) => reportViolation('LARGE_PASTE', { questionId: currentQuestion.id, length })}
                />
              </>
            ) : (
              <>
                <p className="select-hint">Chọn một đáp án đúng nhất.</p>
                <div className="options-list">
                  {currentQuestion.options.map((option, i) => {
                    const isChosen = answers[currentQuestion.id] === option.id
                    return (
                      <button key={option.id} className={`answer-option ${isChosen ? 'chosen' : ''}`} onClick={() => selectAnswer(currentQuestion.id, option.id)}>
                        <span className="option-letter">{String.fromCharCode(65 + i)}</span>
                        <span>{option.text}</span>
                        {isChosen && <CheckCircle2 size={19} className="option-check" />}
                      </button>
                    )
                  })}
                </div>
              </>
            )}
            <div className="question-footer">
              <button className="button secondary" disabled={questionIndex === 0} onClick={() => setQuestionIndex((i) => i - 1)}>
                <ArrowLeft size={16} /> Câu trước
              </button>
              <span>{answeredCount} câu đã trả lời</span>
              {questionIndex < questions.length - 1 ? (
                <button className="button primary" onClick={() => setQuestionIndex((i) => i + 1)}>
                  Câu tiếp theo <ArrowRight size={16} />
                </button>
              ) : (
                <button className="button primary" onClick={() => setShowSubmit(true)}>
                  Kiểm tra & nộp bài <Check size={16} />
                </button>
              )}
            </div>
          </section>
          </div>
        </div>
      )}

      <div className="exam-footnote">
        <ShieldCheck size={15} /> Examly Online Exam <span>•</span> Bài làm được lưu tự động lên máy chủ.
      </div>

      <div className="exam-watermark" style={{ backgroundImage: watermark }} aria-hidden="true" />

      {screenCovered && (
        <div className="screen-guard" role="alertdialog" aria-modal="true" aria-labelledby="screen-guard-title" onClick={() => window.focus()}>
          <div className="center-card">
            <div className="center-icon">
              <ShieldCheck size={26} />
            </div>
            <h2 id="screen-guard-title">Đề thi đang được ẩn</h2>
            <p>Đề chỉ hiển thị khi cửa sổ thi đang được chọn và không có thao tác chụp màn hình. Bấm vào đây để tiếp tục làm bài.</p>
          </div>
        </div>
      )}

      {showSubmit && (
        <div className="modal-backdrop">
          <div className="modal submit-modal">
            <div className="submit-icon">
              <ShieldCheck size={25} />
            </div>
            <h2>Bạn chắc chắn muốn nộp bài?</h2>
            <p>
              Bạn đã trả lời <strong>{answeredCount}/{questions.length}</strong> câu hỏi.{' '}
              {hasEssay
                ? 'Sau khi nộp, phần trắc nghiệm và điền từ được chấm ngay, phần tự luận / Nói chờ giáo viên chấm. Bài làm không thể sửa.'
                : 'Sau khi nộp, bài thi sẽ được máy chủ chấm điểm ngay và không thể sửa.'}
              {hasSpeaking && ' Bản ghi âm đang ghi dở sẽ được dừng và lưu trước khi nộp.'}
            </p>
            <div className="modal-actions">
              <button className="button secondary" onClick={() => setShowSubmit(false)}>
                Tiếp tục làm bài
              </button>
              <button className="button primary" disabled={submitting} onClick={() => void submitExam('MANUAL')}>
                {submitting ? 'Đang nộp...' : 'Xác nhận nộp bài'} <ArrowRight size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
