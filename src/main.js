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
  uniform vec3 uTilePosition;
  uniform float uTileYaw;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying float vDepth;
  void main() {
    float cosine = cos(uTileYaw);
    float sine = sin(uTileYaw);
    vec3 worldPosition = vec3(
      cosine * aPosition.x + sine * aPosition.z + uTilePosition.x,
      aPosition.y + uTilePosition.y,
      -sine * aPosition.x + cosine * aPosition.z + uTilePosition.z
    );
    vec4 viewPosition = uView * vec4(worldPosition, 1.0);
    gl_Position = uProjection * viewPosition;
    vColor = aColor;
    vNormal = vec3(
      cosine * aNormal.x + sine * aNormal.z,
      aNormal.y,
      -sine * aNormal.x + cosine * aNormal.z
    );
    vDepth = -viewPosition.z;
  }
`;

const fragmentShader = `
  precision mediump float;
  uniform vec3 uFogColor;
  uniform vec3 uLightDirection;
  uniform float uAlpha;
  varying vec3 vColor;
  varying vec3 vNormal;
  varying float vDepth;
  void main() {
    float diffuse = max(dot(normalize(vNormal), normalize(uLightDirection)), 0.0);
    float skyFill = max(normalize(vNormal).y, 0.0) * 0.16;
    vec3 litColor = vColor * (0.42 + diffuse * 0.72 + skyFill);
    float fog = smoothstep(260.0, 940.0, vDepth);
    gl_FragColor = vec4(mix(litColor, uFogColor, fog), uAlpha);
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

  cylinderX(x, y, z, radius, width, color, sides = 12) {
    for (let i = 0; i < sides; i++) {
      const a = i / sides * Math.PI * 2;
      const b = (i + 1) / sides * Math.PI * 2;
      const nearA = [x - width / 2, y + Math.cos(a) * radius, z + Math.sin(a) * radius];
      const nearB = [x - width / 2, y + Math.cos(b) * radius, z + Math.sin(b) * radius];
      const farB = [x + width / 2, y + Math.cos(b) * radius, z + Math.sin(b) * radius];
      const farA = [x + width / 2, y + Math.cos(a) * radius, z + Math.sin(a) * radius];
      this.quad(nearA, nearB, farB, farA, color);
      this.triangle([x - width / 2, y, z], nearB, nearA, color);
      this.triangle([x + width / 2, y, z], farA, farB, color);
    }
  }

  shadowEllipse(x, z, radiusX, radiusZ, color, segments = 16) {
    const center = [x, -0.065, z];
    for (let i = 0; i < segments; i++) {
      const a = i / segments * Math.PI * 2;
      const b = (i + 1) / segments * Math.PI * 2;
      this.triangle(
        center,
        [x + Math.cos(a) * radiusX, -0.065, z + Math.sin(a) * radiusZ],
        [x + Math.cos(b) * radiusX, -0.065, z + Math.sin(b) * radiusZ],
        color,
      );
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

function routeLateral(distance) {
  return 120 * Math.sin(distance / 5000) + 20 * Math.sin(distance / 2300);
}

function routeSlope(distance) {
  return 120 / 5000 * Math.cos(distance / 5000) + 20 / 2300 * Math.cos(distance / 2300);
}

function routeYaw(distance) {
  return -Math.atan(routeSlope(distance));
}

function curveOffset(startDistance, localZ) {
  const forwardDistance = -localZ;
  const slope = routeSlope(startDistance);
  return (routeLateral(startDistance + forwardDistance) - routeLateral(startDistance) - slope * forwardDistance)
    / Math.cos(routeYaw(startDistance));
}

function routePoint(distance) {
  return { x: routeLateral(distance), y: 0, z: -distance, yaw: routeYaw(distance) };
}

function createTile(gl, index, palette, startDistance = (index - 2) * tileLength) {
  const segmentNumber = Math.round(startDistance / tileLength);
  const random = makeRandom(Math.abs((segmentNumber + 20000) * 99173));
  const mesh = new MeshBuilder();
  const shadows = new MeshBuilder();
  mesh.box(0, -0.75, -tileLength / 2, 260, 1, tileLength, palette.earth);
  mesh.box(0, -0.2, -tileLength / 2, 250, 0.22, tileLength, palette.grass);
  mesh.box(0, 0.02, -tileLength / 2, 5.4, 0.35, tileLength, palette.ballast);

  for (let i = 0; i < 64; i++) {
    const z = -i * (tileLength / 64) - 0.5;
    mesh.box(curveOffset(startDistance, z), 0.27, z, 3.1, 0.18, 1.05, palette.sleeper);
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 64; i++) {
      const z = -i * (tileLength / 64) - 1.5;
      mesh.box(curveOffset(startDistance, z) + side * 0.76, 0.42, z, 0.15, 0.13, 3.05, palette.rail);
    }
  }

  for (const side of [-1, 1]) {
    for (let i = 0; i < 20; i++) {
      const z = -random() * tileLength;
      const x = side * (17 + random() * 84) + curveOffset(startDistance, z);
      const height = 4 + random() * 8;
      const radius = 1.8 + random() * 2.8;
      mesh.box(x, height * 0.22, z, 0.5, height * 0.44, 0.5, palette.trunk);
      mesh.cone(x, height * 0.42, z, radius, height * 0.68, radius, palette.canopy, 6);
      const farX = side * (87 + random() * 74) + curveOffset(startDistance, z);
      mesh.cone(farX, height * 0.4, z, radius * 1.7, height * 0.8, radius * 1.7, palette.farCanopy, 6);
      shadows.shadowEllipse(x + height * 0.28, z - height * 0.18, 0.7, height * 0.38, palette.shadow, 10);
    }
    for (let i = 0; i < 4; i++) {
      const z = -random() * tileLength;
      const x = side * (30 + random() * 70) + curveOffset(startDistance, z);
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
    const x = curveOffset(startDistance, z) + 5.1;
    mesh.box(x, 4.4, z, 0.22, 8.8, 0.22, palette.pole);
    mesh.box(x - 0.5, 8.15, z, 1.25, 0.2, 0.2, palette.pole);
    mesh.box(x - 1.12, 8.15, z, 0.12, 0.95, 0.15, palette.pole);
    shadows.shadowEllipse(x + 2.1, z - 2.4, 0.55, 2.8, palette.shadow, 10);
  }
  for (const side of [-0.76, 4.0]) {
    for (let i = 0; i < 24; i++) {
      const z = -i * (tileLength / 24) - 4;
      mesh.box(curveOffset(startDistance, z) + side, side < 0 ? 6.35 : 8.15, z, 0.055, 0.055, tileLength / 24 + 0.25, palette.wire);
    }
  }

  if (index % 4 === 1) {
    const side = random() > 0.5 ? 1 : -1;
    const z = -tileLength / 2;
    const curve = curveOffset(startDistance, z);
    mesh.plane(curve + (side > 0 ? 18 : -108), curve + (side > 0 ? 108 : -18), -0.075, -tileLength, 0, palette.river);
  }

  return {
    ...mesh.makeMesh(gl),
    shadow: shadows.makeMesh(gl),
    startDistance,
    index,
  };
}

function createStation(gl, palette) {
  const mesh = new MeshBuilder();
  const shadow = new MeshBuilder();
  const length = 600;
  for (const side of [-1, 1]) {
    const platformX = side * 8.6;
    mesh.box(platformX, 0.12, -length / 2, 5.5, 0.34, length, palette.platform);
    mesh.box(side * 5.65, 0.31, -length / 2, 0.14, 0.07, length, palette.platformEdge);
    mesh.box(side * 10.8, 6.45, -length / 2, 4.8, 0.24, length, palette.canopyRoof);
    shadow.shadowEllipse(platformX, -length / 2, 3.3, length * 0.48, palette.stationShadow, 36);

    for (let i = 0; i < 24; i++) {
      const z = -12 - i * 25;
      const columnX = side * 12.35;
      mesh.box(columnX, 3.2, z, 0.32, 6.4, 0.32, palette.platformSupport);
      mesh.box(side * 11.6, 6.2, z, 2.5, 0.18, 0.22, palette.platformSupport);
      mesh.box(side * 10.1, 6.15, z, 0.08, 0.08, 2.8, palette.stationLight);
    }

    for (let i = 0; i < 6; i++) {
      const z = -28 - i * 105;
      mesh.box(side * 7.7, 0.68, z, 2.2, 0.16, 0.68, palette.bench);
      mesh.box(side * 7.7, 1.0, z + 0.23, 2.2, 0.48, 0.12, palette.bench);
      mesh.box(side * 7.7, 0.37, z, 0.12, 0.48, 0.12, palette.stationSupport);
    }
    mesh.box(side * 14.8, 3.0, -100, 0.24, 6.0, 0.24, palette.stationSupport);
    mesh.box(side * 14.8, 6.2, -100, 8.0, 0.42, 0.8, palette.sign);
  }

  mesh.box(25, 2.25, -300, 22, 4.5, 120, palette.stationBuilding);
  mesh.box(25, 4.62, -300, 23, 0.3, 123, palette.stationRoof);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 7; i++) {
      mesh.box(25 + side * 11.1, 2.35, -250 - i * 16, 0.045, 1.8, 10.5, palette.stationGlass);
    }
  }
  for (let step = 0; step < 8; step++) {
    mesh.box(-17 - step * 0.65, 0.1 + step * 0.11, -20, 2.0, 0.2 + step * 0.22, 2.5, palette.platform);
    mesh.box(17 + step * 0.65, 0.1 + step * 0.11, -20, 2.0, 0.2 + step * 0.22, 2.5, palette.platform);
  }
  return { mesh: mesh.makeMesh(gl), shadow: shadow.makeMesh(gl), length };
}

function createTrain(gl, palette) {
  const coachCount = 8;
  const coachSpacing = 26.7;
  const cars = [];

  function cap(builder, points, center, color, reverse = false) {
    for (let i = 0; i < points.length; i++) {
      const next = (i + 1) % points.length;
      builder.triangle(center, points[reverse ? next : i], points[reverse ? i : next], color);
    }
  }

  function createCar(leading, pantograph, tail) {
    const train = new MeshBuilder();
    const sections = leading
      ? [
          { z: 13.25, width: 2.72, bottom: 0.62, side: 2.48, roof: 2.78 },
          { z: 10.8, width: 3.22, bottom: 0.56, side: 2.88, roof: 3.13 },
          { z: -7.5, width: 3.22, bottom: 0.56, side: 2.88, roof: 3.13 },
          { z: -10.0, width: 3.08, bottom: 0.57, side: 2.78, roof: 3.00 },
          { z: -12.0, width: 2.45, bottom: 0.67, side: 2.25, roof: 2.42 },
          { z: -13.1, width: 1.56, bottom: 0.86, side: 1.88, roof: 2.02 },
        ]
      : [
          { z: 13.3, width: 3.15, bottom: 0.58, side: 2.83, roof: 3.08 },
          { z: 12.9, width: 3.22, bottom: 0.56, side: 2.88, roof: 3.13 },
          { z: -12.9, width: 3.22, bottom: 0.56, side: 2.88, roof: 3.13 },
          { z: -13.3, width: 3.15, bottom: 0.58, side: 2.83, roof: 3.08 },
        ];
    const rings = sections.map(({ z, width, bottom, side, roof }) => [
      [-width / 2, bottom, z],
      [width / 2, bottom, z],
      [width / 2, side, z],
      [width * 0.43, roof, z],
      [-width * 0.43, roof, z],
      [-width / 2, side, z],
    ]);
    const bodyColors = [
      palette.trainUnderside,
      palette.trainBody,
      palette.trainBody,
      palette.trainRoof,
      palette.trainBody,
      palette.trainBody,
    ];
    for (let section = 0; section < rings.length - 1; section++) {
      for (let edge = 0; edge < 6; edge++) {
        const next = (edge + 1) % 6;
        train.quad(rings[section][next], rings[section][edge], rings[section + 1][edge], rings[section + 1][next], bodyColors[edge]);
      }
    }
    cap(train, rings[0], [0, 1.7, sections[0].z], palette.trainBody, true);
    cap(train, rings.at(-1), [0, 1.7, sections.at(-1).z], palette.trainBody);

    for (const side of [-1, 1]) {
      const bodySide = side * 1.61;
      const stripeLength = leading ? 18.4 : 22.1;
      train.box(side * 1.57, 1.14, 0, 0.07, 0.2, stripeLength, palette.trainBlue);
      train.box(side * 1.58, 1.0, 0, 0.075, 0.06, stripeLength - 0.2, palette.trainRed);
      const windowCount = leading ? 10 : 11;
      const firstWindow = -(windowCount - 1) * 0.83;
      for (let i = 0; i < windowCount; i++) {
        const z = firstWindow + i * 1.66;
        train.box(bodySide, 2.24, z, 0.04, 0.76, 1.18, palette.trainGlass);
        train.box(bodySide * 1.003, 1.7, z + 0.78, 0.045, 1.72, 0.075, palette.trainBody);
      }
      if (!leading) {
        for (const z of [-11.1, 11.1]) {
          train.box(bodySide * 1.004, 1.83, z, 0.05, 2.05, 0.92, palette.trainBody);
          train.box(bodySide * 1.006, 1.78, z, 0.055, 0.4, 0.035, palette.trainBlue);
        }
      } else {
        for (const z of [-5.0, 5.0]) {
          train.box(bodySide * 1.004, 1.82, z, 0.05, 2.0, 0.95, palette.trainBody);
        }
      }
      for (const offset of [-8.0, -6.0, 6.0, 8.0]) {
        train.cylinderX(side * 1.72, 0.48, offset, 0.43, 0.24, palette.wheel, 14);
        train.cylinderX(side * 1.85, 0.48, offset, 0.17, 0.04, palette.wheelHub, 12);
      }
      for (const offset of [-7.0, 7.0]) {
        train.box(side * 1.51, 0.53, offset, 0.36, 0.28, 3.25, palette.bogie);
      }
    }
    train.box(0, 0.76, 0, 2.7, 0.3, 18.5, palette.underframe);
    train.box(0, 3.12, leading ? 1 : -2, 1.9, 0.32, 2.8, palette.roofEquipment);
    train.box(0, 3.15, leading ? -4.4 : 5.4, 1.6, 0.26, 2.2, palette.roofEquipment);
    if (pantograph) {
      const z = -1.6;
      train.box(0, 3.36, z, 1.1, 0.12, 0.38, palette.pantograph);
      train.quad([-0.52, 3.4, z], [-0.43, 3.4, z], [-0.13, 4.12, z], [-0.22, 4.12, z], palette.pantograph);
      train.quad([0.52, 3.4, z], [0.43, 3.4, z], [0.13, 4.12, z], [0.22, 4.12, z], palette.pantograph);
      train.box(0, 4.13, z, 0.72, 0.07, 0.12, palette.pantograph);
    }
    if (leading) {
      const noseZ = -13.12;
      train.quad([-0.74, 2.08, noseZ], [0.74, 2.08, noseZ], [0.60, 1.62, noseZ], [-0.60, 1.62, noseZ], palette.trainGlass);
      for (const side of [-1, 1]) {
        train.box(side * 0.9, 1.08, -12.95, 0.24, 0.16, 0.06, palette.headlight);
        train.box(side * 0.9, 1.43, -12.86, 0.13, 0.08, 0.06, palette.trainRed);
      }
    }
    if (tail) {
      for (const side of [-1, 1]) {
        train.box(side * 0.9, 1.22, 13.22, 0.18, 0.11, 0.06, palette.trainRed);
      }
    } else {
      train.box(0, 0.57, 13.4, 0.8, 0.3, 0.65, palette.coupler);
    }
    return train.makeMesh(gl);
  }

  for (let car = 0; car < coachCount; car++) {
    cars.push({
      mesh: createCar(car === 0, car === 1 || car === 6, car === coachCount - 1),
      distanceOffset: car * coachSpacing,
    });
  }
  const shadow = new MeshBuilder();
  const trainLength = (coachCount - 1) * coachSpacing + 13.3;
  shadow.shadowEllipse(0, trainLength / 2, 2.8, trainLength / 2 + 9, palette.trainShadow, 48);
  return { cars, shadow: shadow.makeMesh(gl), length: trainLength };
}

let gl;
let program;
let tiles;
let sceneryMesh;
let trainModel;
let stationModel;
let scenePalette;
let attributes;
let uniforms;
let thirdPerson = false;
const fogColor = hexColor("#a8c5c6");
const cameraHeight = 3.15;
const routeStops = [
  { name: "成都东站", distance: 0 },
  { name: "汉中站", distance: 318000 },
  { name: "西安北站", distance: routeLength * 1000 },
];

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
    tilePosition: gl.getUniformLocation(program, "uTilePosition"),
    tileYaw: gl.getUniformLocation(program, "uTileYaw"),
    fogColor: gl.getUniformLocation(program, "uFogColor"),
    light: gl.getUniformLocation(program, "uLightDirection"),
    alpha: gl.getUniformLocation(program, "uAlpha"),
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
    shadow: hexColor("#34473c"),
    stationShadow: hexColor("#27352e"),
    platform: hexColor("#a4aaa2"),
    platformEdge: hexColor("#dbbf75"),
    canopyRoof: hexColor("#7e9892"),
    platformSupport: hexColor("#c1c7bd"),
    stationSupport: hexColor("#bac7c0"),
    bench: hexColor("#526f72"),
    sign: hexColor("#416f69"),
    stationBuilding: hexColor("#d0d2c8"),
    stationRoof: hexColor("#87948d"),
    stationGlass: hexColor("#476b73"),
    stationLight: hexColor("#e4d7a4"),
    trainBody: hexColor("#e7e8e1"),
    trainUnderside: hexColor("#596267"),
    trainRoof: hexColor("#bfc8c3"),
    trainGlass: hexColor("#263b4a"),
    trainBlue: hexColor("#368195"),
    trainRed: hexColor("#ae574c"),
    bogie: hexColor("#41484a"),
    wheel: hexColor("#292e31"),
    wheelHub: hexColor("#929b9b"),
    roofEquipment: hexColor("#697477"),
    pantograph: hexColor("#434d4c"),
    underframe: hexColor("#4c5558"),
    coupler: hexColor("#32383b"),
    headlight: hexColor("#fff0c8"),
    trainShadow: hexColor("#202d2a"),
  };
  scenePalette = colors;
  tiles = Array.from({ length: tileCount }, (_, index) => createTile(gl, index, colors));
  trainModel = createTrain(gl, colors);
  stationModel = createStation(gl, colors);
  const scenery = new MeshBuilder();
  scenery.sphere(-150, 115, -650, 13, colors.sun);
  sceneryMesh = scenery.makeMesh(gl);

  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  gl.depthFunc(gl.LEQUAL);
  gl.disable(gl.CULL_FACE);
  gl.clearColor(...fogColor, 1);
  gl.uniform3f(uniforms.fogColor, ...fogColor);
  gl.uniform3f(uniforms.light, -0.42, 0.84, 0.48);
  gl.uniform1f(uniforms.alpha, 1);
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

