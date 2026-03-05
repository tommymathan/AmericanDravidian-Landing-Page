/* ========================================
   AMERICAN DRAVIDIAN — Radio Receiver Controller
   Skeuomorphic knob navigation + oscilloscope
   ======================================== */

const FREQUENCIES = [140.85, 141.12, 141.80, 142.00, 142.96];
const DETENT_ANGLES = [-135, -67.5, 0, 67.5, 135];
const DETENT_THRESHOLD = 20; // degrees from detent to count as "locked"
let currentFreq = 0;
let isTransitioning = false;
let knobAngle = DETENT_ANGLES[0];
let isScanning = false; // true when between stations

// --- DOM refs ---
const freqNumber = document.getElementById('freq-number');
const staticNoise = document.getElementById('static-noise');
const codecContent = document.getElementById('codec-content');
const pages = document.querySelectorAll('.codec-page');
const dialMarks = document.querySelectorAll('.dial-mark');
const dialNeedle = document.getElementById('dial-needle');
const tuneKnob = document.getElementById('tune-knob');
const volumeKnob = document.getElementById('volume-knob');
const statusLed = document.querySelector('#status-led .led');
const signalBars = document.getElementById('signal-bars');
const oscCanvas = document.getElementById('oscilloscope');
const oscCtx = oscCanvas.getContext('2d');

// --- Oscilloscope ---
let oscAnimId = null;

function resizeOscCanvas() {
  const parent = oscCanvas.parentElement;
  oscCanvas.width = parent.clientWidth;
  oscCanvas.height = parent.clientHeight;
}

function startOscilloscope() {
  if (oscAnimId) return;
  resizeOscCanvas();
  oscCanvas.classList.add('active');
  codecContent.style.opacity = '0';

  function drawFrame() {
    const w = oscCanvas.width;
    const h = oscCanvas.height;
    const cx = h / 2;

    // Dark background with slight green tint
    oscCtx.fillStyle = 'rgba(0, 6, 0, 0.92)';
    oscCtx.fillRect(0, 0, w, h);

    // Draw grid lines (subtle)
    oscCtx.strokeStyle = 'rgba(40, 80, 40, 0.15)';
    oscCtx.lineWidth = 0.5;
    for (let y = 0; y < h; y += 30) {
      oscCtx.beginPath();
      oscCtx.moveTo(0, y);
      oscCtx.lineTo(w, y);
      oscCtx.stroke();
    }
    for (let x = 0; x < w; x += 30) {
      oscCtx.beginPath();
      oscCtx.moveTo(x, 0);
      oscCtx.lineTo(x, h);
      oscCtx.stroke();
    }

    // Main waveform — jagged noise
    oscCtx.strokeStyle = '#50ff50';
    oscCtx.lineWidth = 2;
    oscCtx.shadowColor = '#40ff40';
    oscCtx.shadowBlur = 8;
    oscCtx.beginPath();
    for (let x = 0; x < w; x += 2) {
      const noise = (Math.random() - 0.5) * h * 0.7;
      const wave = Math.sin(x * 0.02 + performance.now() * 0.005) * 30;
      const y = cx + noise * 0.3 + wave;
      if (x === 0) oscCtx.moveTo(x, y);
      else oscCtx.lineTo(x, y);
    }
    oscCtx.stroke();
    oscCtx.shadowBlur = 0;

    // Secondary waveform — dimmer, offset
    oscCtx.strokeStyle = 'rgba(60, 180, 60, 0.3)';
    oscCtx.lineWidth = 1;
    oscCtx.beginPath();
    for (let x = 0; x < w; x += 3) {
      const noise = (Math.random() - 0.5) * h * 0.5;
      const wave = Math.cos(x * 0.015 + performance.now() * 0.003) * 20;
      const y = cx + noise * 0.4 + wave + 15;
      if (x === 0) oscCtx.moveTo(x, y);
      else oscCtx.lineTo(x, y);
    }
    oscCtx.stroke();

    // Third trace — fast flicker line
    oscCtx.strokeStyle = 'rgba(100, 255, 100, 0.15)';
    oscCtx.lineWidth = 1;
    oscCtx.beginPath();
    for (let x = 0; x < w; x += 4) {
      const y = cx + (Math.random() - 0.5) * h * 0.9;
      if (x === 0) oscCtx.moveTo(x, y);
      else oscCtx.lineTo(x, y);
    }
    oscCtx.stroke();

    // Horizontal center line (faint reference)
    oscCtx.strokeStyle = 'rgba(80, 160, 80, 0.1)';
    oscCtx.lineWidth = 1;
    oscCtx.beginPath();
    oscCtx.moveTo(0, cx);
    oscCtx.lineTo(w, cx);
    oscCtx.stroke();

    // Noise text overlay
    if (Math.random() > 0.85) {
      oscCtx.fillStyle = 'rgba(60, 160, 60, 0.3)';
      oscCtx.font = '12px "Share Tech Mono", monospace';
      const noiseTexts = ['NO SIGNAL', 'SCANNING...', '----.--', 'STATIC', 'SEARCHING'];
      const text = noiseTexts[Math.floor(Math.random() * noiseTexts.length)];
      oscCtx.fillText(text, Math.random() * (w - 100), Math.random() * h);
    }

    oscAnimId = requestAnimationFrame(drawFrame);
  }
  drawFrame();
}

