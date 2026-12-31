import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import {
  getGeminiKeysPool,
  detectProvider,
  type AIProvider,
  type GeminiKeyItem,
} from '@/services/geminiKeyPool';
import { selectEligibleCredentials } from '@/services/aiResource/apiKeyScheduler';

export type VoiceDictationLang = 'vi-VN' | 'en-US' | 'zh-CN' | 'ja-JP' | 'ko-KR' | 'auto';
export type VoiceDictationEngine = 'live' | 'ai';

export interface VoiceLanguageOption {
  code: VoiceDictationLang;
  shortLabel: string;
  label: string;
}

export const VOICE_LANGUAGE_OPTIONS: VoiceLanguageOption[] = [
  { code: 'vi-VN', shortLabel: 'VI', label: 'Tiếng Việt' },
  { code: 'en-US', shortLabel: 'EN', label: 'English' },
  { code: 'zh-CN', shortLabel: 'ZH', label: '中文' },
  { code: 'ja-JP', shortLabel: 'JA', label: '日本語' },
  { code: 'ko-KR', shortLabel: 'KO', label: '한국어' },
  { code: 'auto', shortLabel: 'Đa ngôn ngữ', label: 'Đa ngôn ngữ (Tự động)' },
];

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error?: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

/**
 * Always prefers result[0] (the highest beam-search hypothesis from the speech engine),
 * falling back to subsequent alternatives only if result[0] is empty/whitespace.
 */
export function pickBestAlternative(result: SpeechRecognitionResultLike | undefined): string {
  if (!result || !result.length) return '';
  const primary = (result[0]?.transcript || '').trim();
  if (primary) return primary;
  const count = Math.min(result.length, 5);
  for (let i = 1; i < count; i += 1) {
    const text = (result[i]?.transcript || '').trim();
    if (text) return text;
  }
  return '';
}

/**
 * Strips Vietnamese diacritics (NFD + đ/Đ -> d), punctuation, and normalizes whitespace
 * for diacritic-insensitive overlap comparison between consecutive speech chunks.
 */
