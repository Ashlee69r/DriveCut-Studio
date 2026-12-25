import { VideoFilterPreset } from '../types/drive';

export interface ClipFilterConfig {
  preset: VideoFilterPreset;
  contrast: number;
  brightness: number;
}

export interface VideoFilterPresetOption {
  id: VideoFilterPreset;
  label: string;
  shortLabel: string;
  modeIndex: number;
}

export const DEFAULT_CLIP_FILTER: ClipFilterConfig = {
  preset: 'none',
  contrast: 1,
  brightness: 0,
};

export const VIDEO_FILTER_PRESETS: readonly VideoFilterPresetOption[] = [
  { id: 'none', label: 'Original', shortLabel: 'Original', modeIndex: 0 },
  { id: 'grayscale', label: 'Grayscale', shortLabel: 'B&W', modeIndex: 1 },
  { id: 'sepia', label: 'Sepia', shortLabel: 'Sepia', modeIndex: 2 },
  { id: 'vintage', label: 'Warm Film', shortLabel: 'Warm', modeIndex: 3 },
  { id: 'invert', label: 'Invert', shortLabel: 'Invert', modeIndex: 4 },
] as const;

export const MIN_FILTER_CONTRAST = 0.5;
export const MAX_FILTER_CONTRAST = 2.0;
export const MIN_FILTER_BRIGHTNESS = -0.3;
export const MAX_FILTER_BRIGHTNESS = 0.3;

export function clampFilterContrast(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const clamped = Math.max(MIN_FILTER_CONTRAST, Math.min(MAX_FILTER_CONTRAST, value));
  return Number((Math.round(clamped * 20) / 20).toFixed(2));
}

export function clampFilterBrightness(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const clamped = Math.max(
    MIN_FILTER_BRIGHTNESS,
    Math.min(MAX_FILTER_BRIGHTNESS, value)
  );
  return Number((Math.round(clamped * 20) / 20).toFixed(2));
}

export function isVideoFilterPreset(value: unknown): value is VideoFilterPreset {
  return (
    value === 'none' ||
    value === 'grayscale' ||
    value === 'sepia' ||
    value === 'vintage' ||
    value === 'invert'
  );
}

export function normalizeClipFilter(
  input?: {
    filterPreset?: VideoFilterPreset;
    contrast?: number;
    brightness?: number;
  } | null
): ClipFilterConfig {
  return {
    preset: isVideoFilterPreset(input?.filterPreset) ? input!.filterPreset : 'none',
    contrast:
      typeof input?.contrast === 'number' ? clampFilterContrast(input.contrast) : 1,
    brightness:
      typeof input?.brightness === 'number'
        ? clampFilterBrightness(input.brightness)
        : 0,
  };
}

export function hasActiveClipFilter(filter: ClipFilterConfig): boolean {
  return (
    filter.preset !== 'none' ||
    Math.abs(filter.contrast - 1) > 0.005 ||
    Math.abs(filter.brightness) > 0.005
  );
}

export function areClipFiltersEqual(
  a: ClipFilterConfig,
  b: ClipFilterConfig
): boolean {
  return (
    a.preset === b.preset &&
    Math.abs(a.contrast - b.contrast) <= 0.005 &&
    Math.abs(a.brightness - b.brightness) <= 0.005
  );
}

export function buildClipFilterPatch(filter: ClipFilterConfig): {
  filterPreset: VideoFilterPreset;
  contrast: number;
  brightness: number;
} {
  return {
    filterPreset: filter.preset,
    contrast: clampFilterContrast(filter.contrast),
    brightness: clampFilterBrightness(filter.brightness),
  };
}

export function getFilterModeIndex(preset: VideoFilterPreset): number {
  const match = VIDEO_FILTER_PRESETS.find((item) => item.id === preset);
  return match ? match.modeIndex : 0;
}