function stopOscilloscope() {
  if (oscAnimId) {
    cancelAnimationFrame(oscAnimId);
    oscAnimId = null;
  }
  oscCanvas.classList.remove('active');
  codecContent.style.opacity = '1';
}

// --- Initialize ---
function init() {
  updateDialNeedle();
  updateDialHighlight();
  initTuneKnob();
  initVolumeKnob();

  // Click dial marks directly
  dialMarks.forEach(mark => {
    mark.addEventListener('click', () => {
      const target = parseInt(mark.dataset.freq);
      if (target !== currentFreq && !isTransitioning) {
        goToFreq(target);
      }
    });
  });

  // Keyboard navigation
  document.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      changeFreq(-1);
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      changeFreq(1);
    }
  });

  // Touch swipe support
  let touchStartX = 0;
  let touchStartY = 0;
  document.addEventListener('touchstart', (e) => {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }, { passive: true });

  document.addEventListener('touchend', (e) => {
    const dx = e.changedTouches[0].clientX - touchStartX;
    const dy = e.changedTouches[0].clientY - touchStartY;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) changeFreq(1);
      else changeFreq(-1);
    }
  }, { passive: true });

  // Scroll wheel on radio body — freeform knob rotation
  document.querySelector('.radio').addEventListener('wheel', (e) => {
    const content = codecContent;
    const atTop = content.scrollTop === 0;
    const atBottom = content.scrollTop + content.clientHeight >= content.scrollHeight - 2;

    if ((e.deltaY > 0 && atBottom) || (e.deltaY < 0 && atTop)) {
      e.preventDefault();
      const step = e.deltaY > 0 ? 8 : -8;
      knobAngle = Math.max(-160, Math.min(160, knobAngle + step));
      tuneKnob.style.transform = `rotate(${knobAngle}deg)`;

      const needlePct = 10 + ((knobAngle + 135) / 270) * 80;
      dialNeedle.style.left = Math.max(5, Math.min(95, needlePct)) + '%';

      const nearest = findNearestDetent(knobAngle);
      const distToDetent = Math.abs(knobAngle - DETENT_ANGLES[nearest]);

      if (distToDetent > DETENT_THRESHOLD) {
        if (!isScanning) {
          isScanning = true;
          startOscilloscope();
          statusLed.classList.add('searching');
          randomizeSignalBars();
        }
        freqNumber.textContent = interpolateFrequency(knobAngle).toFixed(2);
      } else {
        if (isScanning) {
          isScanning = false;
          stopOscilloscope();
          statusLed.classList.remove('searching');
          settleSignalBars();
        }
        knobAngle = DETENT_ANGLES[nearest];
        tuneKnob.style.transition = 'transform 0.15s ease-out';
        tuneKnob.style.transform = `rotate(${knobAngle}deg)`;
        setTimeout(() => { tuneKnob.style.transition = ''; }, 150);

        if (nearest !== currentFreq) {
          switchPage(nearest);
        }
        freqNumber.textContent = FREQUENCIES[nearest].toFixed(2);
        updateDialNeedle();
        updateDialHighlight();
      }
    }
  }, { passive: false });

  // Scroll wheel on tune knob — freeform rotation
  tuneKnob.addEventListener('wheel', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const step = e.deltaY > 0 ? 8 : -8;
    knobAngle = Math.max(-160, Math.min(160, knobAngle + step));
    tuneKnob.style.transform = `rotate(${knobAngle}deg)`;

    // Update dial needle
    const needlePct = 10 + ((knobAngle + 135) / 270) * 80;
    dialNeedle.style.left = Math.max(5, Math.min(95, needlePct)) + '%';

    // Check proximity to station
    const nearest = findNearestDetent(knobAngle);
    const distToDetent = Math.abs(knobAngle - DETENT_ANGLES[nearest]);

    if (distToDetent > DETENT_THRESHOLD) {
      if (!isScanning) {
        isScanning = true;
        startOscilloscope();
        statusLed.classList.add('searching');
        randomizeSignalBars();
      }
      freqNumber.textContent = interpolateFrequency(knobAngle).toFixed(2);
    } else {
      if (isScanning) {
        isScanning = false;
        stopOscilloscope();
        statusLed.classList.remove('searching');
        settleSignalBars();
      }
      // Snap to station
      knobAngle = DETENT_ANGLES[nearest];
      tuneKnob.style.transition = 'transform 0.15s ease-out';
      tuneKnob.style.transform = `rotate(${knobAngle}deg)`;
      setTimeout(() => { tuneKnob.style.transition = ''; }, 150);

      if (nearest !== currentFreq) {
        switchPage(nearest);
      }
      freqNumber.textContent = FREQUENCIES[nearest].toFixed(2);
      updateDialNeedle();
      updateDialHighlight();
    }
  }, { passive: false });

  // Resize oscilloscope canvas when window resizes
  window.addEventListener('resize', resizeOscCanvas);
}

