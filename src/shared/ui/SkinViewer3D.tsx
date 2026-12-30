import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { SkinVariant } from "@/shared/types";
import { advanceSkinMotion, type SkinViewerPose } from "./skinMotion";

export type { SkinViewerPose } from "./skinMotion";

export interface SkinViewerCamera {
  zoomBy: (factor: number) => void;
  reset: () => void;
}

interface SkinViewer3DProps {
  skinSource: string | null | undefined;
  capeSource?: string | null;
  variant: SkinVariant;
  pose: SkinViewerPose;
  showOuterLayer: boolean;
  ref?: Ref<SkinViewerCamera>;
  label: string;
  controlsHint: string;
  className?: string;
}

const DEFAULT_YAW = -0.42;
const DEFAULT_PITCH = 0.14;

interface CameraDrag {
  pointerId: number;
  mode: "orbit" | "pan";
  x: number;
  y: number;
}

// ---------------------------------------------------------------------------
// Minimal 4x4 Column-Major Matrix Math
// ---------------------------------------------------------------------------

type Mat4 = Float32Array;

function mat4Identity(): Mat4 {
  const m = new Float32Array(16);
  m[0] = 1;
  m[5] = 1;
  m[10] = 1;
  m[15] = 1;
  return m;
}

function mat4Multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
  return out;
}

function mat4Perspective(fovRad: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  const out = new Float32Array(16);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
  return out;
}

function mat4Translate(x: number, y: number, z: number): Mat4 {
  const m = mat4Identity();
  m[12] = x;
  m[13] = y;
  m[14] = z;
  return m;
}

function mat4RotateX(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = mat4Identity();
  m[5] = c;
  m[6] = s;
  m[9] = -s;
  m[10] = c;
  return m;
}

function mat4RotateY(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = mat4Identity();
  m[0] = c;
  m[2] = -s;
  m[8] = s;
  m[10] = c;
  return m;
}

function mat4RotateZ(rad: number): Mat4 {
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const m = mat4Identity();
  m[0] = c;
  m[1] = s;
  m[4] = -s;
  m[5] = c;
  return m;
}

// ---------------------------------------------------------------------------
// Minecraft Box Geometry Builder with Exact Mojang UV Mapping
// ---------------------------------------------------------------------------

interface BoxSpec {
  // Position relative to part pivot (center of box)
  cx: number;
  cy: number;
  cz: number;
  // Pixel dimensions (for UV unwrap)
  w: number;
  h: number;
  d: number;
  // UV top-left origin in texture pixels
  u: number;
  v: number;
  texW: number;
  texH: number;
  inflate?: number;
  mirrorX?: boolean;
  isCape?: boolean;
}

interface MeshBuffers {
  pos: WebGLBuffer;
  uv: WebGLBuffer;
  norm: WebGLBuffer;
  count: number;
}

function pushQuad(
  positions: number[],
  uvs: number[],
  normals: number[],
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  u0: number,
  v0: number,
  u1: number,
  v1: number,
  n: [number, number, number]
) {
  // Two triangles: (p0, p1, p2) and (p0, p2, p3)
  // p0 = top-left, p1 = bottom-left, p2 = bottom-right, p3 = top-right
  positions.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
  uvs.push(u0, v0, u0, v1, u1, v1, u0, v0, u1, v1, u1, v0);
  for (let i = 0; i < 6; i++) {
    normals.push(n[0], n[1], n[2]);
  }
}

