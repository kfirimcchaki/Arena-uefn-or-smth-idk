// ueAssets.js — procedural asset generators that emit REAL, importable formats:
//   - .usda  (Universal Scene Description ASCII — UE 5.x imports natively)
//   - .gltf  (glTF 2.0 with embedded buffers — UE imports natively)
// plus UE-native recipe JSON consumed by the generated editor Python, and Verse snippets.
import { slugify } from './id.js';

// ---------------- geometry ----------------

function cube() {
  const p = [
    [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
  ];
  const f = [
    [0, 2, 1], [0, 3, 2], // bottom
    [4, 5, 6], [4, 6, 7], // top
    [0, 1, 5], [0, 5, 4], // front
    [1, 2, 6], [1, 6, 5], // right
    [2, 3, 7], [2, 7, 6], // back
    [3, 0, 4], [3, 4, 7], // left
  ];
  return { points: p, faces: f };
}

function octahedron() {
  const p = [[0, 0, 1], [1, 0, 0], [0, 1, 0], [-1, 0, 0], [0, -1, 0], [0, 0, -1]];
  const f = [
    [0, 1, 2], [0, 2, 3], [0, 3, 4], [0, 4, 1],
    [5, 2, 1], [5, 3, 2], [5, 4, 3], [5, 1, 4],
  ];
  return { points: p, faces: f };
}

function cone(segments = 12, height = 2) {
  const points = [[0, 0, height / 2]];
  const faces = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    points.push([Math.cos(a), Math.sin(a), -height / 2]);
  }
  points.push([0, 0, -height / 2]); // base center
  const baseIdx = points.length - 1;
  for (let i = 0; i < segments; i++) {
    const cur = 1 + i;
    const nxt = 1 + ((i + 1) % segments);
    faces.push([0, nxt, cur]); // side (CCW outward)
    faces.push([baseIdx, cur, nxt]); // base
  }
  return { points, faces };
}

function cylinder(segments = 12, height = 2) {
  const points = [];
  const faces = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    points.push([Math.cos(a), Math.sin(a), height / 2]);
    points.push([Math.cos(a), Math.sin(a), -height / 2]);
  }
  points.push([0, 0, height / 2]); // top center
  points.push([0, 0, -height / 2]); // bottom center
  const top = points.length - 2;
  const bot = points.length - 1;
  for (let i = 0; i < segments; i++) {
    const t0 = i * 2, b0 = i * 2 + 1;
    const t1 = ((i + 1) % segments) * 2, b1 = ((i + 1) % segments) * 2 + 1;
    faces.push([t0, b0, b1], [t0, b1, t1]); // side
    faces.push([top, t1, t0]); // top cap
    faces.push([bot, b0, b1]); // bottom cap
  }
  return { points, faces };
}

function icosphere(subdiv = 1) {
  const t = (1 + Math.sqrt(5)) / 2;
  let points = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0],
    [0, -1, t], [0, 1, t], [0, -1, -t], [0, 1, -t],
    [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map(normalize);
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11],
    [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9],
    [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let s = 0; s < subdiv; s++) {
    const cache = new Map();
    const mid = (a, b) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      if (cache.has(key)) return cache.get(key);
      const m = normalize([
        (points[a][0] + points[b][0]) / 2,
        (points[a][1] + points[b][1]) / 2,
        (points[a][2] + points[b][2]) / 2,
      ]);
      points.push(m);
      const idx = points.length - 1;
      cache.set(key, idx);
      return idx;
    };
    const next = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  return { points, faces };
}

function normalize(v) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function xform(mesh, { scale = [1, 1, 1], translate = [0, 0, 0], rotateZ = 0 } = {}) {
  const c = Math.cos(rotateZ), s = Math.sin(rotateZ);
  const points = mesh.points.map(([x, y, z]) => {
    let X = x * scale[0], Y = y * scale[1], Z = z * scale[2];
    const rX = X * c - Y * s, rY = X * s + Y * c;
    return [rX + translate[0], rY + translate[1], Z + translate[2]];
  });
  return { points, faces: mesh.faces };
}

function merge(meshes) {
  const points = [];
  const faces = [];
  for (const m of meshes) {
    const off = points.length;
    points.push(...m.points);
    for (const f of m.faces) faces.push(f.map((i) => i + off));
  }
  return { points, faces };
}