// --- Tune Knob Interaction ---
function initTuneKnob() {
  let isDragging = false;
  let lastAngle = 0;

  function getAngleFromEvent(e, rect) {
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI);
  }

  function onStart(e) {
    e.preventDefault();
    isDragging = true;
    tuneKnob.style.cursor = 'grabbing';
    const rect = tuneKnob.getBoundingClientRect();
    lastAngle = getAngleFromEvent(e, rect);
  }

  function onMove(e) {
    if (!isDragging) return;
    const rect = tuneKnob.getBoundingClientRect();
    const angle = getAngleFromEvent(e, rect);
    let delta = angle - lastAngle;

    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;

    knobAngle += delta;
    knobAngle = Math.max(-160, Math.min(160, knobAngle));
    lastAngle = angle;

    tuneKnob.style.transform = `rotate(${knobAngle}deg)`;

    // Update dial needle continuously during drag
    const needlePct = 10 + ((knobAngle + 135) / 270) * 80;
    dialNeedle.style.left = Math.max(5, Math.min(95, needlePct)) + '%';

    // Check distance to nearest detent
    const nearest = findNearestDetent(knobAngle);
    const distToDetent = Math.abs(knobAngle - DETENT_ANGLES[nearest]);

    if (distToDetent > DETENT_THRESHOLD) {
      // Between stations — show oscilloscope
      if (!isScanning) {
        isScanning = true;
        startOscilloscope();
        statusLed.classList.add('searching');
        randomizeSignalBars();
      }
      // Show interpolated frequency in readout
      const interpFreq = interpolateFrequency(knobAngle);
      freqNumber.textContent = interpFreq.toFixed(2);
    } else {
      // Near a station — hide oscilloscope, show content
      if (isScanning) {
        isScanning = false;
        stopOscilloscope();
        statusLed.classList.remove('searching');
        settleSignalBars();
      }
      // Switch to nearest station if different
      if (nearest !== currentFreq && !isTransitioning) {
        switchPage(nearest);
      }
      freqNumber.textContent = FREQUENCIES[nearest].toFixed(2);
    }
  }

  function onEnd() {
    if (!isDragging) return;
    isDragging = false;
    tuneKnob.style.cursor = 'grab';

    // Check if we're close enough to a station to snap
    const nearest = findNearestDetent(knobAngle);
    const distToDetent = Math.abs(knobAngle - DETENT_ANGLES[nearest]);

    if (distToDetent <= DETENT_THRESHOLD) {
      // Close to a station — snap to it
      knobAngle = DETENT_ANGLES[nearest];
      tuneKnob.style.transition = 'transform 0.15s ease-out';
      tuneKnob.style.transform = `rotate(${knobAngle}deg)`;
      setTimeout(() => { tuneKnob.style.transition = ''; }, 150);

      if (isScanning) {
        isScanning = false;
        stopOscilloscope();
        statusLed.classList.remove('searching');
        settleSignalBars();
      }
      if (nearest !== currentFreq) {
        switchPage(nearest);
      }
      freqNumber.textContent = FREQUENCIES[nearest].toFixed(2);
      updateDialNeedle();
      updateDialHighlight();
    }
    // Otherwise: stay where released — keep oscilloscope running, stay freeform
  }

  tuneKnob.addEventListener('mousedown', onStart);
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onEnd);
  tuneKnob.addEventListener('touchstart', onStart, { passive: false });
  document.addEventListener('touchmove', onMove, { passive: true });
  document.addEventListener('touchend', onEnd);
}

