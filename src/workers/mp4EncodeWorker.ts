/// <reference lib="webworker" />
import {
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
} from 'mediabunny';
import { createOpfsStreamSession, type OpfsStreamSession } from '../lib/opfsExport';

interface InitMessage {
  type: 'init';
  width: number;
  height: number;
  fps: number;
  bitrateBps: number;
  avcCodec: string;
  hardwareAcceleration: HardwareAcceleration;
  hasAudio: boolean;
  audioSampleRate?: number;
  audioChannels?: number;
  audioBitrate?: number;
  preferOpfs: boolean;
}

interface FrameMessage {
  type: 'frame';
  bitmap: ImageBitmap;
  timestampUs: number;
  durationUs: number;
  keyFrame: boolean;
}

interface AudioChunkMessage {
  type: 'audio';
  planarData: ArrayBuffer;
  numberOfFrames: number;
  numberOfChannels: number;
  sampleRate: number;
  timestampUs: number;
}

interface FinalizeMessage {
  type: 'finalize';
}

interface AbortMessage {
  type: 'abort';
}

type WorkerInMessage =
  | InitMessage
  | FrameMessage
  | AudioChunkMessage
  | FinalizeMessage
  | AbortMessage;

let output: Output | null = null;
let videoSource: EncodedVideoPacketSource | null = null;
let audioSource: EncodedAudioPacketSource | null = null;
let videoEncoder: VideoEncoder | null = null;
let audioEncoder: AudioEncoder | null = null;
let opfsSession: OpfsStreamSession | null = null;
let bufferTarget: BufferTarget | null = null;
let videoWriteChain: Promise<void> = Promise.resolve();
let audioWriteChain: Promise<void> = Promise.resolve();
let workerError: Error | null = null;
let streamedToDisk = false;

function chunkToPacket(chunk: EncodedVideoChunk | EncodedAudioChunk): EncodedPacket {
  const data = new Uint8Array(chunk.byteLength);
  chunk.copyTo(data);
  return new EncodedPacket(
    data,
    chunk.type,
    chunk.timestamp / 1_000_000,
    (chunk.duration ?? 0) / 1_000_000
  );
}

async function cleanupAll(): Promise<void> {
  try {
    videoEncoder?.close();
  } catch {
    // ignore
  }
  try {
    audioEncoder?.close();
  } catch {
    // ignore
  }
  videoEncoder = null;
  audioEncoder = null;
  if (output) {
    await output.cancel().catch(() => {});
    output = null;
  }
  if (opfsSession) {
    await opfsSession.cleanup().catch(() => {});
    opfsSession = null;
  }
  bufferTarget = null;
}