export function formatClipFilterSummary(filter: ClipFilterConfig): string | null {
  if (!hasActiveClipFilter(filter)) return null;
  const presetMeta = VIDEO_FILTER_PRESETS.find((item) => item.id === filter.preset);
  const contrastPct = Math.round(filter.contrast * 100);
  const hasContrast = Math.abs(filter.contrast - 1) > 0.005;
  const brightnessPct = Math.round(filter.brightness * 100);
  const hasBrightness = Math.abs(filter.brightness) > 0.005;

  const parts: string[] = [];
  if (filter.preset !== 'none') {
    parts.push(
      hasContrast || hasBrightness
        ? (presetMeta?.shortLabel ?? filter.preset)
        : (presetMeta?.label ?? filter.preset)
    );
  }
  if (hasContrast) {
    parts.push(filter.preset !== 'none' ? `${contrastPct}%` : `Contrast ${contrastPct}%`);
  }
  if (hasBrightness) {
    const signed = brightnessPct > 0 ? `+${brightnessPct}%` : `${brightnessPct}%`;
    parts.push(`Bright ${signed}`);
  }
  return parts.join(' · ');
}

export function buildCssFilterFallback(filter: ClipFilterConfig): string {
  const parts: string[] = [];
  if (filter.preset === 'grayscale') {
    parts.push('grayscale(1)');
  } else if (filter.preset === 'sepia') {
    parts.push('sepia(1)');
  } else if (filter.preset === 'vintage') {
    parts.push('sepia(0.38) saturate(1.18)');
  } else if (filter.preset === 'invert') {
    parts.push('invert(1)');
  }
  if (Math.abs(filter.brightness) > 0.005) {
    parts.push(`brightness(${Math.round((1 + filter.brightness) * 100)}%)`);
  }
  if (Math.abs(filter.contrast - 1) > 0.005) {
    parts.push(`contrast(${Math.round(filter.contrast * 100)}%)`);
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export const VERTEX_SHADER_SOURCE = `
attribute vec2 a_position;
attribute vec2 a_texCoord;
varying vec2 v_texCoord;

void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
  v_texCoord = a_texCoord;
}
`;

export const FRAGMENT_SHADER_SOURCE = `
precision mediump float;

uniform sampler2D u_image;
uniform int u_filterMode;
uniform float u_contrast;
uniform float u_brightness;
varying vec2 v_texCoord;

void main() {
  vec4 texel = texture2D(u_image, v_texCoord);
  vec3 rgb = texel.rgb;

  if (u_filterMode == 1) {
    // BT.709 perceptual luminance grayscale
    float lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    rgb = vec3(lum);
  } else if (u_filterMode == 2) {
    // Classic sepia color matrix
    rgb = vec3(
      dot(rgb, vec3(0.393, 0.769, 0.189)),
      dot(rgb, vec3(0.349, 0.686, 0.168)),
      dot(rgb, vec3(0.272, 0.534, 0.131))
    );
  } else if (u_filterMode == 3) {
    // Warm film grade with lifted shadows
    rgb = vec3(
      rgb.r * 1.08 + 0.03,
      rgb.g * 1.01 + 0.015,
      rgb.b * 0.86 + 0.03
    );
  } else if (u_filterMode == 4) {
    // Color inversion
    rgb = vec3(1.0) - rgb;
  }

  // Apply brightness offset and mid-gray contrast scaling
  rgb = rgb + u_brightness;
  rgb = (rgb - 0.5) * u_contrast + 0.5;
  rgb = clamp(rgb, 0.0, 1.0);

  gl_FragColor = vec4(rgb, texel.a);
}
`;

function compileShader(
  gl: WebGLRenderingContext,
  type: number,
  source: string
): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export interface WebGLProcessorOptions {
  powerPreference?: WebGLPowerPreference;
}

export class WebGLFilterProcessor {
  private canvas: HTMLCanvasElement | null = null;
  private gl: WebGLRenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private positionBuffer: WebGLBuffer | null = null;
  private texCoordBuffer: WebGLBuffer | null = null;
  private texture: WebGLTexture | null = null;
  private uImageLocation: WebGLUniformLocation | null = null;
  private uFilterModeLocation: WebGLUniformLocation | null = null;
  private uContrastLocation: WebGLUniformLocation | null = null;
  private uBrightnessLocation: WebGLUniformLocation | null = null;
  private contextFailed = false;
  private readonly powerPreference: WebGLPowerPreference;

  constructor(options: WebGLProcessorOptions = {}) {
    this.powerPreference = options.powerPreference ?? 'high-performance';
  }

  private ensureContext(): WebGLRenderingContext | null {
    if (this.gl && !this.gl.isContextLost()) {
      return this.gl;
    }
    if (this.gl && this.gl.isContextLost()) {
      this.gl = null;
      this.program = null;
      this.positionBuffer = null;
      this.texCoordBuffer = null;
      this.texture = null;
      this.uImageLocation = null;
      this.uFilterModeLocation = null;
      this.uContrastLocation = null;
      this.uBrightnessLocation = null;
      this.canvas = null;
    }
    if (this.contextFailed || typeof document === 'undefined') {
      return null;
    }

    try {
      const canvas = this.canvas ?? document.createElement('canvas');
      this.canvas = canvas;
      const gl = canvas.getContext('webgl', {
        alpha: true,
        antialias: false,
        depth: false,
        stencil: false,
        preserveDrawingBuffer: true,
        premultipliedAlpha: false,
        powerPreference: this.powerPreference,
      }) as WebGLRenderingContext | null;

      if (!gl || gl.isContextLost()) {
        this.contextFailed = true;
        return null;
      }

      const vertShader = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_SOURCE);
      const fragShader = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_SOURCE);
      if (!vertShader || !fragShader) {
        if (vertShader) gl.deleteShader(vertShader);
        if (fragShader) gl.deleteShader(fragShader);
        this.contextFailed = true;
        return null;
      }

      const program = gl.createProgram();
      if (!program) {
        gl.deleteShader(vertShader);
        gl.deleteShader(fragShader);
        this.contextFailed = true;
        return null;
      }

      gl.attachShader(program, vertShader);
      gl.attachShader(program, fragShader);
      gl.linkProgram(program);
      gl.deleteShader(vertShader);
      gl.deleteShader(fragShader);

      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        gl.deleteProgram(program);
        this.contextFailed = true;
        return null;
      }

      const posLoc = gl.getAttribLocation(program, 'a_position');
      const texLoc = gl.getAttribLocation(program, 'a_texCoord');

      const positionBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([
          -1, -1,
          1, -1,
          -1, 1,
          -1, 1,
          1, -1,
          1, 1,
        ]),
        gl.STATIC_DRAW
      );
      gl.enableVertexAttribArray(posLoc);
      gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

      // Map NDC top (+1) to texture v=0 and NDC bottom (-1) to v=1 so DOM sources render upright
      const texCoordBuffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, texCoordBuffer);
      gl.bufferData(
        gl.ARRAY_BUFFER,
        new Float32Array([
          0, 1,
          1, 1,
          0, 0,
          0, 0,
          1, 1,
          1, 0,
        ]),
        gl.STATIC_DRAW
      );
      gl.enableVertexAttribArray(texLoc);
      gl.vertexAttribPointer(texLoc, 2, gl.FLOAT, false, 0, 0);

      const texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      gl.useProgram(program);
      this.uImageLocation = gl.getUniformLocation(program, 'u_image');
      this.uFilterModeLocation = gl.getUniformLocation(program, 'u_filterMode');
      this.uContrastLocation = gl.getUniformLocation(program, 'u_contrast');
      this.uBrightnessLocation = gl.getUniformLocation(program, 'u_brightness');

      this.gl = gl;
      this.program = program;
      this.positionBuffer = positionBuffer;
      this.texCoordBuffer = texCoordBuffer;
      this.texture = texture;
      return gl;
    } catch {
      this.contextFailed = true;
      return null;
    }
  }

  isWebGLAvailable(): boolean {
    return this.ensureContext() !== null;
  }

  applyFilter(
    source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
    width: number,
    height: number,
    filter: ClipFilterConfig
  ): HTMLCanvasElement | null {
    const gl = this.ensureContext();
    if (!gl || !this.canvas || !this.program || !this.texture) {
      return null;
    }

    const maxTexSize = Math.min(2048, Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 2048);
    let targetW = Math.max(1, Math.round(width));
    let targetH = Math.max(1, Math.round(height));
    if (targetW > maxTexSize || targetH > maxTexSize) {
      const scale = Math.min(maxTexSize / targetW, maxTexSize / targetH);
      targetW = Math.max(1, Math.round(targetW * scale));
      targetH = Math.max(1, Math.round(targetH * scale));
    }

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    gl.viewport(0, 0, targetW, targetH);
    gl.useProgram(this.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);

    if (this.uImageLocation) gl.uniform1i(this.uImageLocation, 0);
    if (this.uFilterModeLocation) {
      gl.uniform1i(this.uFilterModeLocation, getFilterModeIndex(filter.preset));
    }
    if (this.uContrastLocation) {
      gl.uniform1f(this.uContrastLocation, clampFilterContrast(filter.contrast));
    }
    if (this.uBrightnessLocation) {
      gl.uniform1f(
        this.uBrightnessLocation,
        clampFilterBrightness(filter.brightness)
      );
    }

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    return this.canvas;
  }

  dispose(): void {
    const gl = this.gl;
    if (gl && !gl.isContextLost()) {
      if (this.texture) gl.deleteTexture(this.texture);
      if (this.positionBuffer) gl.deleteBuffer(this.positionBuffer);
      if (this.texCoordBuffer) gl.deleteBuffer(this.texCoordBuffer);
      if (this.program) gl.deleteProgram(this.program);
    }
    this.gl = null;
    this.program = null;
    this.positionBuffer = null;
    this.texCoordBuffer = null;
    this.texture = null;
    this.canvas = null;
  }
}