// Interpolate frequency based on knob angle
function interpolateFrequency(angle) {
  // Map angle from [-135, 135] to [140.85, 142.96]
  const t = (angle + 135) / 270; // 0 to 1
  return 140.85 + t * (142.96 - 140.85);
}

function findNearestDetent(angle) {
  let minDist = Infinity;
  let nearest = 0;
  DETENT_ANGLES.forEach((detent, i) => {
    const dist = Math.abs(angle - detent);
    if (dist < minDist) {
      minDist = dist;
      nearest = i;
    }
  });
  return nearest;
}

// Switch page instantly (no transition animation)
function switchPage(target) {
  pages[currentFreq].classList.remove('active');
  currentFreq = target;
  pages[currentFreq].classList.add('active');
  updateDialHighlight();
  codecContent.scrollTop = 0;
}

// --- Volume Knob (decorative) ---
function initVolumeKnob() {
  let isDragging = false;
  let lastAngle = 0;
  let volAngle = -90;
  volumeKnob.style.transform = `rotate(${volAngle}deg)`;

  function getAngle(e) {
    const rect = volumeKnob.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return Math.atan2(clientY - cy, clientX - cx) * (180 / Math.PI);
  }

  function onStart(e) {
    e.preventDefault();
    isDragging = true;
    lastAngle = getAngle(e);
  }

  function onMove(e) {
    if (!isDragging) return;
    const angle = getAngle(e);
    let delta = angle - lastAngle;
    if (delta > 180) delta -= 360;
    if (delta < -180) delta += 360;
    volAngle += delta;
    volAngle = Math.max(-150, Math.min(150, volAngle));
    lastAngle = angle;
    volumeKnob.style.transform = `rotate(${volAngle}deg)`;
  }

  function onEnd() {
    isDragging = false;
  }

  volumeKnob.addEventListener('mousedown', onStart);
  document.addEventListener('mousemove', onMove);
  document.addEventListener('mouseup', onEnd);
  volumeKnob.addEventListener('touchstart', onStart, { passive: false });
  document.addEventListener('touchmove', onMove, { passive: true });
  document.addEventListener('touchend', onEnd);
}

