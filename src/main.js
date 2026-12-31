const canvasHost = document.querySelector("#scene");
const loadingElement = document.querySelector("#loading");
const errorElement = document.querySelector("#error-message");

const routeLength = 658;
const tileLength = 190;
const tileCount = 8;
const ringLength = tileLength * tileCount;
const maxSpeed = 250;

const vertexShader = `
  attribute vec3 aPosition;
  attribute vec3 aNormal;
  attribute vec3 aColor;
  uniform mat4 uProjection;
  uniform mat4 uView;
  uniform float uTileZ;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying float vDepth;
  void main() {
    vec3 worldPosition = aPosition + vec3(0.0, 0.0, uTileZ);
    vec4 viewPosition = uView * vec4(worldPosition, 1.0);
    gl_Position = uProjection * viewPosition;
    vColor = aColor;
    vNormal = aNormal;
    vDepth = -viewPosition.z;
  }
`;

const fragmentShader = `
  precision mediump float;
  uniform vec3 uFogColor;
  uniform vec3 uLightDirection;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying float vDepth;
  void main() {
    float diffuse = max(dot(normalize(vNormal), normalize(uLightDirection)), 0.0);
    vec3 litColor = vColor * (0.62 + diffuse * 0.48);
    float fog = smoothstep(260.0, 940.0, vDepth);
    gl_FragColor = vec4(mix(litColor, uFogColor, fog), 1.0);
  }
`;

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw new Error(`WebGL shader compilation failed: ${message}`);
  }
  return shader;
}

function createProgram(gl) {
  const program = gl.createProgram();
  gl.attachShader(program, compileShader(gl, gl.VERTEX_SHADER, vertexShader));
  gl.attachShader(program, compileShader(gl, gl.FRAGMENT_SHADER, fragmentShader));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program);
    gl.deleteProgram(program);
    throw new Error(`WebGL program link failed: ${message}`);
  }
  return program;
}

function hexColor(hex) {
  const value = Number.parseInt(hex.slice(1), 16);
  return [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
}

class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
  }

  triangle(a, b, c, color) {
    const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const normal = [
      ab[1] * ac[2] - ab[2] * ac[1],
      ab[2] * ac[0] - ab[0] * ac[2],
      ab[0] * ac[1] - ab[1] * ac[0],
    ];
    const length = Math.hypot(...normal) || 1;
    normal[0] /= length;
    normal[1] /= length;
    normal[2] /= length;
    for (const point of [a, b, c]) {
      this.positions.push(point[0], point[1], point[2]);
      this.normals.push(normal[0], normal[1], normal[2]);
      this.colors.push(color[0], color[1], color[2]);
    }
  }

  quad(a, b, c, d, color) {
    this.triangle(a, b, c, color);
    this.triangle(a, c, d, color);
  }

  box(x, y, z, width, height, depth, color) {
    const x0 = x - width / 2;
    const x1 = x + width / 2;
    const y0 = y - height / 2;
    const y1 = y + height / 2;
    const z0 = z - depth / 2;
    const z1 = z + depth / 2;
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], color);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], color);
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], color);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], color);
    this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], color);
    this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], color);
  }

  cone(x, baseY, z, radiusX, height, radiusZ, color, sides = 6) {
    const tip = [x, baseY + height, z];
    for (let i = 0; i < sides; i++) {
      const a = (i / sides) * Math.PI * 2;
      const b = ((i + 1) / sides) * Math.PI * 2;
      const first = [x + Math.cos(a) * radiusX, baseY, z + Math.sin(a) * radiusZ];
      const second = [x + Math.cos(b) * radiusX, baseY, z + Math.sin(b) * radiusZ];
      this.triangle(first, tip, second, color);
    }
  }

  ridge(x, baseY, z, width, height, depth, colors, random) {
    const columns = 8;
    const rows = 7;
    const points = [];
    for (let row = 0; row <= rows; row++) {
      const line = [];
      const nz = (row / rows - 0.5) * 2;
      for (let column = 0; column <= columns; column++) {
        const nx = (column / columns - 0.5) * 2;
        const edge = Math.max(Math.abs(nx), Math.abs(nz));
        const envelope = Math.pow(Math.max(0, 1 - edge), 0.82);
        const ridgeShape = 0.76 + Math.sin(nx * 4.1 + nz * 2.4) * 0.16 + random() * 0.1;
        line.push([
          x + nx * width / 2,
          baseY + envelope * ridgeShape * height,
          z + nz * depth / 2,
        ]);
      }
      points.push(line);
    }

    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const a = points[row][column];
        const b = points[row][column + 1];
        const c = points[row + 1][column + 1];
        const d = points[row + 1][column];
        const color = random() > 0.48 ? colors[0] : colors[1];
        this.triangle(a, c, b, color);
        this.triangle(a, d, c, color);
      }
    }
  }

  plane(x0, x1, y, z0, z1, color) {
    this.quad([x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], color);
  }

  sphere(x, y, z, radius, color, slices = 12, stacks = 8) {
    for (let stack = 0; stack < stacks; stack++) {
      const phi0 = Math.PI * stack / stacks;
      const phi1 = Math.PI * (stack + 1) / stacks;
      for (let slice = 0; slice < slices; slice++) {
        const theta0 = Math.PI * 2 * slice / slices;
        const theta1 = Math.PI * 2 * (slice + 1) / slices;
        const point = (phi, theta) => [
          x + Math.sin(phi) * Math.cos(theta) * radius,
          y + Math.cos(phi) * radius,
          z + Math.sin(phi) * Math.sin(theta) * radius,
        ];
        const a = point(phi0, theta0);
        const b = point(phi0, theta1);
        const c = point(phi1, theta1);
        const d = point(phi1, theta0);
        this.quad(a, b, c, d, color);
      }
    }
  }

  makeMesh(gl) {
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
      ...this.positions,
      ...this.normals,
      ...this.colors,
    ]), gl.STATIC_DRAW);
    return { buffer, vertexCount: this.positions.length / 3 };
  }
}

