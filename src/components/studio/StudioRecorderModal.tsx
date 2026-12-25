import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Circle,
  Download,
  FlipHorizontal2,
  Mic,
  MicOff,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  ScrollText,
  Square,
  UploadCloud,
  Video,
  X,
} from 'lucide-react';
import { resolveRecorderMimeType } from '../../lib/renderProfiles';

export type RecorderMode = 'screen-pip' | 'webcam' | 'screen';
export type PipCorner = 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left';

export interface StudioRecorderModalProps {
  open: boolean;
  onClose: () => void;
  onSaveRecordingToDrive: (file: File, addToTimeline: boolean) => Promise<void>;
  targetFolderName?: string;
}

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const StudioRecorderModal: React.FC<StudioRecorderModalProps> = ({
  open,
  onClose,
  onSaveRecordingToDrive,
  targetFolderName = 'My Drive',
}) => {
  const [mode, setMode] = useState<RecorderMode>('webcam');
  const [pipCorner, setPipCorner] = useState<PipCorner>('bottom-right');
  const [micEnabled, setMicEnabled] = useState(true);
  const [teleprompterEnabled, setTeleprompterEnabled] = useState(true);
  const [teleprompterMirror, setTeleprompterMirror] = useState(false);
  const [teleprompterSpeed, setTeleprompterSpeed] = useState(48); // px/sec
  const [teleprompterFontSize, setTeleprompterFontSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [teleprompterScript, setTeleprompterScript] = useState(
    'Hey everyone! Welcome back to the channel.\n\nToday I am walking through our latest project directly inside DriveCut Studio — zero uploads, zero watermarks, and instant export straight back to Google Drive.\n\nLet us jump right in!'
  );

  const [status, setStatus] = useState<'idle' | 'countdown' | 'recording' | 'paused' | 'review'>(
    'idle'
  );
  const [countdownVal, setCountdownVal] = useState(3);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [recordingTitle, setRecordingTitle] = useState(() => {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
    return `DriveCut-Recording-${stamp}`;
  });
  const [isUploading, setIsUploading] = useState(false);

  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const teleprompterBoxRef = useRef<HTMLDivElement | null>(null);
  const activeStreamsRef = useRef<MediaStream[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafCompositeRef = useRef<number | null>(null);
  const rafScrollRef = useRef<number | null>(null);
  const rafMeterRef = useRef<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const stopAllMedia = useCallback(() => {
    if (rafCompositeRef.current) cancelAnimationFrame(rafCompositeRef.current);
    if (rafScrollRef.current) cancelAnimationFrame(rafScrollRef.current);
    if (rafMeterRef.current) cancelAnimationFrame(rafMeterRef.current);
    if (timerRef.current) clearInterval(timerRef.current);
    rafCompositeRef.current = null;
    rafScrollRef.current = null;
    rafMeterRef.current = null;
    timerRef.current = null;

    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    recorderRef.current = null;

    for (const stream of activeStreamsRef.current) {
      stream.getTracks().forEach((t) => t.stop());
    }
    activeStreamsRef.current = [];

    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setMicLevel(0);
  }, []);

  useEffect(() => {
    if (!open) {
      stopAllMedia();
      if (recordedUrl) {
        URL.revokeObjectURL(recordedUrl);
        setRecordedUrl(null);
      }
      setRecordedBlob(null);
      setStatus('idle');
      setElapsedSec(0);
      setErrorMsg(null);
    }
  }, [open, recordedUrl, stopAllMedia]);

  useEffect(() => {
    return () => {
      stopAllMedia();
    };
  }, [stopAllMedia]);

  // Smooth teleprompter auto-scroll while recording
  useEffect(() => {
    if (status !== 'recording' || !teleprompterEnabled) {
      if (rafScrollRef.current) cancelAnimationFrame(rafScrollRef.current);
      rafScrollRef.current = null;
      return;
    }
    let lastTs = performance.now();
    const tick = (now: number) => {
      const dt = (now - lastTs) / 1000;
      lastTs = now;
      const el = teleprompterBoxRef.current;
      if (el) {
        el.scrollTop += teleprompterSpeed * dt;
      }
      rafScrollRef.current = requestAnimationFrame(tick);
    };
    rafScrollRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafScrollRef.current) cancelAnimationFrame(rafScrollRef.current);
    };
  }, [status, teleprompterEnabled, teleprompterSpeed]);

  const startCapturePipeline = useCallback(async () => {
    setErrorMsg(null);
    if (!navigator.mediaDevices) {
      setErrorMsg('Media capture is not supported in this browser context.');
      return;
    }

    try {
      let screenStream: MediaStream | null = null;
      let camStream: MediaStream | null = null;

      if (mode === 'screen' || mode === 'screen-pip') {
        if (typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
          throw new Error('Screen recording is not supported in this browser.');
        }
        screenStream = await navigator.mediaDevices.getDisplayMedia({
          video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
          audio: true,
        });
        activeStreamsRef.current.push(screenStream);
      }

      if (mode === 'webcam' || mode === 'screen-pip') {
        camStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
          audio: micEnabled,
        });
        activeStreamsRef.current.push(camStream);
      } else if (micEnabled) {
        try {
          const micOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
          activeStreamsRef.current.push(micOnly);
          camStream = micOnly;
        } catch {
          // Proceed without mic if user denies mic during screen-only recording
        }
      }

      // Build final MediaStream (direct stream or Canvas PiP composite)
      let outputStream: MediaStream;

      if (mode === 'screen-pip' && screenStream && camStream) {
        const canvas = document.createElement('canvas');
        canvas.width = 1280;
        canvas.height = 720;
        const ctx = canvas.getContext('2d');
        const screenVid = document.createElement('video');
        screenVid.srcObject = screenStream;
        screenVid.muted = true;
        await screenVid.play();

        const camVid = document.createElement('video');
        camVid.srcObject = camStream;
        camVid.muted = true;
        await camVid.play();

        const drawFrame = () => {
          if (!ctx) return;
          ctx.fillStyle = '#0F172A';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          if (screenVid.readyState >= 2) {
            ctx.drawImage(screenVid, 0, 0, canvas.width, canvas.height);
          }
          if (camVid.readyState >= 2) {
            const pipW = 280;
            const pipH = 158;
            const pad = 24;
            const x = pipCorner.includes('right') ? canvas.width - pipW - pad : pad;
            const y = pipCorner.includes('bottom') ? canvas.height - pipH - pad : pad;
            ctx.save();
            ctx.beginPath();
            ctx.roundRect(x, y, pipW, pipH, 14);
            ctx.clip();
            ctx.drawImage(camVid, x, y, pipW, pipH);
            ctx.restore();
            ctx.strokeStyle = 'rgba(255,255,255,0.85)';
            ctx.lineWidth = 3;
            ctx.beginPath();
            ctx.roundRect(x, y, pipW, pipH, 14);
            ctx.stroke();
          }
          rafCompositeRef.current = requestAnimationFrame(drawFrame);
        };
        rafCompositeRef.current = requestAnimationFrame(drawFrame);

        outputStream = canvas.captureStream(30);
        const audioTracks = [
          ...screenStream.getAudioTracks(),
          ...camStream.getAudioTracks(),
        ];
        audioTracks.forEach((t) => outputStream.addTrack(t));
      } else {
        const primaryVideo = (screenStream || camStream)?.getVideoTracks() ?? [];
        const audioTracks = [
          ...(screenStream?.getAudioTracks() ?? []),
          ...(camStream?.getAudioTracks() ?? []),
        ];
        outputStream = new MediaStream([...primaryVideo, ...audioTracks]);
      }

      if (previewVideoRef.current) {
        previewVideoRef.current.srcObject = outputStream;
        await previewVideoRef.current.play().catch(() => {});
      }

      // Live mic VU meter
      if (outputStream.getAudioTracks().length > 0 && typeof AudioContext !== 'undefined') {
        const actx = new AudioContext();
        audioCtxRef.current = actx;
        const src = actx.createMediaStreamSource(outputStream);
        const analyser = actx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const meterTick = () => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (let i = 0; i < buf.length; i += 1) {
            peak = Math.max(peak, Math.abs(buf[i] - 128) / 128);
          }
          setMicLevel(Math.min(100, Math.round(peak * 180)));
          rafMeterRef.current = requestAnimationFrame(meterTick);
        };
        rafMeterRef.current = requestAnimationFrame(meterTick);
      }

      // 3-2-1 Countdown
      setStatus('countdown');
      for (let c = 3; c >= 1; c -= 1) {
        setCountdownVal(c);
        await new Promise((resolve) => setTimeout(resolve, 650));
      }

      if (teleprompterBoxRef.current) {
        teleprompterBoxRef.current.scrollTop = 0;
      }

      const mimeType = resolveRecorderMimeType('auto');
      const recorder = new MediaRecorder(outputStream, {
        mimeType,
        videoBitsPerSecond: 6_000_000,
      });
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        const blob = new Blob(chunksRef.current, { type: mimeType || 'video/webm' });
        const url = URL.createObjectURL(blob);
        setRecordedBlob(blob);
        setRecordedUrl(url);
        setStatus('review');
        stopAllMedia();
      };

      recorderRef.current = recorder;
      recorder.start(500);
      setElapsedSec(0);
      setStatus('recording');

      timerRef.current = setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);
    } catch (err) {
      stopAllMedia();
      setStatus('idle');
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Could not start capture. Check camera, microphone, or screen permissions.'
      );
    }
  }, [micEnabled, mode, pipCorner, stopAllMedia]);

  const handleTogglePause = () => {
    const rec = recorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      if (timerRef.current) clearInterval(timerRef.current);
      setStatus('paused');
    } else if (rec.state === 'paused') {
      rec.resume();
      timerRef.current = setInterval(() => setElapsedSec((p) => p + 1), 1000);
      setStatus('recording');
    }
  };

  const handleStopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const handleDiscardAndRetry = () => {
    if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    setRecordedUrl(null);
    setRecordedBlob(null);
    setElapsedSec(0);
    setStatus('idle');
  };

  const handleDownloadLocal = () => {
    if (!recordedBlob || !recordedUrl) return;
    const ext = recordedBlob.type.includes('mp4') ? 'mp4' : 'webm';
    const a = document.createElement('a');
    a.href = recordedUrl;
    a.download = `${recordingTitle.trim() || 'DriveCut-Recording'}.${ext}`;
    a.click();
  };

  const handleSaveToDrive = async (addToTimeline: boolean) => {
    if (!recordedBlob) return;
    setIsUploading(true);
    setErrorMsg(null);
    try {
      const ext = recordedBlob.type.includes('mp4') ? 'mp4' : 'webm';
      const safeName = `${(recordingTitle.trim() || 'DriveCut-Recording').replace(/[^a-zA-Z0-9._ -]/g, '_')}.${ext}`;
      const file = new File([recordedBlob], safeName, {
        type: recordedBlob.type || 'video/webm',
      });
      await onSaveRecordingToDrive(file, addToTimeline);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to upload recording to Drive.');
    } finally {
      setIsUploading(false);
    }
  };

  if (!open) return null;

  const fontSizeClass =
    teleprompterFontSize === 'sm'
      ? 'text-sm leading-relaxed'
      : teleprompterFontSize === 'lg'
        ? 'text-2xl leading-snug'
        : 'text-lg leading-relaxed';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Screen, Webcam and Teleprompter Recorder"
      data-testid="studio-recorder-modal"
    >
      <div className="w-full max-w-5xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-rose-600 text-white flex items-center justify-center">
              <Video className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Studio Recorder &amp; Teleprompter
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Capture screen, webcam PiP, and mic straight into{' '}
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {targetFolderName}
                </span>{' '}
                and your timeline.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Close recorder"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 p-5 overflow-y-auto">
          {/* Left: Stage / Preview */}
          <div className="lg:col-span-8 flex flex-col gap-3">
            <div className="relative aspect-video rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
              {status === 'review' && recordedUrl ? (
                <video
                  src={recordedUrl}
                  controls
                  className="w-full h-full object-contain"
                  data-testid="recorder-review-video"
                />
              ) : (
                <video
                  ref={previewVideoRef}
                  muted
                  playsInline
                  className="w-full h-full object-contain"
                />
              )}

              {status === 'idle' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 bg-slate-950/80">
                  <div className="w-12 h-12 rounded-2xl bg-slate-800 border border-slate-700 flex items-center justify-center mb-3 text-rose-400">
                    {mode === 'webcam' ? (
                      <Camera className="w-6 h-6" />
                    ) : (
                      <Monitor className="w-6 h-6" />
                    )}
                  </div>
                  <p className="text-sm font-semibold text-white">
                    Ready to record ({mode === 'screen-pip' ? 'Screen + Webcam PiP' : mode === 'screen' ? 'Screen Only' : 'Webcam + Mic'})
                  </p>
                  <p className="mt-1 text-xs text-slate-400 max-w-md">
                    Click Start Recording below. A 3-second countdown lets you focus on the camera while the teleprompter scrolls smoothly near the lens.
                  </p>
                </div>
              )}

              {/* Live Teleprompter Overlay */}
              {teleprompterEnabled && status !== 'review' && (
                <div
                  className="absolute top-3 left-1/2 -translate-x-1/2 w-[84%] max-h-[42%] rounded-xl bg-slate-950/75 border border-white/15 backdrop-blur-md px-5 py-3 pointer-events-none"
                  data-testid="recorder-teleprompter-overlay"
                >
                  <div
                    ref={teleprompterBoxRef}
                    className={`max-h-36 overflow-hidden text-white font-medium tracking-tight ${fontSizeClass} ${
                      teleprompterMirror ? '-scale-x-100' : ''
                    }`}
                  >
                    {teleprompterScript.split('\n').map((line, i) => (
                      <p key={i} className="mb-2">
                        {line || '\u00A0'}
                      </p>
                    ))}
                  </div>
                </div>
              )}

              {/* Countdown overlay */}
              {status === 'countdown' && (
                <div className="absolute inset-0 bg-slate-950/70 flex items-center justify-center">
                  <span className="text-7xl font-bold text-white tabular-nums">
                    {countdownVal}
                  </span>
                </div>
              )}

              {/* Live REC Badge */}
              {(status === 'recording' || status === 'paused') && (
                <div className="absolute bottom-3 left-3 flex items-center gap-2 rounded-lg bg-slate-950/85 border border-white/15 px-3 py-1.5 text-xs text-white font-mono">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      status === 'recording' ? 'bg-rose-500 animate-pulse' : 'bg-amber-400'
                    }`}
                  />
                  <span>{status === 'recording' ? 'REC' : 'PAUSED'}</span>
                  <span>{formatTimer(elapsedSec)}</span>
                  <span className="ml-2 inline-flex items-center gap-1 text-[11px] text-slate-300">
                    <Mic className="w-3 h-3" />
                    <span className="w-14 h-1.5 rounded-full bg-slate-700 overflow-hidden inline-block">
                      <span
                        className="block h-full bg-emerald-400 transition-all duration-75"
                        style={{ width: `${micLevel}%` }}
                      />
                    </span>
                  </span>
                </div>
              )}
            </div>

            {errorMsg && (
              <div className="rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300">
                {errorMsg}
              </div>
            )}

            {/* Transport controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-3">
              {status === 'idle' && (
                <>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {(
                      [
                        { id: 'webcam', label: 'Webcam' },
                        { id: 'screen-pip', label: 'Screen + PiP' },
                        { id: 'screen', label: 'Screen Only' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        data-testid={`recorder-mode-${opt.id}`}
                        aria-pressed={mode === opt.id}
                        onClick={() => setMode(opt.id)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                          mode === opt.id
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setMicEnabled((v) => !v)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border inline-flex items-center gap-1 ${
                        micEnabled
                          ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                          : 'bg-white dark:bg-slate-900 text-slate-500 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {micEnabled ? <Mic className="w-3.5 h-3.5" /> : <MicOff className="w-3.5 h-3.5" />}
                      {micEnabled ? 'Mic On' : 'Mic Off'}
                    </button>
                  </div>
                  <button
                    type="button"
                    data-testid="recorder-start-btn"
                    onClick={() => void startCapturePipeline()}
                    className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold shadow-sm"
                  >
                    <Circle className="w-3.5 h-3.5 fill-current" />
                    Start Recording
                  </button>
                </>
              )}

              {(status === 'recording' || status === 'paused') && (
                <div className="w-full flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                    Recording in progress — {formatTimer(elapsedSec)}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTogglePause}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200"
                    >
                      {status === 'paused' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                      {status === 'paused' ? 'Resume' : 'Pause'}
                    </button>
                    <button
                      type="button"
                      data-testid="recorder-stop-btn"
                      onClick={handleStopRecording}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold"
                    >
                      <Square className="w-3.5 h-3.5 fill-current" />
                      Stop &amp; Review
                    </button>
                  </div>
                </div>
              )}

              {status === 'review' && (
                <div className="w-full flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={recordingTitle}
                      onChange={(e) => setRecordingTitle(e.target.value)}
                      aria-label="Recording filename"
                      className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                      placeholder="Recording name"
                    />
                    <button
                      type="button"
                      onClick={handleDiscardAndRetry}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Re-record
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadLocal}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download
                    </button>
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isUploading}
                      onClick={() => void handleSaveToDrive(false)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 text-xs font-semibold disabled:opacity-50"
                    >
                      <UploadCloud className="w-3.5 h-3.5" />
                      Save to Drive Only
                    </button>
                    <button
                      type="button"
                      disabled={isUploading}
                      data-testid="recorder-save-to-timeline-btn"
                      onClick={() => void handleSaveToDrive(true)}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {isUploading ? 'Uploading to Drive...' : 'Upload to Drive & Add to Timeline'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right: Teleprompter & PiP Settings */}
          <div className="lg:col-span-4 flex flex-col gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-950/40 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                  <ScrollText className="w-3.5 h-3.5 text-blue-600" />
                  Teleprompter Script
                </span>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={teleprompterEnabled}
                    onChange={(e) => setTeleprompterEnabled(e.target.checked)}
                    data-testid="recorder-teleprompter-toggle"
                    className="rounded border-slate-300 text-blue-600"
                  />
                  Show Overlay
                </label>
              </div>

              <textarea
                rows={7}
                value={teleprompterScript}
                onChange={(e) => setTeleprompterScript(e.target.value)}
                data-testid="recorder-teleprompter-script"
                placeholder="Paste your talking points or script here..."
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-xs text-slate-800 dark:text-slate-200 resize-none focus:outline-none focus:ring-2 focus:ring-blue-500/30"
              />

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-400">
                  <span>Scroll Speed</span>
                  <span className="font-mono font-medium">{teleprompterSpeed} px/s</span>
                </div>
                <input
                  type="range"
                  min={16}
                  max={140}
                  step={4}
                  value={teleprompterSpeed}
                  onChange={(e) => setTeleprompterSpeed(Number(e.target.value))}
                  className="w-full accent-blue-600"
                />
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1">
                  {(['sm', 'md', 'lg'] as const).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => setTeleprompterFontSize(sz)}
                      className={`px-2 py-1 rounded text-[11px] font-medium border ${
                        teleprompterFontSize === sz
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {sz.toUpperCase()}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setTeleprompterMirror((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium border ${
                    teleprompterMirror
                      ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-blue-300 dark:border-blue-800'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                  }`}
                >
                  <FlipHorizontal2 className="w-3 h-3" />
                  Mirror
                </button>
              </div>
            </div>

            {mode === 'screen-pip' && (
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 bg-slate-50/70 dark:bg-slate-950/40">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2">
                  Webcam PiP Corner
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      ['top-left', 'Top Left'],
                      ['top-right', 'Top Right'],
                      ['bottom-left', 'Bottom Left'],
                      ['bottom-right', 'Bottom Right'],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setPipCorner(id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border ${
                        pipCorner === id
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default StudioRecorderModal;