export function normalizeVietnameseForOverlap(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Removes duplicate or overlapping suffix-prefix repetitions emitted by browsers
 * across consecutive recognition chunks using diacritic-insensitive token matching,
 * so revised Vietnamese words (e.g. "nước châm" -> "nước chấm") never duplicate or scramble.
 */
export function deduplicateTranscriptChunk(prevCommitted: string, nextChunk: string): string {
  const next = String(nextChunk || '').trim();
  if (!next) return '';
  const prev = String(prevCommitted || '').trim();
  if (!prev) return next;

  const prevTokens = prev
    .split(/\s+/)
    .map((word) => normalizeVietnameseForOverlap(word))
    .filter((tok) => tok.length > 0);

  const nextRawWords = next.split(/\s+/).filter(Boolean);
  const nextTokenEntries = nextRawWords
    .map((word, idx) => ({ word, norm: normalizeVietnameseForOverlap(word), idx }))
    .filter((entry) => entry.norm.length > 0);

  if (nextTokenEntries.length === 0) {
    return prev.toLowerCase().endsWith(next.toLowerCase()) ? '' : next;
  }
  if (prevTokens.length === 0) return next;

  // Exact repeat or already contained at the tail of previous committed segment (diacritic-insensitive)
  if (prevTokens.length >= nextTokenEntries.length) {
    let tailMatch = true;
    const offset = prevTokens.length - nextTokenEntries.length;
    for (let i = 0; i < nextTokenEntries.length; i += 1) {
      if (prevTokens[offset + i] !== nextTokenEntries[i].norm) {
        tailMatch = false;
        break;
      }
    }
    if (tailMatch) return '';
  }

  // Token-level diacritic-insensitive suffix-prefix overlap detection (capped at 24 words)
  const maxOverlap = Math.min(prevTokens.length, nextTokenEntries.length, 24);
  for (let overlap = maxOverlap; overlap >= 1; overlap -= 1) {
    let matched = true;
    for (let i = 0; i < overlap; i += 1) {
      if (prevTokens[prevTokens.length - overlap + i] !== nextTokenEntries[i].norm) {
        matched = false;
        break;
      }
    }
    if (matched) {
      if (overlap >= nextTokenEntries.length) return '';
      const cutIdx = nextTokenEntries[overlap].idx;
      return nextRawWords.slice(cutIdx).join(' ').trim();
    }
  }

  return next;
}

/**
 * Capitalizes sentence starts after terminal punctuation or newlines (Unicode safe).
 */
function capitalizeSentenceStarts(text: string): string {
  // Preserve literal numbers/URLs/email and punctuation inside a token.
  return text.replace(/(^|[.!?]\s+|\n)(\p{L}[^\s]*)/gu, (whole, prefix: string, token: string) => {
    if (/^(?:https?:\/\/|www\.)/i.test(token) || token.includes('@')) return whole;
    return prefix + token[0].toLocaleUpperCase('vi-VN') + token.slice(1);
  });
}

/**
 * Normalizes ONLY explicit, unambiguous spoken Vietnamese punctuation commands
 * (never bare "chấm" or "phẩy", preserving natural words like "nước chấm", "chấm công").
 */
export function applyVietnameseSpokenPunctuation(rawText: string, lang: VoiceDictationLang): string {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return '';
  if (lang !== 'vi-VN' && lang !== 'auto') return trimmed;

  const replacements: Array<[RegExp, string]> = [
    [/(?:^|\s+)(?:xuống dòng|dòng mới)(?=\s|$|[.,!?;:])/gi, '\n'],
    [/(?:^|\s+)dấu chấm hỏi(?=\s|$)/gi, '?'],
    [/(?:^|\s+)dấu chấm than(?=\s|$)/gi, '!'],
    [/(?:^|\s+)dấu chấm phẩy(?=\s|$)/gi, ';'],
    [/(?:^|\s+)dấu hai chấm(?=\s|$)/gi, ':'],
    [/(?:^|\s+)dấu phẩy(?=\s|$)/gi, ','],
    [/(?:^|\s+)dấu chấm(?=\s|$)/gi, '.'],
  ];

  let out = trimmed;
  for (const [pattern, symbol] of replacements) {
    out = out.replace(pattern, symbol);
  }

  out = out
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();

  return capitalizeSentenceStarts(out);
}

export function formatVoiceElapsed(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Pure flush-on-stop helper: deduplicates and formats any uncommitted interim
 * words so zero final words are lost when the user presses Stop.
 */
export function flushPendingTranscript(
  pendingInterim: string,
  lastCommitted: string,
  lang: VoiceDictationLang
): string {
  const pending = String(pendingInterim || '').trim();
  if (!pending) return '';
  const deduped = deduplicateTranscriptChunk(lastCommitted, pending);
  if (!deduped) return '';
  return applyVietnameseSpokenPunctuation(deduped, lang);
}

export interface AudioCredentialPayload {
  key: string;
  provider: AIProvider;
  model?: string;
  baseUrl?: string;
}

/**
 * Reads active audio-capable credentials strictly from the encrypted key pool
 * via getGeminiKeysPool() + selectEligibleCredentials(..., { requireAudio: true }).
 */
export function getEligibleAudioCredentials(
  pool: GeminiKeyItem[] = getGeminiKeysPool(),
  nowMs?: number
): AudioCredentialPayload[] {
  const audioEligible = selectEligibleCredentials(pool, { requireAudio: true, nowMs });
  return audioEligible.map((c) => ({
    key: c.item.key.trim(),
    provider: c.item.provider || detectProvider(c.item.key),
    ...(c.item.customModel || c.item.model ? { model: c.item.customModel || c.item.model } : {}),
    ...(c.item.baseUrl ? { baseUrl: c.item.baseUrl } : {}),
  }));
}

export function hasEligibleAudioCredential(
  pool: GeminiKeyItem[] = getGeminiKeysPool(),
  nowMs?: number
): boolean {
  return getEligibleAudioCredentials(pool, nowMs).length > 0;
}

const SILENCE_RMS_THRESHOLD = 0.012;
const MIN_SPEECH_FRAMES = 2;

/**
 * Lightweight RMS-based silence detector to avoid uploading pure-silence clips to AI transcription.
 */
export function isAudioClipSilent(peakRms: number, speechFrames: number): boolean {
  return peakRms < SILENCE_RMS_THRESHOLD && speechFrames < MIN_SPEECH_FRAMES;
}

function resolveAutoLiveLocale(): string {
  if (typeof navigator !== 'undefined' && navigator.language) {
    const nav = navigator.language.trim();
    if (nav) return nav;
  }
  return 'vi-VN';
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Không thể đọc dữ liệu âm thanh đã ghi.'));
    reader.readAsDataURL(blob);
  });
}

type AudioSubmissionFailure = { message: string; retainAudio: boolean };