function buildMinecraftBox(spec: BoxSpec): {
  positions: Float32Array;
  uvs: Float32Array;
  normals: Float32Array;
} {
  const inf = spec.inflate ?? 0;
  const hx = spec.w / 2 + inf;
  const hy = spec.h / 2 + inf;
  const hz = spec.d / 2 + inf;

  const x0 = spec.cx - hx;
  const x1 = spec.cx + hx;
  const y0 = spec.cy - hy;
  const y1 = spec.cy + hy;
  const z0 = spec.cz - hz;
  const z1 = spec.cz + hz;

  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];

  const tw = spec.texW;
  const th = spec.texH;
  const { u, v, w, h, d } = spec;

  // Tiny inset to prevent sampling neighboring texels at grazing angles
  const eps = 0.002;
  const rect = (rx: number, ry: number, rw: number, rh: number, flipU = false) => {
    const ua = (rx + eps) / tw;
    const ub = (rx + rw - eps) / tw;
    const va = (ry + eps) / th;
    const vb = (ry + rh - eps) / th;
    return flipU ? ([ub, va, ua, vb] as const) : ([ua, va, ub, vb] as const);
  };

  if (spec.isCape) {
    // Cape texture (64x32): outer visible back faces -Z using rect (1, 1, 10, 16)
    const [bu0, bv0, bu1, bv1] = rect(1, 1, 10, 16);
    const [fu0, fv0, fu1, fv1] = rect(12, 1, 10, 16);
    const [tu0, tv0, tu1, tv1] = rect(1, 0, 10, 1);
    const [du0, dv0, du1, dv1] = rect(11, 0, 10, 1);
    const [ru0, rv0, ru1, rv1] = rect(0, 1, 1, 16);
    const [lu0, lv0, lu1, lv1] = rect(11, 1, 1, 16);

    // Back (-Z, outer decorated side of cape)
    pushQuad(positions, uvs, normals, [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], bu0, bv0, bu1, bv1, [0, 0, -1]);
    // Front (+Z, inner side facing player's back)
    pushQuad(positions, uvs, normals, [x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], fu0, fv0, fu1, fv1, [0, 0, 1]);
    // Top (+Y)
    pushQuad(positions, uvs, normals, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], tu0, tv0, tu1, tv1, [0, 1, 0]);
    // Bottom (-Y): Mojang flips V on bottom faces so v+d meets Front (+Z) and v meets Back (-Z)
    pushQuad(positions, uvs, normals, [x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], du0, dv1, du1, dv0, [0, -1, 0]);
    // Right (-X)
    pushQuad(positions, uvs, normals, [x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], ru0, rv0, ru1, rv1, [-1, 0, 0]);
    // Left (+X)
    pushQuad(positions, uvs, normals, [x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], lu0, lv0, lu1, lv1, [1, 0, 0]);
  } else {
    const m = Boolean(spec.mirrorX);

    const [fu0, fv0, fu1, fv1] = rect(u + d, v + d, w, h, m);
    const [bu0, bv0, bu1, bv1] = rect(u + d + w + d, v + d, w, h, m);
    const [tu0, tv0, tu1, tv1] = rect(u + d, v, w, d, m);
    const [du0, dv0, du1, dv1] = rect(u + d + w, v, w, d, m);

    // When mirroring (legacy 64x32 left arm/leg), swap left & right UV rects
    const [ru0, rv0, ru1, rv1] = m
      ? rect(u + d + w, v + d, d, h, true)
      : rect(u, v + d, d, h, false);
    const [lu0, lv0, lu1, lv1] = m
      ? rect(u, v + d, d, h, true)
      : rect(u + d + w, v + d, d, h, false);

    // Front (+Z)
    pushQuad(positions, uvs, normals, [x0, y1, z1], [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], fu0, fv0, fu1, fv1, [0, 0, 1]);
    // Back (-Z)
    pushQuad(positions, uvs, normals, [x1, y1, z0], [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], bu0, bv0, bu1, bv1, [0, 0, -1]);
    // Top (+Y)
    pushQuad(positions, uvs, normals, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], tu0, tv0, tu1, tv1, [0, 1, 0]);
    // Bottom (-Y): Mojang flips V on bottom faces so v+d meets Front (+Z) and v meets Back (-Z)
    pushQuad(positions, uvs, normals, [x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], du0, dv1, du1, dv0, [0, -1, 0]);
    // Character's Right (-X)
    pushQuad(positions, uvs, normals, [x0, y1, z0], [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], ru0, rv0, ru1, rv1, [-1, 0, 0]);
    // Character's Left (+X)
    pushQuad(positions, uvs, normals, [x1, y1, z1], [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], lu0, lv0, lu1, lv1, [1, 0, 0]);
  }

  return {
    positions: new Float32Array(positions),
    uvs: new Float32Array(uvs),
    normals: new Float32Array(normals),
  };
}