function makeRandom(seedValue) {
  let seed = seedValue;
  return () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
}

function createTile(gl, index, palette) {
  const random = makeRandom((index + 7) * 99173);
  const mesh = new MeshBuilder();
  mesh.box(0, -0.75, -tileLength / 2, 260, 1, tileLength, palette.earth);
  mesh.box(0, -0.2, -tileLength / 2, 250, 0.22, tileLength, palette.grass);
  mesh.box(0, 0.02, -tileLength / 2, 5.4, 0.35, tileLength, palette.ballast);

  for (let i = 0; i < 64; i++) {
    mesh.box(0, 0.27, -i * (tileLength / 64) - 0.5, 3.1, 0.18, 1.05, palette.sleeper);
  }
  for (const x of [-0.76, 0.76]) {
    mesh.box(x, 0.42, -tileLength / 2, 0.15, 0.13, tileLength, palette.rail);
  }

  for (const side of [-1, 1]) {
    for (let i = 0; i < 20; i++) {
      const x = side * (17 + random() * 84);
      const z = -random() * tileLength;
      const height = 4 + random() * 8;
      const radius = 1.8 + random() * 2.8;
      mesh.box(x, height * 0.22, z, 0.5, height * 0.44, 0.5, palette.trunk);
      mesh.cone(x, height * 0.42, z, radius, height * 0.68, radius, palette.canopy, 6);
      const farX = side * (87 + random() * 74);
      mesh.cone(farX, height * 0.4, z, radius * 1.7, height * 0.8, radius * 1.7, palette.farCanopy, 6);
    }
    for (let i = 0; i < 4; i++) {
      const x = side * (30 + random() * 70);
      const z = -random() * tileLength;
      const width = 25 + random() * 45;
      const height = 12 + random() * 43;
      mesh.ridge(
        x,
        -0.1,
        z,
        width * 1.8,
        height,
        60 + random() * 55,
        [palette.mountain, palette.mountainLight],
        random,
      );
    }
  }

  for (const z of [-18, -tileLength / 2 - 18, -tileLength + 16]) {
    mesh.box(5.1, 4.4, z, 0.22, 8.8, 0.22, palette.pole);
    mesh.box(4.6, 8.15, z, 1.25, 0.2, 0.2, palette.pole);
    mesh.box(3.98, 8.15, z, 0.12, 0.95, 0.15, palette.pole);
  }
  mesh.box(-0.76, 6.35, -tileLength / 2, 0.055, 0.055, tileLength, palette.wire);
  mesh.box(4.0, 8.15, -tileLength / 2, 0.055, 0.055, tileLength, palette.wire);

  if (index % 4 === 1) {
    const side = random() > 0.5 ? 1 : -1;
    mesh.plane(side > 0 ? 18 : -108, side > 0 ? 108 : -18, -0.075, -tileLength, 0, palette.river);
  }

  return { ...mesh.makeMesh(gl), z: -index * tileLength };
}