function viewMatrix(eye, target) {
  const normalize = (vector) => {
    const length = Math.hypot(...vector) || 1;
    return vector.map((value) => value / length);
  };
  const subtract = (a, b) => a.map((value, index) => value - b[index]);
  const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const forward = normalize(subtract(target, eye));
  const right = normalize(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  return new Float32Array([
    right[0], up[0], -forward[0], 0,
    right[1], up[1], -forward[1], 0,
    right[2], up[2], -forward[2], 0,
    -dot(right, eye), -dot(up, eye), dot(forward, eye), 1,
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

function drawMesh(mesh, position, yaw, alpha = 1) {
  bindMesh(mesh);
  gl.uniform3f(uniforms.tilePosition, position.x, position.y, position.z);
  gl.uniform1f(uniforms.tileYaw, yaw);
  gl.uniform1f(uniforms.alpha, alpha);
  gl.drawArrays(gl.TRIANGLES, 0, mesh.vertexCount);
}

function renderScene(distance, now) {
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
  const fov = thirdPerson ? (width < 720 ? 63 : 58) : (width < 720 ? 72 : 67);
  gl.uniformMatrix4fv(uniforms.projection, false, perspectiveMatrix(fov * Math.PI / 180, width / height, 0.1, 1800));
  const trainPoint = routePoint(distance);
  let eye;
  let target;
  if (thirdPerson) {
    const chasePoint = routePoint(distance - 40);
    const lookPoint = routePoint(distance + 2);
    const sideOffset = -30;
    eye = [
      chasePoint.x + Math.cos(chasePoint.yaw) * sideOffset,
      30 + Math.sin(now * 0.0008) * Math.min(speed / maxSpeed, 1) * 0.04,
      chasePoint.z - Math.sin(chasePoint.yaw) * sideOffset,
    ];
    target = [lookPoint.x, 2.2, lookPoint.z];
  } else {
    eye = [trainPoint.x, cameraHeight + Math.sin(now * 0.0008) * Math.min(speed / maxSpeed, 1) * 0.018, trainPoint.z];
    const lookPoint = routePoint(distance + 120);
    target = [lookPoint.x, 2.7, lookPoint.z];
  }
  gl.uniformMatrix4fv(uniforms.view, false, viewMatrix(eye, target));
  for (const tile of tiles) {
    const point = routePoint(tile.startDistance);
    drawMesh(tile, point, point.yaw);
  }
  for (const stop of routeStops) {
    if (Math.abs(distance - stop.distance) < 1100) {
      const stationPoint = routePoint(stop.distance - stationModel.length / 2);
      drawMesh(stationModel.mesh, stationPoint, stationPoint.yaw);
    }
  }
  drawMesh(sceneryMesh, { x: 0, y: 0, z: 0 }, 0);

  gl.depthMask(false);
  for (const tile of tiles) {
    const point = routePoint(tile.startDistance);
    drawMesh(tile.shadow, point, point.yaw, 0.25);
  }
  for (const stop of routeStops) {
    if (Math.abs(distance - stop.distance) < 1100) {
      const stationPoint = routePoint(stop.distance - stationModel.length / 2);
      drawMesh(stationModel.shadow, stationPoint, stationPoint.yaw, 0.23);
    }
  }
  if (thirdPerson) {
    drawMesh(trainModel.shadow, trainPoint, trainPoint.yaw, 0.42);
    for (const car of trainModel.cars) {
      const carPoint = routePoint(distance - car.distanceOffset);
      drawMesh(car.mesh, carPoint, carPoint.yaw);
    }
  }
  gl.depthMask(true);
  gl.uniform1f(uniforms.alpha, 1);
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
const viewToggle = document.querySelector("#view-toggle");
const viewToggleLabel = document.querySelector("#view-toggle-label");
const viewLabelText = document.querySelector("#view-label-text");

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
  const distanceMeters = distanceKm * 1000;
  const stop = routeStops.find((station) => Math.abs(distanceMeters - station.distance) < 1200);
  const place = stop?.name ?? (distanceKm < 65 ? "成都平原"
    : distanceKm < 155 ? "川北丘陵"
      : distanceKm < 340 ? "秦岭山地"
        : distanceKm < 510 ? "关中平原" : "西安近郊");
  document.querySelector("#current-place").textContent = place;
}

function resetJourney() {
  speed = 0;
  distanceKm = 0;
  power = 0;
  brake = 0;
  arrived = false;
  tiles.forEach((tile, index) => {
    const startDistance = (index - 2) * tileLength;
    const replacement = createTile(gl, tile.index, scenePalette, startDistance);
    gl.deleteBuffer(tile.buffer);
    gl.deleteBuffer(tile.shadow.buffer);
    Object.assign(tile, replacement);
  });
  updateControls();
  updateDisplay();
  setRunning(false);
}

viewToggle.addEventListener("click", () => {
  thirdPerson = !thirdPerson;
  viewToggle.classList.toggle("is-active", thirdPerson);
  viewToggleLabel.textContent = thirdPerson ? "驾驶视角" : "追拍视角";
  viewToggle.setAttribute("aria-label", thirdPerson ? "切换到第一人称驾驶视角" : "切换到第三人称追拍视角");
  viewLabelText.textContent = thirdPerson ? "第三人称 · 追拍视角" : "第一人称 · 驾驶室";
});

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
    distanceKm += distanceMeters / 1000;
    const cameraDistance = distanceKm * 1000;
    for (const tile of tiles) {
      while (tile.startDistance + tileLength < cameraDistance - 300) {
        const nextStart = tile.startDistance + ringLength;
        const replacement = createTile(gl, tile.index, scenePalette, nextStart);
        gl.deleteBuffer(tile.buffer);
        gl.deleteBuffer(tile.shadow.buffer);
        Object.assign(tile, replacement);
      }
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