function createBuffers(gl: WebGLRenderingContext, spec: BoxSpec): MeshBuffers {
  const geom = buildMinecraftBox(spec);
  const pos = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, pos);
  gl.bufferData(gl.ARRAY_BUFFER, geom.positions, gl.STATIC_DRAW);

  const uv = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, uv);
  gl.bufferData(gl.ARRAY_BUFFER, geom.uvs, gl.STATIC_DRAW);

  const norm = gl.createBuffer()!;
  gl.bindBuffer(gl.ARRAY_BUFFER, norm);
  gl.bufferData(gl.ARRAY_BUFFER, geom.normals, gl.STATIC_DRAW);

  return { pos, uv, norm, count: geom.positions.length / 3 };
}

function deleteBuffers(gl: WebGLRenderingContext, b: MeshBuffers | null) {
  if (!b) return;
  gl.deleteBuffer(b.pos);
  gl.deleteBuffer(b.uv);
  gl.deleteBuffer(b.norm);
}

// ---------------------------------------------------------------------------
// Clean Procedural Default Minecraft Skin Fallback (64x64)
// ---------------------------------------------------------------------------

function createDefaultSkinCanvas(variant: SkinVariant): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, 64, 64);

  const fill = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  };

  const isSlim = variant === "slim";
  const skinBase = isSlim ? "#f2c5a2" : "#d8a57e";
  const skinShade = isSlim ? "#dfa882" : "#be8962";
  const hair = isSlim ? "#c56f34" : "#3a271c";
  const hairLight = isSlim ? "#d98445" : "#4a3326";
  const shirt = isSlim ? "#658f55" : "#2596a8";
  const shirtShade = isSlim ? "#527844" : "#1d7a89";
  const pants = isSlim ? "#4f4338" : "#3a4585";
  const pantsShade = isSlim ? "#3f352c" : "#2c356b";
  const shoe = "#4c4c4c";

  // Head base (all faces)
  fill(0, 0, 32, 16, skinBase);
  // Hair cap (top + back + sides + fringe)
  fill(8, 0, 8, 8, hair);
  fill(9, 1, 6, 5, hairLight);
  fill(24, 8, 8, 8, hair);
  fill(0, 8, 8, 4, hair);
  fill(16, 8, 8, 4, hair);
  fill(8, 8, 8, 2, hair);
  fill(8, 10, 1, 1, hair);
  fill(15, 10, 1, 1, hair);
  // Eyes
  fill(9, 11, 2, 1, "#ffffff");
  fill(10, 11, 1, 1, isSlim ? "#3d7a3c" : "#4453a8");
  fill(13, 11, 2, 1, "#ffffff");
  fill(13, 11, 1, 1, isSlim ? "#3d7a3c" : "#4453a8");
  // Nose & mouth
  fill(11, 12, 2, 1, skinShade);
  fill(10, 13, 4, 1, isSlim ? "#c78668" : "#6c4534");
  if (!isSlim) {
    fill(10, 14, 4, 1, "#533528");
  }

  // Torso (16, 16)
  fill(16, 16, 24, 16, shirt);
  fill(20, 20, 8, 1, shirtShade);
  fill(23, 21, 2, 2, skinBase); // collar
  fill(20, 30, 8, 2, shirtShade);

  // Arms: Right (40, 16) & Left (32, 48)
  const drawArm = (ox: number, oy: number) => {
    fill(ox, oy, 16, 16, skinBase);
    fill(ox, oy, 16, 8, shirt);
    fill(ox, oy + 7, 16, 1, shirtShade);
    fill(ox, oy + 14, 16, 2, skinShade);
  };
  drawArm(40, 16);
  drawArm(32, 48);

  // Legs: Right (0, 16) & Left (16, 48)
  const drawLeg = (ox: number, oy: number) => {
    fill(ox, oy, 16, 16, pants);
    fill(ox, oy + 4, 16, 1, pantsShade);
    fill(ox, oy + 13, 16, 3, shoe);
  };
  drawLeg(0, 16);
  drawLeg(16, 48);

  return canvas;
}