export const WGSL_FILTER_SHADER_SOURCE = `
struct FilterUniforms {
  filterMode: u32,
  contrast: f32,
  brightness: f32,
  _pad: f32,
};

struct VertexOut {
  @builtin(position) position: vec4<f32>,
  @location(0) texCoord: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) idx: u32) -> VertexOut {
  var positions = array<vec2<f32>, 6>(
    vec2<f32>(-1.0, -1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>( 1.0, -1.0),
    vec2<f32>( 1.0,  1.0)
  );
  var texCoords = array<vec2<f32>, 6>(
    vec2<f32>(0.0, 1.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(0.0, 0.0),
    vec2<f32>(0.0, 0.0),
    vec2<f32>(1.0, 1.0),
    vec2<f32>(1.0, 0.0)
  );
  var out: VertexOut;
  out.position = vec4<f32>(positions[idx], 0.0, 1.0);
  out.texCoord = texCoords[idx];
  return out;
}

@group(0) @binding(0) var u_sampler: sampler;
@group(0) @binding(1) var u_texture: texture_2d<f32>;
@group(0) @binding(2) var<uniform> u_params: FilterUniforms;

@fragment
fn fs_main(@location(0) texCoord: vec2<f32>) -> @location(0) vec4<f32> {
  let texel = textureSample(u_texture, u_sampler, texCoord);
  var rgb = texel.rgb;

  if (u_params.filterMode == 1u) {
    let lum = dot(rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    rgb = vec3<f32>(lum, lum, lum);
  } else if (u_params.filterMode == 2u) {
    rgb = vec3<f32>(
      dot(rgb, vec3<f32>(0.393, 0.769, 0.189)),
      dot(rgb, vec3<f32>(0.349, 0.686, 0.168)),
      dot(rgb, vec3<f32>(0.272, 0.534, 0.131))
    );
  } else if (u_params.filterMode == 3u) {
    rgb = vec3<f32>(
      rgb.r * 1.08 + 0.03,
      rgb.g * 1.01 + 0.015,
      rgb.b * 0.86 + 0.03
    );
  } else if (u_params.filterMode == 4u) {
    rgb = vec3<f32>(1.0, 1.0, 1.0) - rgb;
  }

  rgb = rgb + vec3<f32>(u_params.brightness, u_params.brightness, u_params.brightness);
  rgb = (rgb - vec3<f32>(0.5, 0.5, 0.5)) * u_params.contrast + vec3<f32>(0.5, 0.5, 0.5);
  rgb = clamp(rgb, vec3<f32>(0.0, 0.0, 0.0), vec3<f32>(1.0, 1.0, 1.0));
  return vec4<f32>(rgb, texel.a);
}
`;