let gl;
let program;
let tiles;
let sceneryMesh;
let attributes;
let uniforms;
const fogColor = hexColor("#a8c5c6");
const cameraHeight = 3.15;

function initializeScene() {
  gl = canvasHost.querySelector("canvas").getContext("webgl", {
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  if (!gl) throw new Error("This browser does not support WebGL.");

  program = createProgram(gl);
  gl.useProgram(program);
  attributes = {
    position: gl.getAttribLocation(program, "aPosition"),
    normal: gl.getAttribLocation(program, "aNormal"),
    color: gl.getAttribLocation(program, "aColor"),
  };
  uniforms = {
    projection: gl.getUniformLocation(program, "uProjection"),
    view: gl.getUniformLocation(program, "uView"),
    tileZ: gl.getUniformLocation(program, "uTileZ"),
    fogColor: gl.getUniformLocation(program, "uFogColor"),
    light: gl.getUniformLocation(program, "uLightDirection"),
  };

  const colors = {
    earth: hexColor("#697d66"),
    grass: hexColor("#728368"),
    ballast: hexColor("#626762"),
    sleeper: hexColor("#3f4848"),
    rail: hexColor("#b1b8b2"),
    pole: hexColor("#d1d1c5"),
    wire: hexColor("#535e5a"),
    trunk: hexColor("#504d3c"),
    canopy: hexColor("#3f6147"),
    farCanopy: hexColor("#687e69"),
    mountain: hexColor("#788d81"),
    mountainLight: hexColor("#87998a"),
    river: hexColor("#799e9c"),
    sun: hexColor("#ffe6ae"),
  };
  tiles = Array.from({ length: tileCount }, (_, index) => createTile(gl, index, colors));
  const scenery = new MeshBuilder();
  scenery.sphere(-150, 115, -650, 13, colors.sun);
  sceneryMesh = scenery.makeMesh(gl);

  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.CULL_FACE);
  gl.clearColor(...fogColor, 1);
  gl.uniform3f(uniforms.fogColor, ...fogColor);
  gl.uniform3f(uniforms.light, -0.42, 0.84, 0.48);
}

function perspectiveMatrix(fov, aspect, near, far) {
  const f = 1 / Math.tan(fov / 2);
  const range = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (near + far) * range, -1,
    0, 0, 2 * near * far * range, 0,
  ]);
}

function viewMatrix(cameraZ, height, pitch) {
  const cosine = Math.cos(pitch);
  const sine = Math.sin(pitch);
  return new Float32Array([
    1, 0, 0, 0,
    0, cosine, sine, 0,
    0, -sine, cosine, 0,
    0, -cosine * height + sine * cameraZ, -sine * height - cosine * cameraZ, 1,
  ]);
}

function bindMesh(mesh) {
  gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
  const stride = 0;
  gl.enableVertexAttribArray(attributes.position);
  gl.vertexAttribPointer(attributes.position, 3, gl.FLOAT, false, stride, 0);
  gl.enableVertexAttribArray(attributes.normal);
  gl.vertexAttribPointer(attributes.normal, 3, gl.FLOAT, false, stride, mesh.vertexCount * 3 * Float32Array.BYTES_PER_ELEMENT);
  gl.enableVertexAttribArray(attributes.color);
  gl.vertexAttribPointer(attributes.color, 3, gl.FLOAT, false, stride, mesh.vertexCount * 6 * Float32Array.BYTES_PER_ELEMENT);
}

function renderScene(cameraZ, now) {
  const width = canvasHost.clientWidth;
  const height = canvasHost.clientHeight;
  const pixelRatio = Math.min(window.devicePixelRatio || 1, width > 1500 ? 0.68 : 0.85);
  const pixelWidth = Math.max(1, Math.round(width * pixelRatio));
  const pixelHeight = Math.max(1, Math.round(height * pixelRatio));
  if (gl.canvas.width !== pixelWidth || gl.canvas.height !== pixelHeight) {
    gl.canvas.width = pixelWidth;
    gl.canvas.height = pixelHeight;
    gl.viewport(0, 0, pixelWidth, pixelHeight);
  }

  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.useProgram(program);
  const fov = width < 720 ? 72 : 67;
  gl.uniformMatrix4fv(uniforms.projection, false, perspectiveMatrix(fov * Math.PI / 180, width / height, 0.1, 1800));
  gl.uniformMatrix4fv(uniforms.view, false, viewMatrix(cameraZ, cameraHeight + Math.sin(now * 0.0008) * Math.min(speed / maxSpeed, 1) * 0.018, 0.035));
  for (const tile of tiles) {
    bindMesh(tile);
    gl.uniform1f(uniforms.tileZ, tile.z);
    gl.drawArrays(gl.TRIANGLES, 0, tile.vertexCount);
  }
  bindMesh(sceneryMesh);
  gl.uniform1f(uniforms.tileZ, 0);
  gl.drawArrays(gl.TRIANGLES, 0, sceneryMesh.vertexCount);
}