// ---------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------

const VERT_SRC = `
attribute vec3 aPos;
attribute vec2 aUv;
attribute vec3 aNorm;

uniform mat4 uMvp;
uniform mat4 uModel;

varying vec2 vUv;
varying vec3 vNormal;

void main() {
  vUv = aUv;
  vNormal = normalize((uModel * vec4(aNorm, 0.0)).xyz);
  gl_Position = uMvp * vec4(aPos, 1.0);
}
`;

const FRAG_SRC = `
precision mediump float;

uniform sampler2D uTex;
uniform float uAlphaCutoff;

varying vec2 vUv;
varying vec3 vNormal;

void main() {
  vec4 tex = texture2D(uTex, vUv);
  if (tex.a < uAlphaCutoff) discard;

  // Soft studio key + rim lighting preserving true skin colors
  vec3 keyDir = normalize(vec3(0.45, 0.72, 0.85));
  vec3 fillDir = normalize(vec3(-0.6, 0.25, 0.45));
  float key = max(dot(vNormal, keyDir), 0.0);
  float fill = max(dot(vNormal, fillDir), 0.0);
  float shade = 0.68 + key * 0.28 + fill * 0.10;
  gl_FragColor = vec4(tex.rgb * min(shade, 1.04), tex.a);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type)!;
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  return shader;
}

function createProgram(gl: WebGLRenderingContext): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  const prog = gl.createProgram()!;
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  return prog;
}

interface RigMeshes {
  head: MeshBuffers;
  hat: MeshBuffers;
  body: MeshBuffers;
  jacket: MeshBuffers | null;
  rightArm: MeshBuffers;
  rightSleeve: MeshBuffers | null;
  leftArm: MeshBuffers;
  leftSleeve: MeshBuffers | null;
  rightLeg: MeshBuffers;
  rightPants: MeshBuffers | null;
  leftLeg: MeshBuffers;
  leftPants: MeshBuffers | null;
  cape: MeshBuffers;
}

function buildRig(gl: WebGLRenderingContext, variant: SkinVariant, isLegacy: boolean): RigMeshes {
  const texW = 64;
  const texH = isLegacy ? 32 : 64;
  const armW = variant === "slim" ? 3 : 4;

  return {
    head: createBuffers(gl, { cx: 0, cy: 4, cz: 0, w: 8, h: 8, d: 8, u: 0, v: 0, texW, texH }),
    hat: createBuffers(gl, { cx: 0, cy: 4, cz: 0, w: 8, h: 8, d: 8, u: 32, v: 0, texW, texH, inflate: 0.5 }),
    body: createBuffers(gl, { cx: 0, cy: 0, cz: 0, w: 8, h: 12, d: 4, u: 16, v: 16, texW, texH }),
    jacket: isLegacy
      ? null
      : createBuffers(gl, { cx: 0, cy: 0, cz: 0, w: 8, h: 12, d: 4, u: 16, v: 32, texW, texH, inflate: 0.28 }),
    rightArm: createBuffers(gl, { cx: 0, cy: -4, cz: 0, w: armW, h: 12, d: 4, u: 40, v: 16, texW, texH }),
    rightSleeve: isLegacy
      ? null
      : createBuffers(gl, { cx: 0, cy: -4, cz: 0, w: armW, h: 12, d: 4, u: 40, v: 32, texW, texH, inflate: 0.28 }),
    leftArm: createBuffers(gl, {
      cx: 0,
      cy: -4,
      cz: 0,
      w: armW,
      h: 12,
      d: 4,
      u: isLegacy ? 40 : 32,
      v: isLegacy ? 16 : 48,
      texW,
      texH,
      mirrorX: isLegacy,
    }),
    leftSleeve: isLegacy
      ? null
      : createBuffers(gl, { cx: 0, cy: -4, cz: 0, w: armW, h: 12, d: 4, u: 48, v: 48, texW, texH, inflate: 0.28 }),
    rightLeg: createBuffers(gl, { cx: 0, cy: -6, cz: 0, w: 4, h: 12, d: 4, u: 0, v: 16, texW, texH }),
    rightPants: isLegacy
      ? null
      : createBuffers(gl, { cx: 0, cy: -6, cz: 0, w: 4, h: 12, d: 4, u: 0, v: 32, texW, texH, inflate: 0.28 }),
    leftLeg: createBuffers(gl, {
      cx: 0,
      cy: -6,
      cz: 0,
      w: 4,
      h: 12,
      d: 4,
      u: isLegacy ? 0 : 16,
      v: isLegacy ? 16 : 48,
      texW,
      texH,
      mirrorX: isLegacy,
    }),
    leftPants: isLegacy
      ? null
      : createBuffers(gl, { cx: 0, cy: -6, cz: 0, w: 4, h: 12, d: 4, u: 0, v: 48, texW, texH, inflate: 0.28 }),
    cape: createBuffers(gl, {
      cx: 0,
      cy: -8,
      cz: -0.5,
      w: 10,
      h: 16,
      d: 1,
      u: 0,
      v: 0,
      texW: 64,
      texH: 32,
      isCape: true,
    }),
  };
}

function disposeRig(gl: WebGLRenderingContext, rig: RigMeshes | null) {
  if (!rig) return;
  deleteBuffers(gl, rig.head);
  deleteBuffers(gl, rig.hat);
  deleteBuffers(gl, rig.body);
  deleteBuffers(gl, rig.jacket);
  deleteBuffers(gl, rig.rightArm);
  deleteBuffers(gl, rig.rightSleeve);
  deleteBuffers(gl, rig.leftArm);
  deleteBuffers(gl, rig.leftSleeve);
  deleteBuffers(gl, rig.rightLeg);
  deleteBuffers(gl, rig.rightPants);
  deleteBuffers(gl, rig.leftLeg);
  deleteBuffers(gl, rig.leftPants);
  deleteBuffers(gl, rig.cape);
}

function uploadTexture(
  gl: WebGLRenderingContext,
  target: WebGLTexture,
  source: HTMLImageElement | HTMLCanvasElement
) {
  gl.bindTexture(gl.TEXTURE_2D, target);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
}

export function SkinViewer3D({
  skinSource,
  capeSource,
  variant,
  pose,
  showOuterLayer,
  ref,
  label,
  controlsHint,
  className = "",
}: SkinViewer3DProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(false);
  const dragRef = useRef<CameraDrag | null>(null);

  // Reactive refs so WebGL render loop never has to tear down on prop toggles
  const stateRef = useRef({
    variant,
    pose,
    showOuterLayer,
    isLegacy: false,
    hasCape: false,
    walkWeight: 0,
    elapsed: 0,
    yaw: DEFAULT_YAW,
    pitch: DEFAULT_PITCH,
    targetYaw: DEFAULT_YAW,
    targetPitch: DEFAULT_PITCH,
    zoom: 1,
    targetZoom: 1,
    panX: 0,
    panY: 0,
    targetPanX: 0,
    targetPanY: 0,
  });

  stateRef.current.variant = variant;
  stateRef.current.pose = pose;
  stateRef.current.showOuterLayer = showOuterLayer;

  const glCtxRef = useRef<{
    gl: WebGLRenderingContext;
    skinTex: WebGLTexture;
    capeTex: WebGLTexture;
    rig: RigMeshes;
    rigVariant: SkinVariant;
    rigLegacy: boolean;
    hasSkin: boolean;
  } | null>(null);

  const camera = useRef<SkinViewerCamera>({
    zoomBy(factor) {
      const state = stateRef.current;
      state.targetZoom = Math.max(0.8, Math.min(1.6, state.targetZoom * factor));
    },
    reset() {
      const state = stateRef.current;
      const yawOffset = state.yaw - DEFAULT_YAW;
      state.yaw = DEFAULT_YAW + Math.atan2(Math.sin(yawOffset), Math.cos(yawOffset));
      state.targetYaw = DEFAULT_YAW;
      state.targetPitch = DEFAULT_PITCH;
      state.targetZoom = 1;
      state.targetPanX = 0;
      state.targetPanY = 0;
    },
  }).current;
  useImperativeHandle(ref, () => camera, [camera]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16
        : event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? canvas.clientHeight : 1;
      camera.zoomBy(Math.exp(-event.deltaY * unit * 0.0014));
    };
    canvas.addEventListener("wheel", handleWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", handleWheel);
  }, [camera]);

  // Initialize WebGL context & animation loop once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext("webgl", {
      alpha: true,
      antialias: true,
      premultipliedAlpha: true,
    });
    if (!gl) return;

    const prog = createProgram(gl);
    gl.useProgram(prog);

    const aPos = gl.getAttribLocation(prog, "aPos");
    const aUv = gl.getAttribLocation(prog, "aUv");
    const aNorm = gl.getAttribLocation(prog, "aNorm");
    const uMvp = gl.getUniformLocation(prog, "uMvp");
    const uModel = gl.getUniformLocation(prog, "uModel");
    const uTex = gl.getUniformLocation(prog, "uTex");
    const uAlphaCutoff = gl.getUniformLocation(prog, "uAlphaCutoff");

    const skinTex = gl.createTexture()!;
    const capeTex = gl.createTexture()!;

    const rig = buildRig(gl, stateRef.current.variant, false);
    glCtxRef.current = {
      gl,
      skinTex,
      capeTex,
      rig,
      rigVariant: stateRef.current.variant,
      rigLegacy: false,
      hasSkin: false,
    };

    const drawMesh = (
      mesh: MeshBuffers | null,
      modelMat: Mat4,
      vpMat: Mat4,
      tex: WebGLTexture,
      alphaCutoff: number,
      doubleSided: boolean
    ) => {
      if (!mesh) return;
      if (doubleSided) {
        gl.disable(gl.CULL_FACE);
      } else {
        gl.enable(gl.CULL_FACE);
        gl.cullFace(gl.BACK);
      }

      const mvp = mat4Multiply(vpMat, modelMat);
      gl.uniformMatrix4fv(uMvp, false, mvp);
      gl.uniformMatrix4fv(uModel, false, modelMat);
      gl.uniform1f(uAlphaCutoff, alphaCutoff);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(uTex, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.pos);
      gl.enableVertexAttribArray(aPos);
      gl.vertexAttribPointer(aPos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uv);
      gl.enableVertexAttribArray(aUv);
      gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.norm);
      gl.enableVertexAttribArray(aNorm);
      gl.vertexAttribPointer(aNorm, 3, gl.FLOAT, false, 0, 0);

      gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
    };

    let raf = 0;
    let lastFrame = performance.now();
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    const render = (now: number) => {
      raf = requestAnimationFrame(render);
      const ctx = glCtxRef.current;
      const dt = (now - lastFrame) / 1000;
      lastFrame = now;
      if (!ctx?.hasSkin || document.hidden) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      const st = stateRef.current;

      // Rebuild rig only when Classic/Slim or legacy 64x32 status changes
      if (ctx.rigVariant !== st.variant || ctx.rigLegacy !== st.isLegacy) {
        disposeRig(gl, ctx.rig);
        ctx.rig = buildRig(gl, st.variant, st.isLegacy);
        ctx.rigVariant = st.variant;
        ctx.rigLegacy = st.isLegacy;
      }

      const reduced = reducedMotion.matches;
      advanceSkinMotion(st, dt, dragRef.current !== null, reduced);
      const t = reduced && st.pose !== "walk" ? 0 : st.elapsed;

      gl.viewport(0, 0, width, height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

      const aspect = width / height;
      const proj = mat4Perspective((34 * Math.PI) / 180, aspect, 1, 200);
      // Shift the projection center by a fraction of the canvas, at any zoom.
      proj[8] = -2 * st.panX;
      proj[9] = 2 * st.panY;
      // Keep balanced vertical & horizontal breathing room across viewport aspect ratios
      const baseDistance = Math.max(70, 52 / Math.max(aspect, 0.35));
      const view = mat4Multiply(
        mat4Translate(0, -0.15, -baseDistance / st.zoom),
        mat4Multiply(mat4RotateX(st.pitch), mat4RotateY(st.yaw))
      );
      const vp = mat4Multiply(proj, view);

      // Center character vertically around y = 0 (character feet at -16.1, head top at +15.9..+16.4)
      const root = mat4Translate(0, -16.1, 0);

      // Pose animations
      const walk = st.walkWeight;
      const walkSwing = Math.sin(t * 4.2) * 0.62 * walk;
      const idleBreath = Math.sin(t * 2.1) * 0.04;
      const headYaw = Math.sin(t * 1.1) * 0.07 * (1 - walk) + Math.sin(t * 2.1) * 0.08 * walk;
      const headPitch = Math.sin(t * 1.7) * 0.03 * (1 - walk) + 0.03 * walk;
      const armOffsetX = st.variant === "slim" ? 5.5 : 6;

      // Head (neck pivot at y = 24)
      const headModel = mat4Multiply(
        root,
        mat4Multiply(
          mat4Translate(0, 24, 0),
          mat4Multiply(mat4RotateY(headYaw), mat4RotateX(headPitch))
        )
      );

      // Body (center at y = 18)
      const bodyModel = mat4Multiply(root, mat4Translate(0, 18, 0));

      // Right arm (shoulder pivot at -armOffsetX, 22, 0)
      const rightArmModel = mat4Multiply(
        root,
        mat4Multiply(
          mat4Translate(-armOffsetX, 22, 0),
          mat4Multiply(
            mat4RotateZ(-0.045 - idleBreath * 0.5),
            mat4RotateX(-walkSwing + idleBreath)
          )
        )
      );

      // Left arm (shoulder pivot at +armOffsetX, 22, 0)
      const leftArmModel = mat4Multiply(
        root,
        mat4Multiply(
          mat4Translate(armOffsetX, 22, 0),
          mat4Multiply(
            mat4RotateZ(0.045 + idleBreath * 0.5),
            mat4RotateX(walkSwing - idleBreath)
          )
        )
      );

      // Right leg (hip pivot at -2, 12, 0)
      const rightLegModel = mat4Multiply(
        root,
        mat4Multiply(mat4Translate(-2, 12, 0), mat4RotateX(walkSwing * 0.85))
      );

      // Left leg (hip pivot at +2, 12, 0)
      const leftLegModel = mat4Multiply(
        root,
        mat4Multiply(mat4Translate(2, 12, 0), mat4RotateX(-walkSwing * 0.85))
      );

      // Pass 1: Opaque base layer (back-face culled)
      drawMesh(ctx.rig.head, headModel, vp, ctx.skinTex, 0.05, false);
      drawMesh(ctx.rig.body, bodyModel, vp, ctx.skinTex, 0.05, false);
      drawMesh(ctx.rig.rightArm, rightArmModel, vp, ctx.skinTex, 0.05, false);
      drawMesh(ctx.rig.leftArm, leftArmModel, vp, ctx.skinTex, 0.05, false);
      drawMesh(ctx.rig.rightLeg, rightLegModel, vp, ctx.skinTex, 0.05, false);
      drawMesh(ctx.rig.leftLeg, leftLegModel, vp, ctx.skinTex, 0.05, false);

      // Optional Cape (positive X rotation tilts bottom of cape backward away from legs)
      if (st.hasCape) {
        const capeSway = (0.12 + Math.sin(t * 1.8) * 0.03) * (1 - walk)
          + (0.34 + Math.sin(t * 4.2) * 0.08) * walk;
        const capeModel = mat4Multiply(
          root,
          mat4Multiply(mat4Translate(0, 23.6, -2.2), mat4RotateX(capeSway))
        );
        drawMesh(ctx.rig.cape, capeModel, vp, ctx.capeTex, 0.5, false);
      }

      // Pass 2: Outer overlay layer (hat, jacket, sleeves, pants — double-sided, alpha-tested)
      if (st.showOuterLayer) {
        drawMesh(ctx.rig.hat, headModel, vp, ctx.skinTex, 0.15, true);
        drawMesh(ctx.rig.jacket, bodyModel, vp, ctx.skinTex, 0.15, true);
        drawMesh(ctx.rig.rightSleeve, rightArmModel, vp, ctx.skinTex, 0.15, true);
        drawMesh(ctx.rig.leftSleeve, leftArmModel, vp, ctx.skinTex, 0.15, true);
        drawMesh(ctx.rig.rightPants, rightLegModel, vp, ctx.skinTex, 0.15, true);
        drawMesh(ctx.rig.leftPants, leftLegModel, vp, ctx.skinTex, 0.15, true);
      }
    };

    raf = requestAnimationFrame(render);

    return () => {
      cancelAnimationFrame(raf);
      if (glCtxRef.current) {
        disposeRig(gl, glCtxRef.current.rig);
        gl.deleteTexture(glCtxRef.current.skinTex);
        gl.deleteTexture(glCtxRef.current.capeTex);
        glCtxRef.current = null;
      }
      gl.deleteProgram(prog);
    };
  }, []);

  // Load skin texture whenever skinSource or fallback variant changes
  useEffect(() => {
    const ctx = glCtxRef.current;
    if (!ctx) return;

    const showTexture = (source: HTMLImageElement | HTMLCanvasElement) => {
      uploadTexture(ctx.gl, ctx.skinTex, source);
      stateRef.current.isLegacy = source.height <= 32;
      ctx.hasSkin = true;
      setVisible(true);
    };

    if (!skinSource) {
      showTexture(createDefaultSkinCanvas(variant));
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (!cancelled) showTexture(img);
    };
    img.onerror = () => {
      if (!cancelled) showTexture(createDefaultSkinCanvas(variant));
    };
    img.src = skinSource;

    return () => {
      cancelled = true;
    };
  }, [skinSource, variant]);

  // Load cape texture whenever capeSource changes
  useEffect(() => {
    const ctx = glCtxRef.current;
    if (!ctx) return;
    if (!capeSource) {
      stateRef.current.hasCape = false;
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      if (cancelled || !glCtxRef.current) return;
      uploadTexture(glCtxRef.current.gl, glCtxRef.current.capeTex, img);
      stateRef.current.hasCape = true;
    };
    img.onerror = () => {
      if (!cancelled) stateRef.current.hasCape = false;
    };
    img.src = capeSource;

    return () => {
      cancelled = true;
    };
  }, [capeSource]);

  const panBy = (x: number, y: number) => {
    const state = stateRef.current;
    state.targetPanX = Math.max(-0.34, Math.min(0.34, state.targetPanX + x));
    state.targetPanY = Math.max(-0.30, Math.min(0.30, state.targetPanY + y));
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current || e.button < 0 || e.button > 2) return;
    if (e.button === 1) e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      mode: e.button !== 0 || e.shiftKey ? "pan" : "orbit",
      x: e.clientX,
      y: e.clientY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.mode === "pan") {
      // Use the rendered dimensions so app zoom does not change drag speed.
      const bounds = e.currentTarget.getBoundingClientRect();
      panBy(dx / Math.max(1, bounds.width), dy / Math.max(1, bounds.height));
    } else {
      const state = stateRef.current;
      state.targetYaw += dx * 0.012;
      state.targetPitch = Math.max(-0.65, Math.min(0.65, state.targetPitch + dy * 0.008));
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) dragRef.current = null;
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    switch (e.key) {
      case "ArrowLeft": panBy(-0.035, 0); break;
      case "ArrowRight": panBy(0.035, 0); break;
      case "ArrowUp": panBy(0, -0.035); break;
      case "ArrowDown": panBy(0, 0.035); break;
      case "Home": camera.reset(); break;
      default: return;
    }
    e.preventDefault();
  };

  return (
    <canvas
      ref={canvasRef}
      tabIndex={visible ? 0 : -1}
      aria-label={label}
      title={controlsHint}
      onKeyDown={handleKeyDown}
      onDoubleClick={camera.reset}
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onLostPointerCapture={handlePointerUp}
      className={`block w-full h-full touch-none cursor-grab active:cursor-grabbing focus-visible:outline focus-visible:-outline-offset-2 focus-visible:outline-accent motion-safe:transition-opacity duration-150 ${visible ? "opacity-100" : "opacity-0"} ${className}`}
    />
  );
}
