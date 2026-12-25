import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';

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
  { code: 'auto', shortLabel: 'Tự động', label: 'Tự động nhận diện' },
];

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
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
 * Normalizes spoken Vietnamese punctuation cues cleanly without regex backtracking.
 */
export function applyVietnameseSpokenPunctuation(rawText: string, lang: VoiceDictationLang): string {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return '';
  if (lang !== 'vi-VN' && lang !== 'auto') return trimmed;

  const replacements: Array<[RegExp, string]> = [
    [/\s+xuống dòng(?=\s|$)/gi, '\n'],
    [/\s+chấm hỏi(?=\s|$)/gi, '?'],
    [/\s+chấm than(?=\s|$)/gi, '!'],
    [/\s+hai chấm(?=\s|$)/gi, ':'],
    [/\s+chấm phẩy(?=\s|$)/gi, ';'],
    [/\s+phẩy(?=\s|$)/gi, ','],
    [/\s+chấm(?=\s|$)/gi, '.'],
  ];

  let out = trimmed;
  for (const [pattern, symbol] of replacements) {
    out = out.replace(pattern, symbol);
  }
  return out
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .trim();
}

function readStoredGeminiKeys(): string[] {
  try {
    const rawPool = localStorage.getItem('fm_ai_keys');
    if (rawPool) {
      const parsed = JSON.parse(rawPool);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => (typeof item === 'string' ? item : item?.key || item?.apiKey || ''))
          .filter((k): k is string => typeof k === 'string' && k.trim().length > 0);
      }
    }
    const single = localStorage.getItem('fm_ai_key');
    if (single && single.trim()) return [single.trim()];
  } catch {
    // Ignore storage read errors
  }
  return [];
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
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const shouldKeepListeningRef = useRef(false);
  const onFinalRef = useRef(onFinalTranscript);
  const onErrorRef = useRef(onError);
  onFinalRef.current = onFinalTranscript;
  onErrorRef.current = onError;

  const isSpeechApiSupported = Boolean(getSpeechRecognitionCtor());

  const reportError = useCallback((msg: string) => {
    setErrorMessage(msg);
    onErrorRef.current?.(msg);
  }, []);

  const stopMediaTracks = useCallback(() => {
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
  }, []);

  const stop = useCallback(() => {
    shouldKeepListeningRef.current = false;
    setInterimText('');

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
  }, [stopMediaTracks]);

  const startLiveSpeech = useCallback(
    (activeLang: VoiceDictationLang) => {
      const Ctor = getSpeechRecognitionCtor();
      if (!Ctor) {
        reportError('Trình duyệt này chưa hỗ trợ nhận diện giọng nói trực tiếp. Hãy chuyển sang chế độ Chuẩn xác AI.');
        return;
      }

      setErrorMessage(null);
      setInterimText('');
      shouldKeepListeningRef.current = true;

      const recognition = new Ctor();
      recognition.lang = activeLang === 'auto' ? 'vi-VN' : activeLang;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        let interim = '';
        let finalChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          const transcript = result?.[0]?.transcript || '';
          if (result?.isFinal) {
            finalChunk += transcript;
          } else {
            interim += transcript;
          }
        }
        setInterimText(interim.trim());
        if (finalChunk.trim()) {
          const formatted = applyVietnameseSpokenPunctuation(finalChunk, activeLang);
          if (formatted) {
            onFinalRef.current(formatted);
          }
        }
      };

      recognition.onerror = (event) => {
        const code = event?.error || '';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          shouldKeepListeningRef.current = false;
          reportError('Bạn chưa cấp quyền micro. Vui lòng cho phép truy cập micro trong trình duyệt.');
        } else if (code === 'audio-capture') {
          shouldKeepListeningRef.current = false;
          reportError('Không tìm thấy micro khả dụng trên thiết bị.');
        } else if (code === 'network') {
          shouldKeepListeningRef.current = false;
          reportError('Mất kết nối mạng khi nhận diện giọng nói.');
        } else if (code && code !== 'no-speech' && code !== 'aborted') {
          reportError(`Lỗi nhận diện giọng nói (${code}).`);
        }
      };

      recognition.onend = () => {
        setInterimText('');
        if (shouldKeepListeningRef.current && recognitionRef.current === recognition) {
          try {
            recognition.start();
            return;
          } catch {
            // Fall through to clean stop
          }
        }
        recognitionRef.current = null;
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      try {
        recognition.start();
      } catch {
        recognitionRef.current = null;
        shouldKeepListeningRef.current = false;
        reportError('Không thể khởi động nhận diện giọng nói.');
      }
    },
    [reportError]
  );

  const startAiRecording = useCallback(
    async (activeLang: VoiceDictationLang) => {
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        reportError('Trình duyệt không hỗ trợ ghi âm để chuyển giọng nói bằng AI.');
        return;
      }

      setErrorMessage(null);
      setInterimText('');
      audioChunksRef.current = [];

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;

        const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg']
          .find((m) => MediaRecorder.isTypeSupported(m));

        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        recorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) {
            audioChunksRef.current.push(e.data);
          }
        };

        recorder.onstop = async () => {
          mediaRecorderRef.current = null;
          stopMediaTracks();
          setIsListening(false);

          const chunks = audioChunksRef.current;
          audioChunksRef.current = [];
          if (chunks.length === 0) return;

          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size < 256) return;

          setIsTranscribingAi(true);
          try {
            const audioDataUrl = await blobToDataUrl(blob);
            const apiKeys = readStoredGeminiKeys();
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
                ...(apiKeys.length > 0 ? { apiKeys } : {}),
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
        recorder.start();
        setIsListening(true);
      } catch (err) {
        stopMediaTracks();
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          reportError('Bạn chưa cấp quyền micro. Vui lòng cho phép truy cập micro trong trình duyệt.');
        } else {
          reportError('Không thể bắt đầu ghi âm. Vui lòng kiểm tra micro trên thiết bị.');
        }
      }
    },
    [reportError, stopMediaTracks]
  );

  const start = useCallback(() => {
    if (isListening || isTranscribingAi) return;
    if (engine === 'ai' || !isSpeechApiSupported) {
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
      if (isListening && engine === 'live') {
        stop();
        window.setTimeout(() => {
          startLiveSpeech(nextLang);
        }, 120);
      }
    },
    [engine, isListening, startLiveSpeech, stop]
  );

  // Guaranteed deterministic mic cleanup on unmount
  useEffect(() => {
    return () => {
      shouldKeepListeningRef.current = false;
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
  }, [stopMediaTracks]);

  return {
    lang,
    setLang: changeLanguage,
    engine,
    setEngine,
    isListening,
    isTranscribingAi,
    interimText,
    errorMessage,
    isSpeechApiSupported,
    start,
    stop,
    toggle,
  };
}
