// The graphics card, as the sky's painter needs it: pictures kept on it, and
// passes of a shader that paint one from others.  WebGL's state (what is
// bound where, which unit a texture is on) stays in here.

/** Pixels kept on the card, or the canvas itself; they keep the size they were last given. */
export interface Picture {
  readonly texture: WebGLTexture | null;
  /** Null for the canvas, and for a picture nothing paints on. */
  readonly frame: WebGLFramebuffer | null;
  w: number;
  h: number;
}

/** A shader's program; `settled`: whether its state can be read without waiting for the driver. */
export interface Program {
  readonly program: WebGLProgram;
  readonly settled: () => boolean;
}

export interface Pass {
  readonly on: Picture;
  readonly by: Program;
  /** The pictures it reads, by their names in the shader. */
  readonly reads?: { readonly [uniform: string]: Picture };
  /** The numbers it reads, one or two to a name. */
  readonly values?: { readonly [uniform: string]: number | readonly [number, number] };
  /** The only pixels it may touch, counted from the bottom left; all of them when left out. */
  readonly within?: readonly [x: number, y: number, w: number, h: number];
  /** Laid over what is there by its own see-through parts, in place of replacing it. */
  readonly over?: boolean;
}

/** The names a context gives its renderer, the driver's own among them. */
export const rendererOf = (g: WebGLRenderingContext): string => {
  const own = g.getExtension("WEBGL_debug_renderer_info");
  return [own && g.getParameter(own.UNMASKED_RENDERER_WEBGL), g.getParameter(g.RENDERER)]
    .filter(Boolean)
    .join(" ");
};

const CORNER = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";

export const makeCard = (g: WebGLRenderingContext) => {
  const parallel = g.getExtension("KHR_parallel_shader_compile");
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 2, g.FLOAT, false, 0, 0);

  const bind = (unit: number, p: Picture) => {
    g.activeTexture(g.TEXTURE0 + unit);
    g.bindTexture(g.TEXTURE_2D, p.texture);
  };
  const texture = (wrap: number): WebGLTexture | null => {
    const made = g.createTexture();
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, made);
    for (const n of [g.TEXTURE_MIN_FILTER, g.TEXTURE_MAG_FILTER])
      g.texParameteri(g.TEXTURE_2D, n, g.LINEAR);
    for (const n of [g.TEXTURE_WRAP_S, g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D, n, wrap);
    return made;
  };
  const places = new Map<Program, Map<string, WebGLUniformLocation | null>>();
  const place = (by: Program, name: string) => {
    const known = places.get(by) ?? new Map<string, WebGLUniformLocation | null>();
    places.set(by, known);
    if (!known.has(name)) known.set(name, g.getUniformLocation(by.program, name));
    return known.get(name) ?? null;
  };

  return {
    /**
     * Starts compiling a fragment shader; undefined where the context is
     * lost.  No status is read here: one read waits for the driver, which
     * froze the window for seconds where a compile wasn't cached.
     */
    program: (fragment: string): Program | undefined => {
      const program = g.createProgram();
      const parts = [
        [g.VERTEX_SHADER, CORNER],
        [g.FRAGMENT_SHADER, fragment],
      ] as const;
      for (const [type, source] of parts) {
        const part = g.createShader(type);
        if (part === null || program === null) return undefined;
        g.shaderSource(part, source);
        g.compileShader(part);
        g.attachShader(program, part);
      }
      if (program === null) return undefined;
      g.bindAttribLocation(program, 0, "p");
      g.linkProgram(program);
      return {
        program,
        // Always, where the driver can't say.
        settled: () =>
          parallel === null ||
          g.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR) === true,
      };
    },

    /** What the driver said against a settled program; undefined where it took it. */
    refused: ({ program }: Program): string | undefined => {
      if (g.getProgramParameter(program, g.LINK_STATUS)) return undefined;
      const said = [
        g.getProgramInfoLog(program),
        ...(g.getAttachedShaders(program) ?? []).map((s) => g.getShaderInfoLog(s)),
      ];
      return said.filter(Boolean).join(" ") || "refused";
    },

    /** A picture to paint on, with no size yet. */
    picture: (): Picture => ({
      texture: texture(g.CLAMP_TO_EDGE),
      frame: g.createFramebuffer(),
      w: 0,
      h: 0,
    }),

    /** A square of greys, `side` to a side and repeating, to read from only. */
    greys: (side: number, greys: Uint8Array): Picture => {
      const made = texture(g.REPEAT);
      g.texImage2D(
        g.TEXTURE_2D,
        0,
        g.LUMINANCE,
        side,
        side,
        0,
        g.LUMINANCE,
        g.UNSIGNED_BYTE,
        greys,
      );
      return { texture: made, frame: null, w: side, h: side };
    },

    /** Gives a picture its size, which empties it where that is a new one. */
    size: (p: Picture, w: number, h: number) => {
      if (p.w === w && p.h === h) return;
      bind(0, p);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, w, h, 0, g.RGBA, g.UNSIGNED_BYTE, null);
      g.bindFramebuffer(g.FRAMEBUFFER, p.frame);
      g.framebufferTexture2D(g.FRAMEBUFFER, g.COLOR_ATTACHMENT0, g.TEXTURE_2D, p.texture, 0);
      [p.w, p.h] = [w, h];
    },

    drop: (p: Picture) => {
      g.deleteFramebuffer(p.frame);
      g.deleteTexture(p.texture);
    },

    /** Runs a shader over a picture; it also reads the picture's size, as `uRes`. */
    paint: ({ on, by, reads = {}, values = {}, within, over = false }: Pass) => {
      g.useProgram(by.program);
      for (const [unit, [name, p]] of Object.entries(reads).entries()) {
        bind(unit, p);
        g.uniform1i(place(by, name), unit);
      }
      g.uniform2f(place(by, "uRes"), on.w, on.h);
      for (const [name, v] of Object.entries(values))
        if (typeof v === "number") g.uniform1f(place(by, name), v);
        else g.uniform2f(place(by, name), v[0], v[1]);
      g.bindFramebuffer(g.FRAMEBUFFER, on.frame);
      g.viewport(0, 0, on.w, on.h);
      if (within !== undefined) {
        g.enable(g.SCISSOR_TEST);
        g.scissor(...within);
      }
      if (over) {
        g.enable(g.BLEND);
        g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
      }
      g.drawArrays(g.TRIANGLES, 0, 3);
      g.disable(g.SCISSOR_TEST);
      g.disable(g.BLEND);
    },

    /** Waits until everything painted so far is done, by reading a pixel of `p` back. */
    finish: (p: Picture) => {
      g.bindFramebuffer(g.FRAMEBUFFER, p.frame);
      g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4));
    },
  };
};
export type Card = ReturnType<typeof makeCard>;
