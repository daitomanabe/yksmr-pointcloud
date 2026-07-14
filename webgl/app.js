(function () {
  "use strict";

  const DEPTH_WIDTH = 176;
  const DEPTH_HEIGHT = 144;
  const DV_WIDTH = 352;
  const DV_HEIGHT = 288;
  const WORLD_WIDTH = 880;
  const WORLD_HEIGHT = 720;
  const WORLD_X_OFFSET = 200;
  const POINT_COUNT = DEPTH_WIDTH * DEPTH_HEIGHT;
  const DEFAULT_SETTINGS = {
    depthMix: 1,
    tofDepth: 150,
    colorNear: 0,
    colorFar: 5,
    colorGamma: 1,
    colorMix: 1,
    pointSize: 3
  };

  const canvas = document.getElementById("gl");
  const status = document.getElementById("status");
  const controls = {
    depthMix: document.getElementById("depthMix"),
    tofDepth: document.getElementById("tofDepth"),
    colorNear: document.getElementById("colorNear"),
    colorFar: document.getElementById("colorFar"),
    colorGamma: document.getElementById("colorGamma"),
    colorMix: document.getElementById("colorMix"),
    pointSize: document.getElementById("pointSize")
  };
  const outputs = {
    depthMix: document.getElementById("depthMixValue"),
    tofDepth: document.getElementById("tofDepthValue"),
    colorNear: document.getElementById("colorNearValue"),
    colorFar: document.getElementById("colorFarValue"),
    colorGamma: document.getElementById("colorGammaValue"),
    colorMix: document.getElementById("colorMixValue"),
    pointSize: document.getElementById("pointSizeValue")
  };
  const resetButton = document.getElementById("reset");
  const gl = canvas.getContext("webgl", {
    alpha: false,
    antialias: true,
    depth: true,
    powerPreference: "high-performance"
  });

  if (!gl) {
    status.textContent = "WebGL is not available in this browser.";
    return;
  }

  const vertexSource = `
    attribute vec3 aPosition;
    attribute vec3 aColor;

    uniform mat4 uProjection;
    uniform mat4 uView;
    uniform float uPointSize;

    varying vec3 vColor;

    void main() {
      gl_Position = uProjection * uView * vec4(aPosition, 1.0);
      gl_PointSize = uPointSize;
      vColor = aColor;
    }
  `;

  const fragmentSource = `
    precision mediump float;

    varying vec3 vColor;

    void main() {
      vec2 p = gl_PointCoord - vec2(0.5);
      if (dot(p, p) > 0.25) {
        discard;
      }
      gl_FragColor = vec4(vColor, 1.0);
    }
  `;

  const program = createProgram(gl, vertexSource, fragmentSource);
  const locations = {
    position: gl.getAttribLocation(program, "aPosition"),
    color: gl.getAttribLocation(program, "aColor"),
    projection: gl.getUniformLocation(program, "uProjection"),
    view: gl.getUniformLocation(program, "uView"),
    pointSize: gl.getUniformLocation(program, "uPointSize")
  };

  const positionBuffer = gl.createBuffer();
  const colorBuffer = gl.createBuffer();
  const projection = new Float32Array(16);
  const view = new Float32Array(16);
  let depthData = null;
  let dvCamData = null;
  let pointSize = DEFAULT_SETTINGS.pointSize;
  const state = {
    yaw: 0.55,
    pitch: -0.35,
    distance: 1220,
    dragging: false,
    pointerX: 0,
    pointerY: 0,
    lastTime: 0
  };

  gl.clearColor(0, 0, 0, 1);
  gl.enable(gl.DEPTH_TEST);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  Promise.all([
    loadArrayBuffer("./bin/data/depth.bin"),
    loadArrayBuffer("./bin/data/dvCam.rgb")
  ])
    .then(([depthBuffer, dvCamBuffer]) => {
      const depth = new Float32Array(depthBuffer);
      const dvCam = new Uint8Array(dvCamBuffer);

      if (depth.length < POINT_COUNT) {
        throw new Error("depth.bin is shorter than expected");
      }
      if (dvCam.length < DV_WIDTH * DV_HEIGHT * 3) {
        throw new Error("dvCam.rgb is shorter than expected");
      }

      depthData = depth;
      dvCamData = dvCam;
      uploadPointCloud();
      status.textContent = "";
      requestAnimationFrame(draw);
    })
    .catch((error) => {
      status.textContent = error.message;
    });

  function loadArrayBuffer(url) {
    return fetch(url).then((response) => {
      if (!response.ok) {
        throw new Error(url + " could not be loaded");
      }
      return response.arrayBuffer();
    });
  }

  canvas.addEventListener("pointerdown", (event) => {
    state.dragging = true;
    state.pointerX = event.clientX;
    state.pointerY = event.clientY;
    canvas.setPointerCapture(event.pointerId);
  });

  canvas.addEventListener("pointermove", (event) => {
    if (!state.dragging) {
      return;
    }
    const dx = event.clientX - state.pointerX;
    const dy = event.clientY - state.pointerY;
    state.pointerX = event.clientX;
    state.pointerY = event.clientY;
    state.yaw += dx * 0.01;
    state.pitch = clamp(state.pitch + dy * 0.01, -1.35, 1.35);
  });

  canvas.addEventListener("pointerup", (event) => {
    state.dragging = false;
    canvas.releasePointerCapture(event.pointerId);
  });

  canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    state.distance = clamp(state.distance + event.deltaY * 0.8, 520, 2600);
  }, { passive: false });

  Object.keys(controls).forEach((key) => {
    controls[key].addEventListener("input", () => {
      updateControlLabels();
      if (depthData) {
        uploadPointCloud();
      }
    });
  });

  resetButton.addEventListener("click", () => {
    Object.keys(DEFAULT_SETTINGS).forEach((key) => {
      controls[key].value = DEFAULT_SETTINGS[key];
    });
    updateControlLabels();
    if (depthData) {
      uploadPointCloud();
    }
  });

  document.querySelector(".panel").addEventListener("pointerdown", (event) => {
    event.stopPropagation();
  });

  window.addEventListener("resize", resize);
  resize();
  updateControlLabels();

  function uploadPointCloud() {
    const settings = readSettings();
    const positions = new Float32Array(POINT_COUNT * 3);
    const colors = new Float32Array(POINT_COUNT * 3);
    const colorSpan = Math.max(0.001, settings.colorFar - settings.colorNear);
    let k = 0;

    for (let y = 0; y < DEPTH_HEIGHT; y += 1) {
      for (let x = 0; x < DEPTH_WIDTH; x += 1) {
        const i = x + y * DEPTH_WIDTH;
        const pz = depthData[i];
        const mappedDepth = Math.pow(clamp((pz - settings.colorNear) / colorSpan, 0, 1), settings.colorGamma);
        const mapColor = makeDepthColor(mappedDepth);
        const camColor = sampleDvCam(x, y);
        const px = (x / DEPTH_WIDTH) * WORLD_WIDTH + WORLD_X_OFFSET;
        const py = (y / DEPTH_HEIGHT) * WORLD_HEIGHT;

        positions[k] = px - (WORLD_X_OFFSET + WORLD_WIDTH * 0.5);
        positions[k + 1] = (WORLD_HEIGHT * 0.5) - py;
        positions[k + 2] = -pz * settings.tofDepth * settings.depthMix;

        colors[k] = mix(camColor[0], mapColor[0], settings.colorMix);
        colors[k + 1] = mix(camColor[1], mapColor[1], settings.colorMix);
        colors[k + 2] = mix(camColor[2], mapColor[2], settings.colorMix);
        k += 3;
      }
    }

    pointSize = settings.pointSize;

    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);

    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, colors, gl.STATIC_DRAW);
  }

  function draw(time) {
    const dt = Math.min((time - state.lastTime) / 1000 || 0, 0.05);
    state.lastTime = time;

    if (!state.dragging) {
      state.yaw += dt * 0.18;
    }

    resize();
    perspective(projection, Math.PI / 4, canvas.width / canvas.height, 1, 6000);
    composeView(view, state.pitch, state.yaw, state.distance);

    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.uniformMatrix4fv(locations.projection, false, projection);
    gl.uniformMatrix4fv(locations.view, false, view);
    gl.uniform1f(locations.pointSize, Math.max(1, Math.min(12, window.devicePixelRatio * pointSize)));

    gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
    gl.enableVertexAttribArray(locations.position);
    gl.vertexAttribPointer(locations.position, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, colorBuffer);
    gl.enableVertexAttribArray(locations.color);
    gl.vertexAttribPointer(locations.color, 3, gl.FLOAT, false, 0, 0);

    gl.drawArrays(gl.POINTS, 0, POINT_COUNT);
    requestAnimationFrame(draw);
  }

  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const height = Math.max(1, Math.floor(canvas.clientHeight * dpr));

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.viewport(0, 0, width, height);
    }
  }

  function createProgram(context, vertexText, fragmentText) {
    const vertexShader = createShader(context, context.VERTEX_SHADER, vertexText);
    const fragmentShader = createShader(context, context.FRAGMENT_SHADER, fragmentText);
    const linkedProgram = context.createProgram();

    context.attachShader(linkedProgram, vertexShader);
    context.attachShader(linkedProgram, fragmentShader);
    context.linkProgram(linkedProgram);

    if (!context.getProgramParameter(linkedProgram, context.LINK_STATUS)) {
      throw new Error(context.getProgramInfoLog(linkedProgram) || "WebGL program link failed");
    }

    return linkedProgram;
  }

  function createShader(context, type, source) {
    const shader = context.createShader(type);
    context.shaderSource(shader, source);
    context.compileShader(shader);

    if (!context.getShaderParameter(shader, context.COMPILE_STATUS)) {
      throw new Error(context.getShaderInfoLog(shader) || "WebGL shader compile failed");
    }

    return shader;
  }

  function composeView(out, pitch, yaw, distance) {
    const cp = Math.cos(pitch);
    const sp = Math.sin(pitch);
    const cy = Math.cos(yaw);
    const sy = Math.sin(yaw);

    out[0] = cy;
    out[1] = sp * sy;
    out[2] = -cp * sy;
    out[3] = 0;
    out[4] = 0;
    out[5] = cp;
    out[6] = sp;
    out[7] = 0;
    out[8] = sy;
    out[9] = -sp * cy;
    out[10] = cp * cy;
    out[11] = 0;
    out[12] = 0;
    out[13] = 0;
    out[14] = -distance;
    out[15] = 1;
  }

  function perspective(out, fovy, aspect, near, far) {
    const f = 1 / Math.tan(fovy / 2);
    const nf = 1 / (near - far);

    out[0] = f / aspect;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    out[4] = 0;
    out[5] = f;
    out[6] = 0;
    out[7] = 0;
    out[8] = 0;
    out[9] = 0;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[12] = 0;
    out[13] = 0;
    out[14] = (2 * far * near) * nf;
    out[15] = 0;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function readSettings() {
    const settings = {};

    Object.keys(controls).forEach((key) => {
      settings[key] = Number(controls[key].value);
    });

    if (settings.colorFar <= settings.colorNear) {
      settings.colorFar = settings.colorNear + 0.001;
    }

    return settings;
  }

  function updateControlLabels() {
    const settings = readSettings();

    outputs.depthMix.textContent = settings.depthMix.toFixed(2);
    outputs.tofDepth.textContent = Math.round(settings.tofDepth).toString();
    outputs.colorNear.textContent = settings.colorNear.toFixed(2);
    outputs.colorFar.textContent = settings.colorFar.toFixed(2);
    outputs.colorGamma.textContent = settings.colorGamma.toFixed(2);
    outputs.colorMix.textContent = settings.colorMix < 0.5
      ? "cam " + Math.round((1 - settings.colorMix) * 100) + "%"
      : "map " + Math.round(settings.colorMix * 100) + "%";
    outputs.pointSize.textContent = settings.pointSize.toFixed(1);
  }

  function sampleDvCam(depthX, depthY) {
    const dvX = Math.min(DV_WIDTH - 1, depthX * 2);
    const dvY = Math.min(DV_HEIGHT - 1, depthY * 2);
    const i = (dvX + dvY * DV_WIDTH) * 3;

    return [
      dvCamData[i] / 255,
      dvCamData[i + 1] / 255,
      dvCamData[i + 2] / 255
    ];
  }

  function makeDepthColor(t) {
    const cold = [0.14, 0.82, 1];
    const mid = [0.42, 0.48, 1];
    const hot = [1, 0.22, 0.92];

    if (t < 0.5) {
      const p = t / 0.5;
      return [
        mix(cold[0], mid[0], p),
        mix(cold[1], mid[1], p),
        mix(cold[2], mid[2], p)
      ];
    }

    const p = (t - 0.5) / 0.5;
    return [
      mix(mid[0], hot[0], p),
      mix(mid[1], hot[1], p),
      mix(mid[2], hot[2], p)
    ];
  }

  function mix(a, b, t) {
    return a + (b - a) * t;
  }
}());