interface WebGpuTextureViewLike {
  label?: string;
}

interface WebGpuTextureLike {
  createView: () => WebGpuTextureViewLike;
  destroy?: () => void;
}

interface WebGpuBufferLike {
  destroy?: () => void;
}

interface WebGpuCanvasContextLike {
  configure: (config: {
    device: WebGpuDeviceLike;
    format: string;
    alphaMode?: 'opaque' | 'premultiplied';
  }) => void;
  getCurrentTexture: () => WebGpuTextureLike;
}

interface WebGpuRenderPassEncoderLike {
  setPipeline: (pipeline: unknown) => void;
  setBindGroup: (index: number, bindGroup: unknown) => void;
  draw: (vertexCount: number) => void;
  end: () => void;
}

interface WebGpuCommandEncoderLike {
  beginRenderPass: (descriptor: unknown) => WebGpuRenderPassEncoderLike;
  finish: () => unknown;
}

interface WebGpuDeviceLike {
  lost?: Promise<unknown>;
  destroy?: () => void;
  createShaderModule: (descriptor: { code: string }) => unknown;
  createRenderPipeline: (descriptor: unknown) => unknown;
  createSampler: (descriptor: unknown) => unknown;
  createBuffer: (descriptor: { size: number; usage: number }) => WebGpuBufferLike;
  createTexture: (descriptor: {
    size: [number, number, number];
    format: string;
    usage: number;
  }) => WebGpuTextureLike;
  createBindGroup: (descriptor: unknown) => unknown;
  createCommandEncoder: () => WebGpuCommandEncoderLike;
  queue: {
    writeBuffer: (
      buffer: WebGpuBufferLike,
      offset: number,
      data: ArrayBufferView
    ) => void;
    copyExternalImageToTexture: (
      source: { source: HTMLVideoElement | HTMLCanvasElement; flipY?: boolean },
      destination: { texture: WebGpuTextureLike },
      copySize: [number, number]
    ) => void;
    submit: (commandBuffers: unknown[]) => void;
  };
}