const powerInput = document.querySelector("#power-control");
const brakeInput = document.querySelector("#brake-control");
const speedValue = document.querySelector("#speed-value");
const speedFill = document.querySelector("#speed-fill");
const speedMarker = document.querySelector(".speed-marker");
const distanceLabel = document.querySelector("#distance-label");
const routeProgress = document.querySelector("#route-progress");
const progressDot = document.querySelector(".progress-track > i");
const powerLabel = document.querySelector("#power-label");
const brakeLabel = document.querySelector("#brake-label");
const runButton = document.querySelector("#run-toggle");
const runButtonLabel = runButton.querySelector("span");
const runIcon = document.querySelector("#run-icon");

let power = 0;
let brake = 0;
let speed = 0;
let distanceKm = 0;
let running = false;
let arrived = false;
let previousFrame = performance.now();
let audioContext = null;
let engineOscillator = null;
let engineGain = null;
let windGain = null;
let audioEnabled = false;

function updateSlider(input, value) {
  input.value = String(value);
  input.style.background = `linear-gradient(90deg, #a5d9c5 ${value}%, rgba(232,239,237,.2) ${value}%)`;
}

function updateControls() {
  updateSlider(powerInput, power);
  updateSlider(brakeInput, brake);
  powerLabel.textContent = power === 0 ? "惰行" : power >= 85 ? "全牵引" : `${power}% 牵引`;
  brakeLabel.textContent = brake === 0 ? "缓解" : brake >= 90 ? "紧急制动" : `${brake}% 制动`;
}

function setRunning(value) {
  if (arrived && value) return;
  running = value;
  runButton.classList.toggle("is-active", running);
  runButtonLabel.textContent = running ? "暂停运行" : arrived ? "行程完成" : "开始运行";
  runIcon.innerHTML = running
    ? '<path d="M7 5h4v14H7zM14 5h4v14h-4z"/>'
    : '<path d="m8 5 12 7-12 7V5Z"/>';
  if (running) startAudio();
  updateAudio();
}

function startAudio() {
  if (audioContext || !audioEnabled) return;
  try {
    audioContext = new AudioContext();
    engineOscillator = audioContext.createOscillator();
    engineGain = audioContext.createGain();
    const engineFilter = audioContext.createBiquadFilter();
    engineFilter.type = "lowpass";
    engineFilter.frequency.value = 180;
    engineOscillator.type = "sawtooth";
    engineOscillator.frequency.value = 45;
    engineGain.gain.value = 0;
    engineOscillator.connect(engineFilter).connect(engineGain).connect(audioContext.destination);
    engineOscillator.start();

    const sampleCount = audioContext.sampleRate * 2;
    const buffer = audioContext.createBuffer(1, sampleCount, audioContext.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) channel[i] = (Math.random() * 2 - 1) * 0.2;
    const noise = audioContext.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const windFilter = audioContext.createBiquadFilter();
    windFilter.type = "lowpass";
    windFilter.frequency.value = 320;
    windGain = audioContext.createGain();
    windGain.gain.value = 0;
    noise.connect(windFilter).connect(windGain).connect(audioContext.destination);
    noise.start();
    updateAudio();
  } catch (error) {
    console.warn("环境音无法启动", error);
  }
}

function updateAudio() {
  if (!audioContext || !engineGain || !windGain) return;
  const now = audioContext.currentTime;
  engineGain.gain.setTargetAtTime(running ? 0.008 + power / 100 * 0.026 : 0, now, 0.3);
  engineOscillator.frequency.setTargetAtTime(38 + speed * 0.28 + power * 0.12, now, 0.4);
  windGain.gain.setTargetAtTime(running ? Math.min(speed / maxSpeed, 1) * 0.06 : 0, now, 0.35);
}

