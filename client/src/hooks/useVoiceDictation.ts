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
  if (!text) return '';
  let result = '';
  let shouldCap = true;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (shouldCap && /\p{L}/u.test(ch)) {
      result += ch.toLocaleUpperCase('vi-VN');
      shouldCap = false;
      continue;
    }
    result += ch;
    if (ch === '.' || ch === '?' || ch === '!' || ch === '\n') {
      shouldCap = true;
    } else if (/\S/.test(ch)) {
      shouldCap = false;
    }
  }
  return result;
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
    .replace(/([,.;:!?])([^\s\n,.;:!?])/g, '$1 $2')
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

export interface UseVoiceDictationOptions {
  onFinalTranscript: (text: string) => void;
  onError?: (message: string) => void;
}

export function useVoiceDictation({ onFinalTranscript, onError }: UseVoiceDictationOptions) {
  const [lang, setLang] = useState<VoiceDictationLang>('vi-VN');
  const [engine, setEngine] = useState<VoiceDictationEngine>('live');
  const [isListening, setIsListening] = useState(false);
  const [isTranscribingAi, setIsTranscribingAi] = useState(false);
  const [interimText, setInterimText] = useState('');
  const [audioLevel, setAudioLevel] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [aiFallbackSuggested, setAiFallbackSuggested] = useState(false);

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
  const lastCommittedSegmentRef = useRef('');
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
    elapsedTimerRef.current = window.setInterval(() => {
      setElapsedSeconds((prev) => prev + 1);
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
    const deduped = deduplicateTranscriptChunk(lastCommittedSegmentRef.current, rawChunk);
    if (!deduped) return;
    const formatted = applyVietnameseSpokenPunctuation(deduped, activeLang);
    if (!formatted) return;
    lastCommittedSegmentRef.current = formatted;
    onFinalRef.current(formatted);
  }, []);

  const flushUncommittedInterim = useCallback((activeLang: VoiceDictationLang) => {
    const pending = latestInterimRef.current;
    latestInterimRef.current = '';
    setInterimText('');
    const flushed = flushPendingTranscript(pending, lastCommittedSegmentRef.current, activeLang);
    if (flushed) {
      lastCommittedSegmentRef.current = flushed;
      onFinalRef.current(flushed);
    }
  }, []);

  const stop = useCallback(() => {
    shouldKeepListeningRef.current = false;
    sessionEpochRef.current += 1;
    clearTimers();

    // Flush pending interim ONLY on explicit user stop()
    flushUncommittedInterim(activeLangRef.current);

    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onend = null;
      rec.onerror = null;
      rec.onresult = null;
      try {
        rec.stop();
      } catch {
        // Ignore stop errors
      }
      stopAudioMeter();
      setIsListening(false);
    }

    if (mediaRecorderRef.current) {
      const recorder = mediaRecorderRef.current;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          stopMediaTracks();
          setIsListening(false);
        }
      } else {
        stopMediaTracks();
        setIsListening(false);
      }
      return;
    }

    stopMediaTracks();
    setIsListening(false);
  }, [clearTimers, flushUncommittedInterim, stopAudioMeter, stopMediaTracks]);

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
        setErrorMessage(null);
        setAiFallbackSuggested(false);
        setInterimText('');
        latestInterimRef.current = '';
        lastCommittedSegmentRef.current = '';
        startElapsedTimer();
      }

      const epoch = ++sessionEpochRef.current;
      committedResultsRef.current = new Map();
      activeLangRef.current = activeLang;
      shouldKeepListeningRef.current = true;

      const recognition = new Ctor();
      recognition.lang = activeLang === 'auto' ? resolveAutoLiveLocale() : activeLang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        if (epoch !== sessionEpochRef.current) return;
        setIsListening(true);
        setAudioLevel(0.26);
      };

      recognition.onresult = (event) => {
        if (epoch !== sessionEpochRef.current) return;

        let interim = '';
        let finalChunk = '';
        const startIdx = Math.max(0, event.resultIndex || 0);

        for (let i = startIdx; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = pickBestAlternative(result);
          if (!transcript) continue;
          if (result?.isFinal) {
            if (committedResultsRef.current.has(i)) continue;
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
        if (code === 'no-speech' || code === 'aborted') {
          return;
        }
        shouldKeepListeningRef.current = false;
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

        // Auto-restart NEVER flushes unfinalized noisy interim hypotheses into the note
        if (shouldKeepListeningRef.current && recognitionRef.current === recognition) {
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

        recognitionRef.current = null;
        latestInterimRef.current = '';
        setInterimText('');
        clearTimers();
        setAudioLevel(0);
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      try {
        recognition.start();
      } catch {
        recognitionRef.current = null;
        shouldKeepListeningRef.current = false;
        clearTimers();
        setAudioLevel(0);
        if (hasEligibleAudioCredential()) {
          setAiFallbackSuggested(true);
          reportError('Không thể khởi động nhận diện tức thì. Hãy chuyển sang chế độ AI Chuẩn.');
        } else {
          reportError('Không thể khởi động nhận diện giọng nói.');
        }
      }
    },
    [clearTimers, commitTranscript, reportError, startElapsedTimer]
  );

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
          if (e.data && e.data.size > 0) {
            audioChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = async () => {
          mediaRecorderRef.current = null;
          const sampledFrames = meterSampledFramesRef.current;
          const clipPeakRms = peakRmsRef.current;
          const clipSpeechFrames = speechFramesRef.current;
          clearTimers();
          stopMediaTracks();
          setIsListening(false);

          const chunks = audioChunksRef.current;
          audioChunksRef.current = [];
          if (chunks.length === 0) return;

          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size < 256) return;

          // Skip uploading pure-silence clips when Web Audio RMS meter actively sampled frames
          if (sampledFrames > 0 && isAudioClipSilent(clipPeakRms, clipSpeechFrames)) {
            reportError('Không phát hiện giọng nói trong đoạn ghi âm. Vui lòng nói gần micro hơn.');
            return;
          }

          setIsTranscribingAi(true);
          try {
            const audioDataUrl = await blobToDataUrl(blob);
            const credentials = getEligibleAudioCredentials();
            const { data } = await api.post<{
              success?: boolean;
              text?: string;
              message?: string;
              error?: string;
            }>(
              '/ai/transcribe-audio',
              {
                audioDataUrl,
                language: activeLang,
                ...(credentials.length > 0 ? { credentials } : {}),
              },
              { suppressErrorToast: true }
            );
            if (!data?.success) {
              throw new Error(data?.message || data?.error || 'Không thể chuyển giọng nói thành văn bản.');
            }
            const transcript = applyVietnameseSpokenPunctuation(data.text || '', activeLang);
            if (transcript) {
              onFinalRef.current(transcript);
            }
          } catch (err) {
            reportError(err instanceof Error ? err.message : 'Lỗi khi chuyển giọng nói AI.');
          } finally {
            setIsTranscribingAi(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start(250);
        setIsListening(true);
      } catch (err) {
        clearTimers();
        stopMediaTracks();
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          reportError('Bạn chưa cấp quyền micro. Vui lòng cho phép truy cập micro trong trình duyệt.');
        } else {
          reportError('Không thể bắt đầu ghi âm. Vui lòng kiểm tra micro trên thiết bị.');
        }
      }
    },
    [clearTimers, reportError, startElapsedTimer, startStreamAudioMeter, stopMediaTracks]
  );

  const start = useCallback(() => {
    if (isListening || isTranscribingAi) return;
    const hasAudioKey = hasEligibleAudioCredential();
    const shouldUseAi =
      engine === 'ai' || !isSpeechApiSupported || (lang === 'auto' && hasAudioKey);
    if (shouldUseAi) {
      if (lang === 'auto' && hasAudioKey && engine !== 'ai') {
        setEngine('ai');
      }
      void startAiRecording(lang);
    } else {
      startLiveSpeech(lang);
    }
  }, [engine, isListening, isSpeechApiSupported, isTranscribingAi, lang, startAiRecording, startLiveSpeech]);

  const toggle = useCallback(() => {
    if (isListening) {
      stop();
    } else {
      start();
    }
  }, [isListening, start, stop]);

  const changeLanguage = useCallback(
    (nextLang: VoiceDictationLang) => {
      setLang(nextLang);
      if (!isListening) return;
      const hasAudioKey = hasEligibleAudioCredential();
      if (engine === 'live') {
        if (nextLang === 'auto' && hasAudioKey) {
          stop();
          setEngine('ai');
          window.setTimeout(() => {
            void startAiRecording('auto');
          }, 90);
          return;
        }
        stop();
        window.setTimeout(() => {
          startLiveSpeech(nextLang);
        }, 90);
      }
    },
    [engine, isListening, startAiRecording, startLiveSpeech, stop]
  );

  const changeEngine = useCallback(
    (nextEngine: VoiceDictationEngine) => {
      setEngine(nextEngine);
      setAiFallbackSuggested(false);
      if (!isListening) return;
      stop();
      window.setTimeout(() => {
        if (nextEngine === 'ai') {
          void startAiRecording(lang);
        } else {
          startLiveSpeech(lang);
        }
      }, 90);
    },
    [isListening, lang, startAiRecording, startLiveSpeech, stop]
  );

  const switchToAiFallback = useCallback(() => {
    setAiFallbackSuggested(false);
    setEngine('ai');
    if (isListening) {
      stop();
      window.setTimeout(() => {
        void startAiRecording(lang);
      }, 90);
    } else {
      void startAiRecording(lang);
    }
  }, [isListening, lang, startAiRecording, stop]);

  // Guaranteed deterministic mic + AudioContext + rAF cleanup on unmount
  useEffect(() => {
    return () => {
      shouldKeepListeningRef.current = false;
      sessionEpochRef.current += 1;
      clearTimers();
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort();
        } catch {
          // Ignore abort errors
        }
        recognitionRef.current = null;
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore stop errors
        }
      }
      mediaRecorderRef.current = null;
      stopMediaTracks();
    };
  }, [clearTimers, stopMediaTracks]);

  return {
    lang,
    setLang: changeLanguage,
    engine,
    setEngine: changeEngine,
    isListening,
    isTranscribingAi,
    interimText,
    audioLevel,
    elapsedSeconds,
    errorMessage,
    aiFallbackSuggested,
    isSpeechApiSupported,
    start,
    stop,
    toggle,
    switchToAiFallback,
  };
}