interface WebGpuAdapterLike {
  requestDevice: () => Promise<WebGpuDeviceLike>;
}

interface WebGpuNavigatorLike {
  gpu?: {
    requestAdapter: (options?: {
      powerPreference?: 'low-power' | 'high-performance';
    }) => Promise<WebGpuAdapterLike | null>;
    getPreferredCanvasFormat: () => string;
  };
}

export class WebGPUFilterProcessor {
  private canvas: HTMLCanvasElement | null = null;
  private stagingCanvas: HTMLCanvasElement | null = null;
  private context: WebGpuCanvasContextLike | null = null;
  private device: WebGpuDeviceLike | null = null;
  private pipeline: { getBindGroupLayout?: (index: number) => unknown } | null = null;
  private sampler: unknown = null;
  private uniformBuffer: WebGpuBufferLike | null = null;
  private sourceTexture: WebGpuTextureLike | null = null;
  private sourceTextureSize: { width: number; height: number } | null = null;
  private bindGroup: unknown = null;
  private format = 'bgra8unorm';
  private initialized = false;
  private failed = false;
  private disposed = false;

  async init(): Promise<boolean> {
    if (this.disposed || this.failed) return false;
    if (this.initialized && this.device && this.context && this.pipeline) {
      return true;
    }
    if (typeof document === 'undefined' || typeof navigator === 'undefined') {
      this.failed = true;
      return false;
    }

    const gpu = (navigator as Navigator & WebGpuNavigatorLike).gpu;
    if (!gpu || typeof gpu.requestAdapter !== 'function') {
      this.failed = true;
      return false;
    }

    try {
      const adapter = await gpu.requestAdapter({
        powerPreference: 'high-performance',
      });
      if (!adapter || this.disposed) {
        this.failed = true;
        return false;
      }

      const device = (await adapter.requestDevice()) as unknown as WebGpuDeviceLike | null;
      if (!device || this.disposed) {
        device?.destroy?.();
        this.failed = true;
        return false;
      }

      const canvas = document.createElement('canvas');
      const context = canvas.getContext(
        'webgpu'
      ) as unknown as WebGpuCanvasContextLike | null;
      if (!context) {
        device.destroy?.();
        this.failed = true;
        return false;
      }

      const format =
        typeof gpu.getPreferredCanvasFormat === 'function'
          ? gpu.getPreferredCanvasFormat()
          : 'bgra8unorm';
      context.configure({
        device,
        format,
        alphaMode: 'premultiplied',
      });

      const shaderModule = device.createShaderModule({
        code: WGSL_FILTER_SHADER_SOURCE,
      });

      const pipeline = device.createRenderPipeline({
        layout: 'auto',
        vertex: {
          module: shaderModule,
          entryPoint: 'vs_main',
        },
        fragment: {
          module: shaderModule,
          entryPoint: 'fs_main',
          targets: [{ format }],
        },
        primitive: {
          topology: 'triangle-list',
        },
      }) as { getBindGroupLayout?: (index: number) => unknown };

      const gpuBufferUsage = (
        globalThis as unknown as {
          GPUBufferUsage?: { UNIFORM: number; COPY_DST: number };
        }
      ).GPUBufferUsage;
      const uniformUsage = gpuBufferUsage
        ? gpuBufferUsage.UNIFORM | gpuBufferUsage.COPY_DST
        : 0x0040 | 0x0008;

      const uniformBuffer = device.createBuffer({
        size: 16,
        usage: uniformUsage,
      });

      const sampler = device.createSampler({
        magFilter: 'linear',
        minFilter: 'linear',
        addressModeU: 'clamp-to-edge',
        addressModeV: 'clamp-to-edge',
      });

      this.canvas = canvas;
      this.context = context;
      this.device = device;
      this.format = format;
      this.pipeline = pipeline;
      this.sampler = sampler;
      this.uniformBuffer = uniformBuffer;
      this.initialized = true;

      device.lost
        ?.then(() => {
          this.failed = true;
          this.initialized = false;
        })
        .catch(() => {});

      return true;
    } catch {
      this.failed = true;
      return false;
    }
  }