function projectileMesh(fins = 4) {
  // A dart: ogive-ish tip cone + body cylinder + tail fins. UE Z-up, forward = +X.
  const parts = [];
  parts.push(xform(cone(12, 26), { scale: [7, 7, 1], translate: [13, 0, 0], rotateZ: 0 }));
  parts.push(xform(cylinder(12, 22), { scale: [6.5, 6.5, 1], translate: [0, 0, 0] }));
  for (let i = 0; i < fins; i++) {
    const a = (i / fins) * Math.PI * 2;
    parts.push(
      xform(cube(), {
        scale: [5, 1.2, 7],
        translate: [-8, Math.cos(a) * 8, Math.sin(a) * 8],
        rotateZ: 0,
      }),
    );
  }
  // rotate so the dart points along +X: our parts are built along X already (cone at +X).
  return merge(parts);
}

function shapeByName(name, opts = {}) {
  switch (name) {
    case 'cube': return cube();
    case 'octahedron': return octahedron();
    case 'cone': return cone(opts.segments || 12, opts.height || 2);
    case 'cylinder': return cylinder(opts.segments || 12, opts.height || 2);
    case 'sphere': return icosphere(opts.subdiv ?? 1);
    case 'projectile': return projectileMesh(opts.fins || 4);
    default: return projectileMesh(opts.fins || 4);
  }
}

// ---------------- exporters ----------------

function flattenFaces(faces) {
  const counts = [];
  const indices = [];
  for (const f of faces) {
    counts.push(f.length);
    indices.push(...f);
  }
  return { counts, indices };
}

function bounds(points) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const [x, y, z] of points) {
    min[0] = Math.min(min[0], x); min[1] = Math.min(min[1], y); min[2] = Math.min(min[2], z);
    max[0] = Math.max(max[0], x); max[1] = Math.max(max[1], y); max[2] = Math.max(max[2], z);
  }
  return { min, max };
}

export function toUSDA(mesh, name) {
  const { counts, indices } = flattenFaces(mesh.faces);
  const { min, max } = bounds(mesh.points);
  const pts = mesh.points.map(([x, y, z]) => `(${x.toFixed(4)}, ${y.toFixed(4)}, ${z.toFixed(4)})`).join(', ');
  return `#usda 1.0
(
    defaultPrim = "Root"
    upAxis = "Z"
    metersPerUnit = 0.01
    startTimeCode = 0
    endTimeCode = 0
    generator = "Arena UE Forge"
)

def Xform "Root" (
    kind = "component"
)
{
    def Mesh "${name}"
    {
        float3[] extent = [(${min.map((v) => v.toFixed(4)).join(', ')}), (${max.map((v) => v.toFixed(4)).join(', ')})]
        int[] faceVertexCounts = [${counts.join(', ')}]
        int[] faceVertexIndices = [${indices.join(', ')}]
        point3f[] points = [${pts}]
        uniform token subdivisionScheme = "none"
    }
}
`;
}

function computeNormals(points, faces) {
  const n = points.map(() => [0, 0, 0]);
  for (const f of faces) {
    for (let i = 0; i < f.length; i++) {
      const a = points[f[i]], b = points[f[(i + 1) % f.length]], c = points[f[(i + 2) % f.length]];
      const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      const fn = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      for (const idx of f) {
        n[idx][0] += fn[0]; n[idx][1] += fn[1]; n[idx][2] += fn[2];
      }
    }
  }
  return n.map((v) => normalize(v));
}