export function describeAudioSubmissionFailure(error: unknown): AudioSubmissionFailure {
  const err = error as { response?: { status?: number; data?: { errorCode?: string; errorCategory?: string; needsApiKey?: boolean } }; code?: string } | undefined;
  const status = err?.response?.status;
  const details = err?.response?.data;
  const code = details?.errorCode;
  if (details?.needsApiKey || code === 'NO_KEY' || code === 'INVALID_KEY' || status === 401 || status === 403) {
    return { message: 'Khóa API âm thanh chưa khả dụng hoặc không có quyền. Kiểm tra Cài đặt AI rồi thử lại bản ghi.', retainAudio: true };
  }
  if (code === 'QUOTA' || status === 429 || status === 402) {
    return { message: 'Nhà cung cấp AI đã hết hạn mức hoặc đang giới hạn yêu cầu. Chờ một lúc rồi thử lại bản ghi.', retainAudio: true };
  }
  if (status === 413 || (status === 400 && !code) || status === 422) {
    return { message: 'Định dạng hoặc dung lượng bản ghi không được dịch vụ hỗ trợ. Hãy ghi lại một đoạn ngắn hơn.', retainAudio: false };
  }
  if (details?.errorCategory === 'CONFIRMED_REJECTION') {
    return { message: 'Nhà cung cấp đã từ chối yêu cầu chuyển giọng nói. Kiểm tra mô hình/khóa AI hoặc chọn cấu hình khác rồi thử lại bản ghi.', retainAudio: true };
  }
  if (details?.errorCategory === 'OUTPUT_TRUNCATED') {
    return { message: 'Bản chép AI chưa đầy đủ do giới hạn độ dài. Chưa chèn nội dung thiếu vào ghi chú; hãy ghi lại các đoạn ngắn hơn.', retainAudio: true };
  }
  if (code === 'OUTCOME_UNCERTAIN' || status === 503 || status === 502 || status === 504 || err?.code === 'ECONNABORTED' || err?.code === 'ERR_NETWORK') {
    const reason = details?.errorCategory === 'UPSTREAM_OVERLOAD' ? 'Nhà cung cấp AI đang quá tải.' :
      details?.errorCategory === 'TIMEOUT' || err?.code === 'ECONNABORTED' || status === 504 ? 'Dịch vụ AI phản hồi quá lâu.' :
      'Chưa nhận được phản hồi AI do sự cố kết nối hoặc dịch vụ.';
    return { message: reason + ' Bản ghi vẫn được giữ tạm trên thiết bị. Chỉ thử lại khi bạn chọn; yêu cầu trước có thể đã được tính hạn mức.', retainAudio: true };
  }
  if (status === 404) {
    return { message: 'Dịch vụ chuyển giọng nói hiện không khả dụng. Hãy cập nhật ứng dụng rồi thử lại bản ghi.', retainAudio: true };
  }
  return { message: 'Chưa thể hoàn tất chuyển giọng nói AI. Bản ghi vẫn được giữ tạm trên thiết bị; bạn có thể thử lại.', retainAudio: true };
}

const RETAINED_AUDIO_MS = 5 * 60 * 1000;
type RetainedAudioClip = { blob: Blob; language: VoiceDictationLang };

export interface UseVoiceDictationOptions {
  onFinalTranscript: (text: string) => void;
  onError?: (message: string) => void;
}