// --- Change frequency by delta (keyboard/scroll) ---
function changeFreq(delta) {
  if (isTransitioning) return;
  const next = currentFreq + delta;
  if (next < 0 || next >= FREQUENCIES.length) return;
  goToFreq(next);
}

// --- Go to specific frequency (with transition animation) ---
function goToFreq(target) {
  if (isTransitioning || target === currentFreq) return;
  isTransitioning = true;

  // Show oscilloscope during transition
  statusLed.classList.add('searching');
  staticNoise.classList.add('active');
  startOscilloscope();
  randomizeSignalBars();

  // Animate frequency number
  animateFreqNumber(FREQUENCIES[currentFreq], FREQUENCIES[target], 400);

  // Animate knob to target detent
  knobAngle = DETENT_ANGLES[target];
  tuneKnob.style.transition = 'transform 0.3s ease-out';
  tuneKnob.style.transform = `rotate(${knobAngle}deg)`;
  setTimeout(() => { tuneKnob.style.transition = ''; }, 300);

  // Switch page and clear oscilloscope
  setTimeout(() => {
    stopOscilloscope();
    pages[currentFreq].classList.remove('active');
    currentFreq = target;
    pages[currentFreq].classList.add('active');
    updateDialNeedle();
    updateDialHighlight();
    codecContent.scrollTop = 0;
    settleSignalBars();
    statusLed.classList.remove('searching');
  }, 300);

  // Remove static
  setTimeout(() => {
    staticNoise.classList.remove('active');
    isTransitioning = false;
  }, 450);
}

// --- Animate frequency number ---
function animateFreqNumber(from, to, duration) {
  const startTime = performance.now();

  function update(time) {
    const elapsed = time - startTime;
    const progress = Math.min(elapsed / duration, 1);

    if (progress < 1) {
      if (progress < 0.7) {
        const random = (100 + Math.random() * 50).toFixed(2);
        freqNumber.textContent = random;
      } else {
        freqNumber.textContent = to.toFixed(2);
      }
      requestAnimationFrame(update);
    } else {
      freqNumber.textContent = to.toFixed(2);
    }
  }
  requestAnimationFrame(update);
}

// --- Signal bars ---
function randomizeSignalBars() {
  const bars = signalBars.querySelectorAll('span');
  bars.forEach(bar => {
    bar.style.height = (2 + Math.random() * 14) + 'px';
    bar.style.opacity = 0.3 + Math.random() * 0.7;
  });
}

function settleSignalBars() {
  const bars = signalBars.querySelectorAll('span');
  const heights = [3, 5, 6, 8, 9, 11, 12, 13, 14, 16];
  bars.forEach((bar, i) => {
    bar.style.height = heights[i] + 'px';
    bar.style.opacity = '0.7';
  });
}

// --- Dial needle ---
function updateDialNeedle() {
  const pct = 10 + (currentFreq / (FREQUENCIES.length - 1)) * 80;
  dialNeedle.style.left = pct + '%';
}

// --- Dial highlight ---
function updateDialHighlight() {
  dialMarks.forEach((mark, i) => {
    mark.classList.toggle('active', i === currentFreq);
  });
}

// --- Start ---
init();
tuneKnob.style.transform = `rotate(${DETENT_ANGLES[0]}deg)`;


/* ========================================
   THREE.JS — 3D Wireframe Head Background
   ======================================== */