export function toGLTF(mesh, name, color = [0.85, 0.22, 0.18, 1]) {
  const positions = new Float32Array(mesh.points.flat());
  const normals = new Float32Array(computeNormals(mesh.points, mesh.faces).flat());
  const use32 = mesh.points.length > 65000;
  const indicesFlat = mesh.faces.flat();
  const indices = use32 ? new Uint32Array(indicesFlat) : new Uint16Array(indicesFlat);

  const posBytes = Buffer.from(positions.buffer);
  const nrmBytes = Buffer.from(normals.buffer);
  const idxBytes = Buffer.from(indices.buffer);
  const pad = (b) => (b.length % 4 === 0 ? b : Buffer.concat([b, Buffer.alloc(4 - (b.length % 4))]));
  const pP = pad(posBytes), pN = pad(nrmBytes), pI = pad(idxBytes);
  const buffer = Buffer.concat([pP, pN, pI]);

  const { min, max } = bounds(mesh.points);
  const gltf = {
    asset: { version: '2.0', generator: 'Arena UE Forge' },
    scene: 0,
    scenes: [{ nodes: [0], name: `${name}Scene` }],
    nodes: [{ mesh: 0, name }],
    meshes: [{
      name,
      primitives: [{ attributes: { POSITION: 0, NORMAL: 1 }, indices: 2, material: 0, mode: 4 }],
    }],
    materials: [{
      name: `${name}Material`,
      pbrMetallicRoughness: {
        baseColorFactor: color,
        metallicFactor: 0.15,
        roughnessFactor: 0.55,
      },
    }],
    buffers: [{ byteLength: buffer.length, uri: `data:application/octet-stream;base64,${buffer.toString('base64')}` }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.length, target: 34962 },
      { buffer: 0, byteOffset: pP.length, byteLength: nrmBytes.length, target: 34962 },
      { buffer: 0, byteOffset: pP.length + pN.length, byteLength: idxBytes.length, target: 34963 },
    ],
    accessors: [
      { bufferView: 0, componentType: 5126, count: mesh.points.length, type: 'VEC3', min, max },
      { bufferView: 1, componentType: 5126, count: mesh.points.length, type: 'VEC3' },
      { bufferView: 2, componentType: use32 ? 5125 : 5123, count: indicesFlat.length, type: 'SCALAR' },
    ],
  };
  return JSON.stringify(gltf, null, 2);
}

// ---------------- high-level asset API ----------------

export const ASSET_TYPES = [
  { id: 'mesh', name: 'Mesh (USD + glTF)', description: 'Procedural mesh exported as .usda and .gltf — both import directly into UE 5.9.' },
  { id: 'projectile', name: 'Projectile Pack', description: 'Projectile mesh + material + Niagara explosion recipe + spawn script. The works.' },
  { id: 'material', name: 'Material Recipe', description: 'UE material parameters + forge_materials.py builder (MaterialInstanceConstant).' },
  { id: 'niagara', name: 'Niagara VFX Recipe', description: 'Emitter recipe consumed by the Niagara toolset / editor automation.' },
  { id: 'verse', name: 'Verse Snippet (UEFN)', description: 'Verse device snippet for UEFN-flavored workflows.' },
];

/**
 * generateAsset({ type, params }) -> { name, kind, files: [{path, content}], meta }
 */
