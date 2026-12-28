// Thin WebGL2 helpers: programs with auto-discovered uniforms, (multi-attachment) render targets,
// a no-attribute fullscreen triangle, and asynchronous pixel readback (PBO + fence).

export const VERTEX_FULLSCREEN = `#version 300 es
out vec2 vUv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export interface Program {
  program: WebGLProgram;
  name: string;
  uniforms: Map<string, WebGLUniformLocation>;
  ready: boolean;
}

export interface TexFormat {
  internal: number;
  format: number;
  type: number;
}

export interface RenderTarget {
  textures: WebGLTexture[];
  fbo: WebGLFramebuffer;
  width: number;
  height: number;
}

export interface DoubleTarget {
  read: RenderTarget;
  write: RenderTarget;
  swap(): void;
}

export class GL {
  readonly gl: WebGL2RenderingContext;
  readonly parallelCompile: KHR_parallel_shader_compile | null;
  readonly formats: { rgba16: TexFormat; rg16: TexFormat; r16: TexFormat; rgba32: TexFormat };
  private current: Program | null = null;
  private readonly vao: WebGLVertexArrayObject;
  private readonly programs: Program[] = [];

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance",
      desynchronized: false,
    }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error("WebGL2 unavailable");
    const floatOk = gl.getExtension("EXT_color_buffer_float") || gl.getExtension("EXT_color_buffer_half_float");
    if (!floatOk) throw new Error("Float render targets unavailable");
    gl.getExtension("OES_texture_float_linear");
    this.gl = gl;
    this.parallelCompile = gl.getExtension("KHR_parallel_shader_compile");
    this.formats = {
      rgba16: { internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT },
      rg16: { internal: gl.RG16F, format: gl.RG, type: gl.HALF_FLOAT },
      r16: { internal: gl.R16F, format: gl.RED, type: gl.HALF_FLOAT },
      rgba32: { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT },
    };
    this.vao = gl.createVertexArray()!;
    gl.bindVertexArray(this.vao);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
  }

  /** Compile and link without blocking: pair with whenProgramsReady(). */
  createProgram(name: string, fragment: string): Program {
    const gl = this.gl;
    const vs = this.compile(gl.VERTEX_SHADER, VERTEX_FULLSCREEN, name);
    const fs = this.compile(gl.FRAGMENT_SHADER, fragment, name);
    const program = gl.createProgram()!;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    const p: Program = { program, name, uniforms: new Map(), ready: false };
    this.programs.push(p);
    return p;
  }

  /** Resolves when every program has linked (KHR_parallel_shader_compile keeps the main thread free). */
  async whenProgramsReady(): Promise<void> {
    const gl = this.gl;
    const ext = this.parallelCompile;
    const pending = new Set(this.programs.filter((p) => !p.ready));
    while (pending.size > 0) {
      for (const p of pending) {
        if (ext && !gl.getProgramParameter(p.program, ext.COMPLETION_STATUS_KHR)) continue;
        if (!gl.getProgramParameter(p.program, gl.LINK_STATUS)) {
          throw new Error(`Program ${p.name} failed to link: ${gl.getProgramInfoLog(p.program)}`);
        }
        const count = gl.getProgramParameter(p.program, gl.ACTIVE_UNIFORMS) as number;
        for (let i = 0; i < count; i++) {
          const info = gl.getActiveUniform(p.program, i)!;
          const name = info.name.replace(/\[0\]$/, "");
          const loc = gl.getUniformLocation(p.program, info.name);
          if (loc) p.uniforms.set(name, loc);
        }
        p.ready = true;
        pending.delete(p);
      }
      if (pending.size > 0) await new Promise((r) => setTimeout(r, 8));
    }
  }

  private compile(type: number, source: string, name: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!this.parallelCompile && !gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(`Shader ${name} compile error: ${gl.getShaderInfoLog(shader)}`);
    }
    return shader;
  }

  use(p: Program): void {
    if (this.current !== p) {
      this.gl.useProgram(p.program);
      this.current = p;
    }
  }

  u1f(p: Program, name: string, v: number): void {
    const l = p.uniforms.get(name);
    if (l) this.gl.uniform1f(l, v);
  }
  u1i(p: Program, name: string, v: number): void {
    const l = p.uniforms.get(name);
    if (l) this.gl.uniform1i(l, v);
  }
  u2f(p: Program, name: string, x: number, y: number): void {
    const l = p.uniforms.get(name);
    if (l) this.gl.uniform2f(l, x, y);
  }
  u4f(p: Program, name: string, x: number, y: number, z: number, w: number): void {
    const l = p.uniforms.get(name);
    if (l) this.gl.uniform4f(l, x, y, z, w);
  }
  u1fv(p: Program, name: string, v: Float32Array): void {
    const l = p.uniforms.get(name);
    if (l) this.gl.uniform1fv(l, v);
  }
  u2fv(p: Program, name: string, v: Float32Array): void {
    const l = p.uniforms.get(name);
    if (l) this.gl.uniform2fv(l, v);
  }
  u3fv(p: Program, name: string, v: Float32Array): void {
    const l = p.uniforms.get(name);
    if (l) this.gl.uniform3fv(l, v);
  }
  u4fv(p: Program, name: string, v: Float32Array): void {
    const l = p.uniforms.get(name);
    if (l) this.gl.uniform4fv(l, v);
  }

  bindTexture(unit: number, tex: WebGLTexture): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(this.gl.TEXTURE_2D, tex);
  }

  /** Samplers: pass textures in unit order; uniform names are bound to units once. */
  sampler(p: Program, name: string, unit: number, tex: WebGLTexture): void {
    this.u1i(p, name, unit);
    this.bindTexture(unit, tex);
  }

  createTexture(w: number, h: number, fmt: TexFormat, filter: number, wrap: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texImage2D(gl.TEXTURE_2D, 0, fmt.internal, w, h, 0, fmt.format, fmt.type, null);
    return tex;
  }

  createTarget(w: number, h: number, fmt: TexFormat, attachments = 1, linear = true, repeat = true): RenderTarget {
    const gl = this.gl;
    const filter = linear ? gl.LINEAR : gl.NEAREST;
    const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    const fbo = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    const textures: WebGLTexture[] = [];
    const bufs: number[] = [];
    for (let i = 0; i < attachments; i++) {
      const tex = this.createTexture(w, h, fmt, filter, wrap);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, tex, 0);
      textures.push(tex);
      bufs.push(gl.COLOR_ATTACHMENT0 + i);
    }
    gl.drawBuffers(bufs);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`Framebuffer incomplete: 0x${status.toString(16)}`);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { textures, fbo, width: w, height: h };
  }

  createDouble(w: number, h: number, fmt: TexFormat, attachments = 1, linear = true, repeat = true): DoubleTarget {
    const d: DoubleTarget = {
      read: this.createTarget(w, h, fmt, attachments, linear, repeat),
      write: this.createTarget(w, h, fmt, attachments, linear, repeat),
      swap() {
        const t = d.read;
        d.read = d.write;
        d.write = t;
      },
    };
    return d;
  }

  deleteTarget(t: RenderTarget): void {
    for (const tex of t.textures) this.gl.deleteTexture(tex);
    this.gl.deleteFramebuffer(t.fbo);
  }

  deleteDouble(d: DoubleTarget): void {
    this.deleteTarget(d.read);
    this.deleteTarget(d.write);
  }

  /** Draw the fullscreen triangle into a target (null = canvas). */
  draw(target: RenderTarget | null, width?: number, height?: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, target ? target.width : width!, target ? target.height : height!);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

/** Non-blocking readback of a small RGBA32F target: request() -> (later frames) poll(). */
export class AsyncReader {
  private readonly buffer: WebGLBuffer;
  private sync: WebGLSync | null = null;
  readonly data: Float32Array;
  /** Frames between request and delivery (diagnostics for the 1-2 frame tolerance). */
  latencyFrames = 0;

  constructor(
    private readonly glu: GL,
    private readonly target: RenderTarget,
  ) {
    const gl = glu.gl;
    this.data = new Float32Array(target.width * target.height * 4);
    this.buffer = gl.createBuffer()!;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, this.data.byteLength, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
  }

  get busy(): boolean {
    return this.sync !== null;
  }

  request(): void {
    if (this.sync) return;
    const gl = this.glu.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target.fbo);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.readBuffer(gl.COLOR_ATTACHMENT0);
    gl.readPixels(0, 0, this.target.width, this.target.height, gl.RGBA, gl.FLOAT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    this.latencyFrames = 0;
  }

  /** Returns true when fresh data landed in `data`. */
  poll(): boolean {
    if (!this.sync) return false;
    const gl = this.glu.gl;
    this.latencyFrames++;
    const status = gl.clientWaitSync(this.sync, 0, 0);
    if (status === gl.TIMEOUT_EXPIRED || status === gl.WAIT_FAILED) return false;
    gl.deleteSync(this.sync);
    this.sync = null;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.buffer);
    gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, this.data);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    return true;
  }
}

/** GPU frame timing through EXT_disjoint_timer_query_webgl2 (null when unsupported). */
export class GpuTimer {
  private readonly ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null;
  private readonly pool: WebGLQuery[] = [];
  private inFlight: WebGLQuery[] = [];
  private active: WebGLQuery | null = null;
  /** Latest completed GPU time in ms. */
  lastMs = 0;

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2") as GpuTimer["ext"];
  }

  get supported(): boolean {
    return this.ext !== null;
  }

  begin(): void {
    if (!this.ext || this.active) return;
    const q = this.pool.pop() ?? this.gl.createQuery()!;
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.active = q;
  }

  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.inFlight.push(this.active);
    this.active = null;
    this.collect();
  }

  private collect(): void {
    const gl = this.gl;
    const disjoint = gl.getParameter(this.ext!.GPU_DISJOINT_EXT);
    const keep: WebGLQuery[] = [];
    for (const q of this.inFlight) {
      if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
        if (!disjoint) this.lastMs = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6;
        this.pool.push(q);
      } else keep.push(q);
    }
    this.inFlight = keep;
  }
}