  isWebGPUAvailable(): boolean {
    return (
      !this.disposed &&
      !this.failed &&
      this.initialized &&
      Boolean(this.device && this.context && this.pipeline)
    );
  }

  private toExternalImageSource(
    source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
    width: number,
    height: number
  ): HTMLVideoElement | HTMLCanvasElement | null {
    if (
      typeof HTMLImageElement !== 'undefined' &&
      source instanceof HTMLImageElement
    ) {
      const staging =
        this.stagingCanvas ?? document.createElement('canvas');
      this.stagingCanvas = staging;
      if (staging.width !== width || staging.height !== height) {
        staging.width = width;
        staging.height = height;
      }
      const ctx = staging.getContext('2d');
      if (!ctx) return null;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0, width, height);
      return staging;
    }
    return source as HTMLVideoElement | HTMLCanvasElement;
  }

  applyFilter(
    source: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement,
    width: number,
    height: number,
    filter: ClipFilterConfig
  ): HTMLCanvasElement | null {
    if (
      !this.isWebGPUAvailable() ||
      !this.canvas ||
      !this.context ||
      !this.device ||
      !this.pipeline ||
      !this.uniformBuffer
    ) {
      return null;
    }

    const targetW = Math.max(1, Math.min(4096, Math.round(width)));
    const targetH = Math.max(1, Math.min(4096, Math.round(height)));

    try {
      const externalSource = this.toExternalImageSource(source, targetW, targetH);
      if (!externalSource) return null;

      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
        this.context.configure({
          device: this.device,
          format: this.format,
          alphaMode: 'premultiplied',
        });
      }

      if (
        !this.sourceTexture ||
        this.sourceTextureSize?.width !== targetW ||
        this.sourceTextureSize?.height !== targetH
      ) {
        this.sourceTexture?.destroy?.();
        const gpuTextureUsage = (
          globalThis as unknown as {
            GPUTextureUsage?: {
              TEXTURE_BINDING: number;
              COPY_DST: number;
              RENDER_ATTACHMENT: number;
            };
          }
        ).GPUTextureUsage;
        const usage = gpuTextureUsage
          ? gpuTextureUsage.TEXTURE_BINDING |
            gpuTextureUsage.COPY_DST |
            gpuTextureUsage.RENDER_ATTACHMENT
          : 0x04 | 0x02 | 0x10;

        this.sourceTexture = this.device.createTexture({
          size: [targetW, targetH, 1],
          format: 'rgba8unorm',
          usage,
        });
        this.sourceTextureSize = { width: targetW, height: targetH };
        const layout = this.pipeline.getBindGroupLayout?.(0);
        if (!layout) {
          this.failed = true;
          return null;
        }
        this.bindGroup = this.device.createBindGroup({
          layout,
          entries: [
            { binding: 0, resource: this.sampler },
            { binding: 1, resource: this.sourceTexture.createView() },
            { binding: 2, resource: { buffer: this.uniformBuffer } },
          ],
        });
      }

      this.device.queue.copyExternalImageToTexture(
        { source: externalSource },
        { texture: this.sourceTexture },
        [targetW, targetH]
      );

      const uniformBytes = new ArrayBuffer(16);
      new Uint32Array(uniformBytes, 0, 1)[0] = getFilterModeIndex(filter.preset);
      const floatView = new Float32Array(uniformBytes);
      floatView[1] = clampFilterContrast(filter.contrast);
      floatView[2] = clampFilterBrightness(filter.brightness);
      floatView[3] = 0;
      this.device.queue.writeBuffer(
        this.uniformBuffer,
        0,
        new Uint8Array(uniformBytes)
      );

      const encoder = this.device.createCommandEncoder();
      const targetView = this.context.getCurrentTexture().createView();
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: targetView,
            clearValue: { r: 0, g: 0, b: 0, a: 0 },
            loadOp: 'clear',
            storeOp: 'store',
          },
        ],
      });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, this.bindGroup);
      pass.draw(6);
      pass.end();
      this.device.queue.submit([encoder.finish()]);

      return this.canvas;
    } catch {
      this.failed = true;
      return null;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.initialized = false;
    try {
      this.sourceTexture?.destroy?.();
      this.uniformBuffer?.destroy?.();
      this.device?.destroy?.();
    } catch {
      // Ignore cleanup errors
    }
    this.sourceTexture = null;
    this.sourceTextureSize = null;
    this.uniformBuffer = null;
    this.bindGroup = null;
    this.pipeline = null;
    this.sampler = null;
    this.context = null;
    this.device = null;
    this.canvas = null;
    this.stagingCanvas = null;
  }
}