export function generateAsset({ type, params = {} }) {
  const name = slugify(params.name || 'ForgeAsset');
  const files = [];
  let kind = type;

  if (type === 'mesh' || type === 'projectile') {
    const shape = type === 'projectile' ? 'projectile' : (params.shape || 'projectile');
    const mesh = shapeByName(shape, params);
    const color = params.color || [0.85, 0.22, 0.18, 1];
    files.push({ path: `Import/${name}.usda`, content: toUSDA(mesh, name) });
    files.push({ path: `Import/${name}.gltf`, content: toGLTF(mesh, name, color) });
  }

  if (type === 'material') {
    const base = params.baseColor || [0.85, 0.22, 0.18, 1];
    files.push({
      path: `Forge/Recipes/${name}_material.json`,
      content: JSON.stringify({
        name,
        type: 'material-instance',
        parent: '/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial',
        params: {
          'Color': base,
          'Metallic': params.metallic ?? 0.15,
          'Roughness': params.roughness ?? 0.55,
          ...(params.emissive ? { 'Emissive': params.emissive } : {}),
        },
      }, null, 2),
    });
  }

  if (type === 'niagara') {
    files.push({
      path: `Forge/Recipes/${name}_niagara.json`,
      content: JSON.stringify({
        name,
        type: 'niagara-system',
        emitter: {
          spawnBurst: params.spawnBurst ?? 24,
          lifetime: params.lifetime || [0.4, 0.9],
          velocity: params.velocity || { kind: 'cone', speed: [300, 900], spreadDeg: 35 },
          color: params.colors || [[1, 0.55, 0.1, 1], [1, 0.2, 0.05, 1]],
          gravity: params.gravity ?? -120,
          size: params.size || [4, 18],
        },
      }, null, 2),
    });
    files.push({
      path: `Forge/Recipes/${name}_spawn.cpp.snippet`,
      content: `// Spawn ${name} from C++ (paste into your game module):
// NiagaraSystem = LoadObject<UNiagaraSystem>(nullptr, TEXT("/Game/Forge/Niagara/${name}.${name}"));
// UNiagaraFunctionLibrary::SpawnSystemAtLocation(this, NiagaraSystem, ImpactPoint);
`,
    });
  }

  if (type === 'verse') {
    const device = `${name}_device`;
    files.push({
      path: `Verse/${device}.verse`,
      content: `# ${name} — Verse device snippet (UEFN-flavored workflow in the Arena UE Forge)
using { /Fortnite.com/Devices }
using { /Fortnite.com/Characters }
using { /Fortnite.com/Game }
using { /Verse.org/Simulation }

${device}<public> := class(creative_device):
    @editable
    DamageRadius : float = 500.0

    @editable
    DamageAmount : float = 25.0

    OnBegin<override>()<suspends>:void =
        for (Player : GetPlayspace().GetPlayers()):
            ApplyBurst(Player)

    ApplyBurst(Agent : agent):void =
        if (Character := Agent.GetFortCharacter[]):
            Character.Damage[DamageAmount]
            Print("${name}: burst applied — ${'${DamageAmount}'} dmg")
`,
    });
  }

  if (type === 'projectile') {
    const base = params.baseColor || [0.85, 0.22, 0.18, 1];
    files.push({
      path: `Forge/Recipes/${name}_material.json`,
      content: JSON.stringify({
        name: `${name}Body`,
        type: 'material-instance',
        parent: '/Engine/BasicShapes/BasicShapeMaterial.BasicShapeMaterial',
        params: { 'Color': base, 'Metallic': 0.65, 'Roughness': 0.32 },
      }, null, 2),
    });
    files.push({
      path: `Forge/Recipes/${name}_niagara.json`,
      content: JSON.stringify({
        name: `${name}Explosion`,
        type: 'niagara-system',
        emitter: {
          spawnBurst: 24,
          lifetime: [0.4, 0.9],
          velocity: { kind: 'cone', speed: [300, 900], spreadDeg: 35 },
          color: [[1, 0.55, 0.1, 1], [1, 0.2, 0.05, 1]],
          gravity: -120,
          size: [4, 18],
        },
      }, null, 2),
    });
    files.push({
      path: `Forge/Recipes/${name}_projectile.json`,
      content: JSON.stringify({
        name,
        type: 'projectile',
        damage: params.damage ?? 25,
        muzzleSpeed: params.speed ?? 3000,
        lifeSpan: params.lifeSpan ?? 5,
        gravityScale: 0.15,
        mesh: `Import/${name}.usda`,
        material: `Forge/Recipes/${name}_material.json`,
        vfx: `Forge/Recipes/${name}_niagara.json`,
        cplusplus: `A${name}Projectile`,
      }, null, 2),
    });
    files.push({
      path: `Python/${name}_spawn_demo.py`,
      content: `# Spawn a ring of ${name} projectiles in the open editor level (UE 5.9).
import unreal, math

def demo(count=12):
    sub = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    cls = unreal.load_class(None, "/Script/Game.${name}Projectile")
    for i in range(count):
        a = (360.0 / count) * i
        loc = unreal.Vector(math.cos(math.radians(a)) * 400, math.sin(math.radians(a)) * 400, 200)
        actor = sub.spawn_actor_from_class(cls, loc, unreal.Rotator(0, a + 90, 0))
        if actor:
            actor.set_actor_label(f"${name}_{i:02d}")

if __name__ == "__main__":
    demo()
`,
    });
    kind = 'projectile-pack';
  }

  return { name, kind, files, meta: { type, params } };
}