(function initBackground() {
  const canvas = document.getElementById('bg-canvas');
  if (!canvas || typeof THREE === 'undefined') return;

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x000000, 0.004);

  const camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 1, 1000);
  camera.position.z = 200;

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

  // Floating particles
  const spread = 500;
  const particleGeo = new THREE.BufferGeometry();
  const particleCount = 200;
  const positions = new Float32Array(particleCount * 3);
  for (let i = 0; i < particleCount * 3; i += 3) {
    positions[i] = (Math.random() - 0.5) * spread;
    positions[i + 1] = (Math.random() - 0.5) * spread * 0.6;
    positions[i + 2] = (Math.random() - 0.5) * spread;
  }
  particleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const particleMat = new THREE.PointsMaterial({
    color: 0x3a6a3a,
    size: 1.5,
    transparent: true,
    opacity: 0.3,
    sizeAttenuation: true,
  });
  const particles = new THREE.Points(particleGeo, particleMat);
  scene.add(particles);

  // 3D Head Model
  const headGroup = new THREE.Group();
  headGroup.position.set(0, -20, 50);
  scene.add(headGroup);

  const loader = new THREE.GLTFLoader();
  loader.load(
    'https://threejs.org/examples/models/gltf/LeePerrySmith/LeePerrySmith.glb',
    (gltf) => {
      const headMesh = gltf.scene.children[0];
      const geo = headMesh.geometry;
      geo.computeVertexNormals();
      const headScale = 80;

      const wireMat = new THREE.MeshBasicMaterial({
        color: 0x40c040, wireframe: true, transparent: true, opacity: 0.25,
      });
      const wireHead = new THREE.Mesh(geo, wireMat);
      wireHead.scale.setScalar(headScale);
      headGroup.add(wireHead);

      const glowMat = new THREE.MeshBasicMaterial({
        color: 0x1a6a1a, transparent: true, opacity: 0.08, side: THREE.FrontSide,
      });
      const glowHead = new THREE.Mesh(geo, glowMat);
      glowHead.scale.setScalar(headScale);
      headGroup.add(glowHead);

      const edgeMat = new THREE.MeshBasicMaterial({
        color: 0x2aaa2a, wireframe: true, transparent: true, opacity: 0.08,
      });
      const edgeHead = new THREE.Mesh(geo, edgeMat);
      edgeHead.scale.setScalar(headScale * 1.005);
      headGroup.add(edgeHead);

      const eyeGeo = new THREE.SphereGeometry(0.012, 6, 6);
      const eyeMat = new THREE.MeshBasicMaterial({
        color: 0x80ff80, transparent: true, opacity: 0.7,
      });
      const leftEye = new THREE.Mesh(eyeGeo, eyeMat);
      leftEye.position.set(-0.32, 0.38, 0.78);
      wireHead.add(leftEye);
      const rightEye = new THREE.Mesh(eyeGeo, eyeMat);
      rightEye.position.set(0.32, 0.38, 0.78);
      wireHead.add(rightEye);
    },
    undefined,
    (err) => {
      console.log('Head model failed, using fallback');
      const fallbackGeo = new THREE.IcosahedronGeometry(70, 3);
      const fallbackMat = new THREE.MeshBasicMaterial({
        color: 0x40a040, wireframe: true, transparent: true, opacity: 0.15,
      });
      const fallback = new THREE.Mesh(fallbackGeo, fallbackMat);
      fallback.scale.set(1, 1.3, 0.9);
      headGroup.add(fallback);
    }
  );

  function animate() {
    requestAnimationFrame(animate);
    headGroup.rotation.y += 0.002;
    const headTime = performance.now() * 0.001;
    headGroup.scale.setScalar(1 + Math.sin(headTime * 0.5) * 0.008);
    headGroup.rotation.x = Math.sin(headTime * 0.3) * 0.03;
    particles.rotation.y += 0.0002;
    const time = performance.now() * 0.0003;
    camera.position.x = Math.sin(time) * 8;
    camera.position.y = Math.cos(time * 0.7) * 5;
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
  }
  animate();

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
})();