self.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data;

  try {
    if (msg.type === 'init') {
      workerError = null;
      videoWriteChain = Promise.resolve();
      audioWriteChain = Promise.resolve();

      if (msg.preferOpfs) {
        opfsSession = await createOpfsStreamSession('drivecut-worker-mp4');
      }

      const target = opfsSession
        ? new StreamTarget(opfsSession.writable)
        : (bufferTarget = new BufferTarget());
      streamedToDisk = Boolean(opfsSession);

      output = new Output({
        format: new Mp4OutputFormat({
          fastStart: streamedToDisk ? 'fragmented' : 'in-memory',
        }),
        target,
      });

      videoSource = new EncodedVideoPacketSource('avc');
      output.addVideoTrack(videoSource, { frameRate: msg.fps });

      if (msg.hasAudio && msg.audioSampleRate && msg.audioChannels) {
        audioSource = new EncodedAudioPacketSource('aac');
        output.addAudioTrack(audioSource);
      } else {
        audioSource = null;
      }

      await output.start();

      const activeVideoSource = videoSource;
      videoEncoder = new VideoEncoder({
        output: (chunk, meta) => {
          const packet = chunkToPacket(chunk);
          videoWriteChain = videoWriteChain
            .then(() => activeVideoSource.add(packet, meta))
            .catch((err) => {
              workerError = err instanceof Error ? err : new Error(String(err));
            });
        },
        error: (err) => {
          workerError = err instanceof Error ? err : new Error(String(err));
        },
      });

      videoEncoder.configure({
        codec: msg.avcCodec,
        width: msg.width,
        height: msg.height,
        bitrate: msg.bitrateBps,
        framerate: msg.fps,
        hardwareAcceleration: msg.hardwareAcceleration,
        avc: { format: 'avc' },
      });

      if (audioSource && msg.audioSampleRate && msg.audioChannels) {
        const activeAudioSource = audioSource;
        audioEncoder = new AudioEncoder({
          output: (chunk, meta) => {
            const packet = chunkToPacket(chunk);
            audioWriteChain = audioWriteChain
              .then(() => activeAudioSource.add(packet, meta))
              .catch((err) => {
                workerError = err instanceof Error ? err : new Error(String(err));
              });
          },
          error: (err) => {
            workerError = err instanceof Error ? err : new Error(String(err));
          },
        });
        audioEncoder.configure({
          codec: 'mp4a.40.2',
          sampleRate: msg.audioSampleRate,
          numberOfChannels: msg.audioChannels,
          bitrate: msg.audioBitrate ?? 128_000,
        });
      }

      self.postMessage({ type: 'ready', streamedToDisk });
      return;
    }

    if (msg.type === 'frame') {
      if (workerError) {
        msg.bitmap.close();
        throw workerError;
      }
      if (!videoEncoder) {
        msg.bitmap.close();
        throw new Error('Worker VideoEncoder is not initialized.');
      }

      // Backpressure guard inside the worker
      while (videoEncoder.encodeQueueSize > 8) {
        await new Promise((resolve) => setTimeout(resolve, 6));
      }

      const frame = new VideoFrame(msg.bitmap, {
        timestamp: msg.timestampUs,
        duration: msg.durationUs,
      });
      try {
        videoEncoder.encode(frame, { keyFrame: msg.keyFrame });
      } finally {
        frame.close();
        msg.bitmap.close();
      }
      self.postMessage({ type: 'frame-ack' });
      return;
    }

    if (msg.type === 'audio') {
      if (workerError) throw workerError;
      if (!audioEncoder) {
        self.postMessage({ type: 'audio-ack' });
        return;
      }
      while (audioEncoder.encodeQueueSize > 16) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      const audioData = new AudioData({
        format: 'f32-planar',
        sampleRate: msg.sampleRate,
        numberOfFrames: msg.numberOfFrames,
        numberOfChannels: msg.numberOfChannels,
        timestamp: msg.timestampUs,
        data: new Float32Array(msg.planarData),
      });
      try {
        audioEncoder.encode(audioData);
      } finally {
        audioData.close();
      }
      self.postMessage({ type: 'audio-ack' });
      return;
    }

    if (msg.type === 'finalize') {
      if (workerError) throw workerError;
      if (videoEncoder) {
        await videoEncoder.flush();
        videoEncoder.close();
        videoEncoder = null;
      }
      if (audioEncoder) {
        await audioEncoder.flush();
        audioEncoder.close();
        audioEncoder = null;
      }
      await Promise.all([videoWriteChain, audioWriteChain]);
      if (workerError) throw workerError;

      videoSource?.close();
      audioSource?.close();
      if (!output) {
        throw new Error('Worker muxer output was closed prematurely.');
      }
      await output.finalize();
      output = null;

      if (opfsSession) {
        const blob = await opfsSession.finalizeToBlob('video/mp4');
        await opfsSession.cleanup();
        opfsSession = null;
        self.postMessage({ type: 'done', blob, streamedToDisk: true });
        return;
      }

      const buf = bufferTarget?.buffer;
      bufferTarget = null;
      if (!buf) {
        throw new Error('Worker finalized with an empty MP4 buffer.');
      }
      self.postMessage({ type: 'done', buffer: buf, streamedToDisk: false }, [buf]);
      return;
    }

    if (msg.type === 'abort') {
      await cleanupAll();
      self.postMessage({ type: 'aborted' });
    }
  } catch (err) {
    await cleanupAll();
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