// ---------------- web-build placeholder (mock web_build jobs) ----------------
// UE 5.9 can package real WebAssembly/WebGPU builds; until a runner uploads one,
// the play slot shows this stand-in so the pipeline is visible end to end.
export function makeWebBuildPlaceholder(name) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>${name} — UE 5.9 Web Slot</title>
<style>
  html,body{margin:0;height:100%;background:#0b0e14;color:#d7e0ea;font:14px/1.5 ui-monospace,monospace}
  canvas{width:100%;height:100%;display:block}
  .badge{position:fixed;top:16px;left:16px;background:#121826cc;border:1px solid #2b3a52;border-radius:10px;padding:10px 14px}
  .badge b{color:#59d8ff}
</style>
</head>
<body>
<div class="badge"><b>${name}</b><br/>stand-in preview — a real UE 5.9 <b>WebAssembly/WebGPU</b> build lands here</div>
<canvas id="c"></canvas>
<script>
const cv = document.getElementById('c'), ctx = cv.getContext('webgl') || cv.getContext('experimental-webgl');
function fit(){ cv.width = innerWidth*devicePixelRatio; cv.height = innerHeight*devicePixelRatio; ctx.viewport(0,0,cv.width,cv.height); }
addEventListener('resize', fit); fit();
const vsrc = 'attribute vec3 p;attribute vec3 n;uniform mat4 m;varying float l;void main(){l=max(dot(n,normalize(vec3(.5,.8,.3))),0.0)*.8+.2;gl_Position=m*vec4(p,1.0);}';
const fsrc = 'precision mediump float;varying float l;void main(){gl_FragColor=vec4(vec3(.9,.35,.2)*l+vec3(.05,.08,.12),1.0);}';
function sh(t,s){const o=ctx.createShader(t);ctx.shaderSource(o,s);ctx.compileShader(o);return o;}
const pr=ctx.createProgram();ctx.attachShader(pr,sh(ctx.VERTEX_SHADER,vsrc));ctx.attachShader(pr,sh(ctx.FRAGMENT_SHADER,fsrc));ctx.linkProgram(pr);ctx.useProgram(pr);
// dart-ish octahedron stretched along Z
const vs=[0,0,1.6, 1,0,-1, 0,1,-1, -1,0,-1, 0,-1,-1, 0,0,-1.6];
const fs=[0,1,2,0,2,3,0,3,4,0,4,1,5,2,1,5,3,2,5,4,3,5,1,4];
const idx=[];fs.forEach((f,i)=>idx.push(f));
const buf=ctx.createBuffer();ctx.bindBuffer(ctx.ARRAY_BUFFER,buf);ctx.bufferData(ctx.ARRAY_BUFFER,new Float32Array(vs),ctx.STATIC_DRAW);
const pl=ctx.getAttribLocation(pr,'p');ctx.enableVertexAttribArray(pl);ctx.vertexAttribPointer(pl,3,ctx.FLOAT,false,0,0);
const nb=ctx.createBuffer();ctx.bindBuffer(ctx.ARRAY_BUFFER,nb);
const norms=new Float32Array(vs.length);for(let i=0;i<idx.length;i+=3){const a=idx[i]*3,b=idx[i+1]*3,c=idx[i+2]*3;const u=[vs[b]-vs[a],vs[b+1]-vs[a+1],vs[b+2]-vs[a+2]],v=[vs[c]-vs[a],vs[c+1]-vs[a+1],vs[c+2]-vs[a+2]];const nx=u[1]*v[2]-u[2]*v[1],ny=u[2]*v[0]-u[0]*v[2],nz=u[0]*v[1]-u[1]*v[0];for(const o of [a,b,c]){norms[o]+=nx;norms[o+1]+=ny;norms[o+2]+=nz;}}
ctx.bufferData(ctx.ARRAY_BUFFER,norms,ctx.STATIC_DRAW);const nl=ctx.getAttribLocation(pr,'n');ctx.enableVertexAttribArray(nl);ctx.vertexAttribPointer(nl,3,ctx.FLOAT,false,0,0);
const ib=ctx.createBuffer();ctx.bindBuffer(ctx.ELEMENT_ARRAY_BUFFER,ib);ctx.bufferData(ctx.ELEMENT_ARRAY_BUFFER,new Uint16Array(idx),ctx.STATIC_DRAW);
const ml=ctx.getUniformLocation(pr,'m');
function frame(t){const a=t/1000;const s=Math.sin(a*0.7)*0.4+0.4;const m=[Math.cos(a),0,Math.sin(a),0, 0,1,0,0, -Math.sin(a),0,Math.cos(a),0, 0,0,-5,1.2+s];ctx.clearColor(0.043,0.055,0.078,1);ctx.clear(ctx.COLOR_BUFFER_BIT|ctx.DEPTH_BUFFER_BIT);ctx.enable(ctx.DEPTH_TEST);ctx.uniformMatrix4fv(ml,false,new Float32Array(m));ctx.drawElements(ctx.TRIANGLES,idx.length,ctx.UNSIGNED_SHORT,0);requestAnimationFrame(frame);}requestAnimationFrame(frame);
</script>
</body>
</html>
`;
}
