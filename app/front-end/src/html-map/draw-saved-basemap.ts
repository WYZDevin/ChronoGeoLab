import type { Viewport } from '@deck.gl/core';

// The saved image is a photograph of the ground plane. A tilted view needs the
// same projective transform as its CSS preview, including perspective division.
const vertex = `#version 300 es
uniform mat4 imageToClip;
out vec2 uv;
void main() {
  uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  gl_Position = imageToClip * vec4(uv, 0.0, 1.0);
}`;
const fragment = `#version 300 es
precision highp float;
uniform sampler2D basemap;
in vec2 uv;
out vec4 color;
void main() {
  color = texture(basemap, uv);
}`;

export function drawSavedBasemap(ctx: CanvasRenderingContext2D, image: HTMLImageElement,
  savedWidth: number, savedHeight: number, viewport: Viewport, transform: DOMMatrix) {
  const canvas = document.createElement('canvas');
  canvas.width = ctx.canvas.width;
  canvas.height = ctx.canvas.height;
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false });
  if (!gl) throw new Error('The browser could not draw the saved basemap. Try the smaller image size.');
  const program = gl.createProgram()!;
  const texture = gl.createTexture();
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Could not prepare the saved basemap for export.');
    gl.useProgram(program);
    const imageToClip = new DOMMatrix().translate(-1, 1).scale(2 / viewport.width, -2 / viewport.height)
      .multiply(transform).scale(savedWidth, savedHeight);
    gl.uniformMatrix4fv(gl.getUniformLocation(program, 'imageToClip'), false, imageToClip.toFloat32Array());
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    if (gl.getError() !== gl.NO_ERROR || gl.drawingBufferWidth !== canvas.width || gl.drawingBufferHeight !== canvas.height) {
      throw new Error('Could not render the saved basemap at this resolution. Try the smaller image size.');
    }
    ctx.drawImage(canvas, 0, 0);
  } finally {
    gl.deleteTexture(texture);
    gl.deleteProgram(program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.width = canvas.height = 0;
  }
}