function updateDisplay() {
  const roundedSpeed = Math.round(speed);
  speedValue.textContent = String(roundedSpeed);
  const speedPercent = Math.min(roundedSpeed / maxSpeed * 100, 100);
  speedFill.style.width = `${speedPercent}%`;
  speedMarker.style.left = `${speedPercent}%`;
  const progress = Math.min(distanceKm / routeLength * 100, 100);
  routeProgress.style.width = `${progress}%`;
  progressDot.style.left = `${progress}%`;
  distanceLabel.innerHTML = `${Math.floor(distanceKm)} <small>/ ${routeLength} km</small>`;
  const place = distanceKm < 65 ? "成都平原"
    : distanceKm < 155 ? "川北丘陵"
      : distanceKm < 340 ? "秦岭山地"
        : distanceKm < 510 ? "关中平原" : "西安近郊";
  document.querySelector("#current-place").textContent = place;
}

function resetJourney() {
  speed = 0;
  distanceKm = 0;
  power = 0;
  brake = 0;
  arrived = false;
  tiles.forEach((tile, index) => { tile.z = -index * tileLength; });
  updateControls();
  updateDisplay();
  setRunning(false);
}

powerInput.addEventListener("input", () => {
  power = Number(powerInput.value);
  if (power > 0) brake = 0;
  updateControls();
});
brakeInput.addEventListener("input", () => {
  brake = Number(brakeInput.value);
  if (brake > 0) power = 0;
  updateControls();
});
runButton.addEventListener("click", () => setRunning(!running));
document.querySelector("#reset-button").addEventListener("click", resetJourney);
document.querySelector("#sound-toggle").addEventListener("click", (event) => {
  audioEnabled = !audioEnabled;
  event.currentTarget.classList.toggle("is-muted", !audioEnabled);
  event.currentTarget.setAttribute("aria-label", audioEnabled ? "关闭环境音" : "开启环境音");
  if (running && audioEnabled) startAudio();
  updateAudio();
});

window.addEventListener("keydown", (event) => {
  if (["ArrowUp", "ArrowDown", " ", "Enter"].includes(event.key)) event.preventDefault();
  if (event.repeat && event.key === "Enter") return;
  if (event.key === "ArrowUp") {
    power = Math.min(100, power + (event.shiftKey ? 10 : 5));
    if (power > 0) brake = 0;
    updateControls();
  } else if (event.key === "ArrowDown") {
    power = Math.max(0, power - (event.shiftKey ? 10 : 5));
    updateControls();
  } else if (event.key === " " && !event.repeat) {
    brake = 100;
    power = 0;
    updateControls();
  } else if (event.key === "Enter" && !event.repeat) {
    setRunning(!running);
  }
});
window.addEventListener("keyup", (event) => {
  if (event.key === " ") {
    brake = Math.min(brake, 65);
    updateControls();
  }
});

function animate(now) {
  requestAnimationFrame(animate);
  const delta = Math.min((now - previousFrame) / 1000, 0.15);
  previousFrame = now;
  if (running) {
    const velocity = speed / 3.6;
    const acceleration = (power / 100) * 0.62 - (brake / 100) * 1.5 - 0.0025 - velocity * velocity * 0.000035;
    const nextVelocity = Math.max(0, Math.min(maxSpeed / 3.6, velocity + acceleration * delta));
    speed = nextVelocity * 3.6;
    const distanceMeters = speed / 3.6 * delta;
    const cameraZ = distanceKm * 1000 + distanceMeters;
    distanceKm += distanceMeters / 1000;
    for (const tile of tiles) {
      if (tile.z - cameraZ > tileLength) tile.z -= ringLength;
    }
    if (distanceKm >= routeLength) {
      distanceKm = routeLength;
      speed = 0;
      power = 0;
      brake = 0;
      arrived = true;
      updateControls();
      setRunning(false);
    }
    updateDisplay();
    updateAudio();
  }
  renderScene(distanceKm * 1000, now);
}

function resize() {
  if (!gl) return;
  renderScene(distanceKm * 1000, performance.now());
}

try {
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvasHost.appendChild(canvas);
  initializeScene();
  window.addEventListener("resize", resize);
  updateControls();
  updateDisplay();
  loadingElement.classList.add("is-hidden");
  requestAnimationFrame(animate);
} catch (error) {
  console.error("无法初始化 3D 驾驶场景", error);
  loadingElement.classList.add("is-hidden");
  errorElement.hidden = false;
}