export function useVoiceDictation({ onFinalTranscript, onError }: UseVoiceDictationOptions) {
  const [lang, setLang] = useState<VoiceDictationLang>('vi-VN');
  const [engine, setEngine] = useState<VoiceDictationEngine>('live');
  const [isListening, setIsListening] = useState(false);
  const [isStarting, setIsStarting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isTranscribingAi, setIsTranscribingAi] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [aiFallbackSuggested, setAiFallbackSuggested] = useState(false);
  const [hasRetryAudio, setHasRetryAudio] = useState(false);
  const retryAudioRef = useRef<RetainedAudioClip | null>(null);
  const retryAudioTimerRef = useRef<number | null>(null);

  const phaseRef = useRef<'idle' | 'starting' | 'live' | 'recording' | 'stopping' | 'transcribing'>('idle');
  const abortTranscriptionRef = useRef<AbortController | null>(null);
  const stopTimerRef = useRef<number | null>(null);
  const rapidRestartsRef = useRef(0);
  const stopActionRef = useRef<() => void>(() => {});
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const restartTimerRef = useRef<number | null>(null);
  const elapsedTimerRef = useRef<number | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const shouldKeepListeningRef = useRef(false);
  const sessionEpochRef = useRef(0);
  const committedResultsRef = useRef<Map<number, string>>(new Map());
  const latestInterimRef = useRef('');
  const activeLangRef = useRef<VoiceDictationLang>('vi-VN');
  const peakRmsRef = useRef(0);
  const speechFramesRef = useRef(0);
  const meterSampledFramesRef = useRef(0);
  const onFinalRef = useRef(onFinalTranscript);
  const onErrorRef = useRef(onError);
  onFinalRef.current = onFinalTranscript;
  onErrorRef.current = onError;

  const isSpeechApiSupported = Boolean(getSpeechRecognitionCtor());

  const reportError = useCallback((msg: string) => {
    setErrorMessage(msg);
    onErrorRef.current?.(msg);
  }, []);

  const clearTimers = useCallback(() => {
    if (stopTimerRef.current !== null) {
      window.clearTimeout(stopTimerRef.current);
      stopTimerRef.current = null;
    }
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (elapsedTimerRef.current !== null) {
      window.clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  }, []);

  const stopAudioMeter = useCallback(() => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    analyserRef.current = null;
    const ctx = audioContextRef.current;
    audioContextRef.current = null;
    if (ctx) {
      void ctx.close().catch(() => {
        // Ignore close errors
      });
    }
    setAudioLevel(0);
  }, []);

  const startElapsedTimer = useCallback(() => {
    if (elapsedTimerRef.current !== null) {
      window.clearInterval(elapsedTimerRef.current);
    }
    setElapsedSeconds(0);
    const startedAt = Date.now();
    elapsedTimerRef.current = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - startedAt) / 1000);
      setElapsedSeconds(elapsed);
      // 5 minutes at 64 kbps stays below the proxy's 4 MiB JSON limit.
      if (phaseRef.current === 'recording' && elapsed >= 300) stopActionRef.current();
    }, 1000);
  }, []);

  const startStreamAudioMeter = useCallback(
    (stream: MediaStream) => {
      stopAudioMeter();
      peakRmsRef.current = 0;
      speechFramesRef.current = 0;
      meterSampledFramesRef.current = 0;

      if (typeof window === 'undefined') return;
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      try {
        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);

        audioContextRef.current = ctx;
        analyserRef.current = analyser;
        const buffer = new Uint8Array(analyser.frequencyBinCount);
        let lastFrameAt = 0;

        const tick = (now: number) => {
          if (!analyserRef.current) return;
          if (now - lastFrameAt >= 40) {
            lastFrameAt = now;
            analyserRef.current.getByteTimeDomainData(buffer);
            let sumSq = 0;
            for (let i = 0; i < buffer.length; i += 1) {
              const norm = (buffer[i] - 128) / 128;
              sumSq += norm * norm;
            }
            const rms = Math.sqrt(sumSq / buffer.length);
            meterSampledFramesRef.current += 1;
            if (rms > peakRmsRef.current) {
              peakRmsRef.current = rms;
            }
            if (rms >= SILENCE_RMS_THRESHOLD) {
              speechFramesRef.current += 1;
            }
            const scaled = Math.min(1, Math.max(0.08, rms * 4.5));
            setAudioLevel(scaled);
          }
          rafIdRef.current = window.requestAnimationFrame(tick);
        };
        rafIdRef.current = window.requestAnimationFrame(tick);
      } catch {
        // Fallback silently if AudioContext is restricted
      }
    },
    [stopAudioMeter]
  );

  const stopMediaTracks = useCallback(() => {
    stopAudioMeter();
    const stream = mediaStreamRef.current;
    mediaStreamRef.current = null;
    if (stream) {
      stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      });
    }
  }, [stopAudioMeter]);

  const commitTranscript = useCallback((rawChunk: string, activeLang: VoiceDictationLang) => {
    // Web Speech's final result index, not similar wording, proves duplication.
    // A user may intentionally repeat a word or an entire sentence.
    const formatted = applyVietnameseSpokenPunctuation(rawChunk, activeLang);
    if (!formatted) return;
    onFinalRef.current(formatted);
  }, []);

  const flushUncommittedInterim = useCallback((activeLang: VoiceDictationLang) => {
    const pending = latestInterimRef.current;
    latestInterimRef.current = '';
    setInterimText('');
    // Interim results have not been committed at their distinct result indices.
    const flushed = applyVietnameseSpokenPunctuation(pending, activeLang);
    if (flushed) {
      onFinalRef.current(flushed);
    }
  }, []);

  const clearRetryAudio = useCallback(() => {
    retryAudioRef.current = null;
    setHasRetryAudio(false);
    if (retryAudioTimerRef.current !== null) {
      window.clearTimeout(retryAudioTimerRef.current);
      retryAudioTimerRef.current = null;
    }
  }, []);

  const cancel = useCallback(() => {
    // Invalidate all asynchronous work before releasing devices. Cancellation never uploads audio.
    ++sessionEpochRef.current;
    clearRetryAudio();
    phaseRef.current = 'idle';
    shouldKeepListeningRef.current = false;
    clearTimers();
    abortTranscriptionRef.current?.abort();
    abortTranscriptionRef.current = null;
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      rec.onstart = rec.onend = rec.onerror = rec.onresult = null;
      try { rec.abort(); } catch { /* already closed */ }
    }
    const recorder = mediaRecorderRef.current;
    mediaRecorderRef.current = null;
    if (recorder) {
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      try { if (recorder.state !== 'inactive') recorder.stop(); } catch { /* already closed */ }
    }
    audioChunksRef.current = [];
    latestInterimRef.current = '';
    stopMediaTracks();
    setInterimText('');
    setIsStarting(false);
    setIsStopping(false);
    setIsListening(false);
    setIsTranscribingAi(false);
  }, [clearRetryAudio, clearTimers, stopMediaTracks]);

  const stop = useCallback(() => {
    const phase = phaseRef.current;
    if (phase === 'idle' || phase === 'stopping' || phase === 'transcribing') return;
    if (phase === 'starting') {
      cancel();
      return;
    }
    shouldKeepListeningRef.current = false;
    clearTimers();
    phaseRef.current = 'stopping';
    setIsStopping(true);
    setIsListening(false);
    const epoch = sessionEpochRef.current;
    const rec = recognitionRef.current;
    if (rec) {
      // stop() may emit a more accurate final result before onend. Preserve that result.
      const finish = () => {
        if (epoch !== sessionEpochRef.current || phaseRef.current !== 'stopping') return;
        flushUncommittedInterim(activeLangRef.current);
        cancel();
      };
      stopTimerRef.current = window.setTimeout(finish, 1500);
      try { rec.stop(); } catch { finish(); }
      return;
    }
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      stopTimerRef.current = window.setTimeout(() => {
        if (epoch === sessionEpochRef.current && phaseRef.current === 'stopping') {
          cancel();
          reportError('Không nhận được dữ liệu ghi âm. Vui lòng thử lại.');
        }
      }, 3000);
      try { recorder.stop(); } catch {
        cancel();
        reportError('Không thể kết thúc ghi âm. Vui lòng thử lại.');
      }
      return;
    }
    flushUncommittedInterim(activeLangRef.current);
    cancel();
  }, [cancel, clearTimers, flushUncommittedInterim, reportError]);
  stopActionRef.current = stop;

  const startLiveSpeech = useCallback(
    (activeLang: VoiceDictationLang, preserveSession = false) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        const hasAudioKey = hasEligibleAudioCredential();
        if (hasAudioKey) {
          setAiFallbackSuggested(true);
        }
        reportError(
          'Trình duyệt này chưa hỗ trợ nhận diện giọng nói tức thì. Hãy chuyển sang chế độ AI Chuẩn.'
        );
        return;
      }

      if (!preserveSession) {
        if (phaseRef.current !== 'idle') return;
        phaseRef.current = 'starting';
        setIsStarting(true);
        rapidRestartsRef.current = 0;
        setErrorMessage(null);
        setAiFallbackSuggested(false);
        setInterimText('');
        latestInterimRef.current = '';
        startElapsedTimer();
      }

      const epoch = ++sessionEpochRef.current;
      committedResultsRef.current = new Map();
      activeLangRef.current = activeLang;
      shouldKeepListeningRef.current = true;

      let recognition: SpeechRecognitionLike;
      try { recognition = new Ctor(); } catch {
        cancel();
        reportError('Không thể khởi tạo nhận diện giọng nói.');
        return;
      }
      const openedAt = Date.now();
      recognition.lang = activeLang === 'auto' ? resolveAutoLiveLocale() : activeLang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (epoch !== sessionEpochRef.current) return;
        if (stopTimerRef.current !== null) {
          window.clearTimeout(stopTimerRef.current);
          stopTimerRef.current = null;
        }
        phaseRef.current = 'live';
        setIsStarting(false);
        setIsListening(true);
        setAudioLevel(0.26);
      };

      recognition.onresult = (event) => {
        if (epoch !== sessionEpochRef.current) return;

        let interim = '';
        let finalChunk = '';
        const startIdx = Math.max(0, event.resultIndex || 0);

        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = pickBestAlternative(result);
          if (!transcript) continue;
          if (result?.isFinal) {
            if (i < startIdx || committedResultsRef.current.has(i)) continue;
            committedResultsRef.current.set(i, transcript);
            finalChunk = finalChunk ? `${finalChunk} ${transcript}` : transcript;
          } else {
            interim = interim ? `${interim} ${transcript}` : transcript;
          }
        }

        const cleanInterim = interim.trim();
        latestInterimRef.current = cleanInterim;
        setInterimText(cleanInterim);

        // Drive responsive waveform motion from live speech cadence without double-locking iOS mic
        const energy = cleanInterim
          ? Math.min(0.96, 0.38 + (cleanInterim.length % 11) / 18)
          : finalChunk
          ? 0.72
          : 0.22;
        setAudioLevel(energy);

        if (finalChunk.trim()) {
          commitTranscript(finalChunk, activeLang);
        }
      };

      recognition.onerror = (event) => {
        if (epoch !== sessionEpochRef.current) return;
        const code = event?.error || '';
        if (phaseRef.current === 'stopping' || code === 'no-speech' || code === 'aborted') {
          return;
        }
        shouldKeepListeningRef.current = false;
        cancel();
        const hasAudioKey = hasEligibleAudioCredential();
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          reportError('Bạn chưa cấp quyền micro. Vui lòng cho phép truy cập micro trong trình duyệt.');
        } else if (code === 'audio-capture') {
          reportError('Không tìm thấy micro khả dụng trên thiết bị.');
        } else if (code === 'network') {
          if (hasAudioKey) {
            setAiFallbackSuggested(true);
            reportError(
              'Nhận diện tức thì gặp lỗi mạng. Bạn có thể chuyển sang chế độ AI Chuẩn để tiếp tục.'
            );
          } else {
            reportError('Mất kết nối mạng khi nhận diện giọng nói.');
          }
        } else if (code) {
          if (hasAudioKey) {
            setAiFallbackSuggested(true);
            reportError(
              `Nhận diện tức thì gặp sự cố (${code}). Bạn có thể chuyển sang chế độ AI Chuẩn.`
            );
          } else {
            reportError(`Lỗi nhận diện giọng nói (${code}).`);
          }
        }
      };

      recognition.onend = () => {
        if (epoch !== sessionEpochRef.current) return;

        if (phaseRef.current === 'stopping') {
          flushUncommittedInterim(activeLangRef.current);
          cancel();
          return;
        }
        // Bounded reconnect; a browser that immediately ends cannot loop forever.
        if (shouldKeepListeningRef.current && recognitionRef.current === recognition) {
          rapidRestartsRef.current = Date.now() - openedAt < 1500 ? rapidRestartsRef.current + 1 : 0;
          if (rapidRestartsRef.current >= 3) {
            cancel();
            setAiFallbackSuggested(hasEligibleAudioCredential());
            reportError('Nhận diện tức thì liên tục bị ngắt. Vui lòng kiểm tra micro/mạng hoặc chọn AI Chuẩn.');
            return;
          }
          if (stopTimerRef.current !== null) {
            window.clearTimeout(stopTimerRef.current);
            stopTimerRef.current = null;
          }
          recognitionRef.current = null;
          latestInterimRef.current = '';
          setInterimText('');
          restartTimerRef.current = window.setTimeout(() => {
            restartTimerRef.current = null;
            if (shouldKeepListeningRef.current && epoch === sessionEpochRef.current) {
              startLiveSpeech(activeLang, true);
            }
          }, 100);
          return;
        }

        cancel();
      };

      recognitionRef.current = recognition;
      try {
        stopTimerRef.current = window.setTimeout(() => {
          if (epoch !== sessionEpochRef.current) return;
          cancel();
          reportError('Micro chưa bắt đầu nhận diện. Hãy kiểm tra quyền truy cập và thử lại.');
        }, 15000);
        recognition.start();
      } catch {
        cancel();
        if (hasEligibleAudioCredential()) {
          setAiFallbackSuggested(true);
          reportError('Không thể khởi động nhận diện tức thì. Hãy chuyển sang chế độ AI Chuẩn.');
        } else {
          reportError('Không thể khởi động nhận diện giọng nói.');
        }
      }
    },
    [cancel, commitTranscript, flushUncommittedInterim, reportError, startElapsedTimer]
  );

  const submitAudioClip = useCallback(async (clip: RetainedAudioClip, epoch: number) => {
    if (epoch !== sessionEpochRef.current) return;
    clearRetryAudio();
    phaseRef.current = 'transcribing';
    setIsTranscribingAi(true);
    setErrorMessage(null);
    const controller = new AbortController();
    abortTranscriptionRef.current = controller;
    let failure: AudioSubmissionFailure | null = null;
    try {
      const credentials = getEligibleAudioCredentials();
      if (!credentials.length) {
        failure = describeAudioSubmissionFailure({ response: { status: 400, data: { errorCode: 'NO_KEY' } } });
        return;
      }
      const audioDataUrl = await blobToDataUrl(clip.blob);
      if (epoch !== sessionEpochRef.current) return;
      const { data } = await api.post<{
        success?: boolean; text?: string; errorCode?: string; errorCategory?: string; needsApiKey?: boolean;
      }>(
        '/ai/transcribe-audio',
        { audioDataUrl, language: clip.language, credentials },
        { suppressErrorToast: true, signal: controller.signal, timeout: 36000 }
      );
      if (epoch !== sessionEpochRef.current) return;
      if (!data?.success) {
        failure = describeAudioSubmissionFailure({ response: { data } });
        return;
      }
      const transcript = applyVietnameseSpokenPunctuation(data.text || '', clip.language);
      if (transcript) {
        // A local insertion failure is not a provider failure; do not offer a paid replay.
        try { onFinalRef.current(transcript); }
        catch { reportError('AI đã chép lời nhưng không chèn được vào ghi chú. Hãy kiểm tra ghi chú hiện tại; không tự gửi lại bản ghi.'); }
      } else reportError('AI không nhận được lời nói rõ ràng từ đoạn ghi âm.');
    } catch (err) {
      if (epoch === sessionEpochRef.current) failure = describeAudioSubmissionFailure(err);
    } finally {
      if (epoch === sessionEpochRef.current) {
        cancel();
        if (failure) {
          if (failure.retainAudio) {
            // Retain only a bounded Blob in memory: never localStorage, IndexedDB or auto-upload.
            retryAudioRef.current = clip;
            setHasRetryAudio(true);
            const retainedEpoch = sessionEpochRef.current;
            retryAudioTimerRef.current = window.setTimeout(() => {
              if (retainedEpoch !== sessionEpochRef.current || retryAudioRef.current !== clip) return;
              clearRetryAudio();
              setErrorMessage('Bản ghi tạm đã hết hạn. Hãy bắt đầu ghi âm mới.');
            }, RETAINED_AUDIO_MS);
          }
          reportError(failure.message);
        }
      }
    }
  }, [cancel, clearRetryAudio, reportError]);

  const retryAudio = useCallback(() => {
    const clip = retryAudioRef.current;
    if (phaseRef.current !== 'idle' || !clip) return;
    const epoch = ++sessionEpochRef.current;
    void submitAudioClip(clip, epoch);
  }, [submitAudioClip]);

  const discardRetryAudio = useCallback(() => {
    if (phaseRef.current !== 'idle') return;
    clearRetryAudio();
    setErrorMessage(null);
  }, [clearRetryAudio]);

  const startAiRecording = useCallback(
    async (activeLang: VoiceDictationLang) => {
      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices?.getUserMedia ||
        typeof MediaRecorder === 'undefined'
      ) {
        reportError('Trình duyệt không hỗ trợ ghi âm để chuyển giọng nói bằng AI.');
        return;
      }

      const preflightCredentials = getEligibleAudioCredentials();
      if (preflightCredentials.length === 0) {
        reportError(
          'Chưa cấu hình khóa API hỗ trợ chuyển giọng nói AI (Groq, OpenAI hoặc Gemini). Vui lòng thêm khóa trong Cài đặt.'
        );
        return;
      }

      if (phaseRef.current !== 'idle') return;
      const epoch = ++sessionEpochRef.current;
      phaseRef.current = 'starting';
      setIsStarting(true);
      setErrorMessage(null);
      setAiFallbackSuggested(false);
      setInterimText('');
      latestInterimRef.current = '';
      audioChunksRef.current = [];
      activeLangRef.current = activeLang;

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (epoch !== sessionEpochRef.current || phaseRef.current !== 'starting') {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        mediaStreamRef.current = stream;
        startStreamAudioMeter(stream);
        startElapsedTimer();

        const preferredMime = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find((m) =>
          MediaRecorder.isTypeSupported(m)
        );

        const recorderOptions: MediaRecorderOptions = {
          audioBitsPerSecond: 64000,
          ...(preferredMime ? { mimeType: preferredMime } : {}),
        };

        const recorder = new MediaRecorder(stream, recorderOptions);

        recorder.ondataavailable = (e) => {
          if (epoch === sessionEpochRef.current && e.data && e.data.size > 0) {
            audioChunksRef.current.push(e.data);
          }
        };

        recorder.onerror = () => {
          if (epoch !== sessionEpochRef.current) return;
          cancel();
          reportError('Ghi âm bị gián đoạn. Vui lòng thử lại.');
        };
        recorder.onstop = async () => {
          if (epoch !== sessionEpochRef.current) return;
          mediaRecorderRef.current = null;
          const sampledFrames = meterSampledFramesRef.current;
          const clipPeakRms = peakRmsRef.current;
          const clipSpeechFrames = speechFramesRef.current;
          clearTimers();
          stopMediaTracks();
          setIsListening(false);
          setIsStopping(false);

          const chunks = audioChunksRef.current;
          audioChunksRef.current = [];
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size < 256 || blob.size > 2_800_000) {
            cancel();
            reportError(blob.size < 256 ? 'Đoạn ghi âm quá ngắn hoặc không có dữ liệu.' : 'Đoạn ghi âm quá lớn. Vui lòng chia thành đoạn ngắn hơn.');
            return;
          }

          // Skip uploading pure-silence clips when Web Audio RMS meter actively sampled frames
          if (sampledFrames > 0 && isAudioClipSilent(clipPeakRms, clipSpeechFrames)) {
            cancel();
            reportError('Không phát hiện giọng nói trong đoạn ghi âm. Vui lòng nói gần micro hơn.');
            return;
          }

          // Provider request is started exactly once for this recording.
          await submitAudioClip({ blob, language: activeLang }, epoch);
        };

        mediaRecorderRef.current = recorder;
        recorder.start(1000);
        phaseRef.current = 'recording';
        setIsStarting(false);
        setIsListening(true);
      } catch (err) {
        if (epoch !== sessionEpochRef.current) return;
        cancel();
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          reportError('Bạn chưa cấp quyền micro. Vui lòng cho phép truy cập micro trong trình duyệt.');
        } else {
          reportError('Không thể bắt đầu ghi âm. Vui lòng kiểm tra micro trên thiết bị.');
        }
      }
    },
    [cancel, clearTimers, reportError, startElapsedTimer, startStreamAudioMeter, stopMediaTracks, submitAudioClip]
  );

  const start = useCallback(() => {
    if (phaseRef.current !== 'idle' || retryAudioRef.current) return;
    const shouldUseAi = engine === 'ai' || !isSpeechApiSupported || lang === 'auto';
    if (shouldUseAi) {
      setEngine('ai');
      void startAiRecording(lang);
    } else {
      startLiveSpeech(lang);
    }
  }, [engine, isSpeechApiSupported, lang, startAiRecording, startLiveSpeech]);

  const toggle = useCallback(() => {
    if (phaseRef.current === 'idle') start();
    else if (phaseRef.current === 'transcribing') cancel();
    else stop();
  }, [cancel, start, stop]);

  // Finish the old recording first. No delayed, untracked automatic mic reopening.
  // The chosen setting applies to the next explicitly started session.
  const changeLanguage = useCallback((nextLang: VoiceDictationLang) => {
    if (phaseRef.current !== 'idle' || retryAudioRef.current) return;
    setLang(nextLang);
    if (nextLang === 'auto') setEngine('ai');
  }, []);

  const changeEngine = useCallback((nextEngine: VoiceDictationEngine) => {
    if (phaseRef.current !== 'idle' || retryAudioRef.current) return;
    if (nextEngine === 'live' && lang === 'auto') setLang('vi-VN');
    setEngine(nextEngine);
    setAiFallbackSuggested(false);
    setErrorMessage(null);
  }, [lang]);

  const switchToAiFallback = useCallback(() => changeEngine('ai'), [changeEngine]);

  useEffect(() => () => cancel(), [cancel]);

  return {
    lang,
    setLang: changeLanguage,
    engine,
    setEngine: changeEngine,
    isListening,
    isStarting,
    isStopping,
    isTranscribingAi,
    interimText,
    audioLevel,
    elapsedSeconds,
    errorMessage,
    aiFallbackSuggested,
    hasRetryAudio,
    retryAudio,
    discardRetryAudio,
    isSpeechApiSupported,
    start,
    stop,
    cancel,
    toggle,
    switchToAiFallback,
  };
}
