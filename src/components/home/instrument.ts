import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { buildMechanism } from "./mechanism";

export function createInstrument(canvas: HTMLCanvasElement, initial: number) {
  const renderer = new T.WebGLRenderer({canvas, alpha:true, antialias:true, powerPreference:"low-power"});
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-3.78,3.78,2.953,-2.953,.1,40);
  const lighting = new T.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = lighting.fromScene(room,.04,.1,50,{size:64});
  room.dispose();
  lighting.dispose();
  scene.environment = env.texture;
  scene.environmentIntensity = .82;
  const key = new T.DirectionalLight(0xfff3db,2.35);
  key.position.set(-4,9,5);
  key.castShadow = true;
  key.shadow.mapSize.set(1024,1024);
  Object.assign(key.shadow.camera,{left:-4,right:4,top:4,bottom:-4,near:1,far:20});
  key.shadow.normalBias = .018;
  key.shadow.bias = -.00024;
  key.shadow.radius = 3;
  const rim = new T.DirectionalLight(0xffe2af,1.5);
  rim.position.set(3,4,-5);
  // A feathered contact shadow grounds the instrument without hard cutoffs
  // on the transparent canvas. The light still casts shadows on the housing.
  const pad = document.createElement("canvas");
  pad.width = 512;
  pad.height = 384;
  const pen = pad.getContext("2d")!;
  pen.fillStyle = "#152016";
  for (const blur of [24, 9]) {
    pen.filter = `blur(${blur}px)`;
    pen.globalAlpha = .33;
    pen.beginPath();
    pen.roundRect(68,60,390,264,20);
    pen.fill();
  }
  const contact = new T.CanvasTexture(pad);
  const ground = new T.Mesh(new T.PlaneGeometry(6.7,5.025),new T.MeshBasicMaterial({map:contact,transparent:true,depthWrite:false}));
  ground.rotation.x = -Math.PI/2;
  ground.position.y = -.66;
  const {body,knob,large,small,display,scope,label} = buildMechanism();
  scene.add(body, key, rim, ground, new T.HemisphereLight(0xfffefa,0xd5e0ce,.58));

  let mode = initial;
  let frame = 0;
  let visible = true;
  let last = 0;
  let elapsed = 0;
  let lastPaint = -1;
  let x = 0, y = 0, aimX = 0, aimY = 0;
  const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const host = canvas.closest("section") ?? canvas;
  function animate(now: number) {
    frame = 0;
    if (visible && !motion.matches && !document.hidden) frame = requestAnimationFrame(animate);
    if (last && now - last < 32 && frame) return;
    const dt = Math.min(.06,(now-last)*.001);
    last = now;
    const still = motion.matches;
    if (!still) elapsed += dt;
    const ease = still ? 1 : 1 - Math.exp(-dt * 7);
    x += ((still ? 0 : aimX) - x) * ease;
    y += ((still ? 0 : aimY) - y) * ease;
    const azimuth = .407 + x * .34;
    const pitch = .817 - y * .24;
    camera.position.setFromSphericalCoords(12,Math.PI/2-pitch,azimuth);
    camera.lookAt(.105,.055,0);
    knob.rotation.y += ((1-mode)*1.225 - knob.rotation.y) * ease;
    large.rotation.y = elapsed*.29;
    small.rotation.y = .13-large.rotation.y*20/14;
    if (elapsed-lastPaint > .049 || still) {
      scope.paint(mode,elapsed);
      display.needsUpdate = true;
      lastPaint = elapsed;
    }
    renderer.render(scene,camera);
  }
  function refresh() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (!visible || document.hidden) return;
    last = 0;
    animate(performance.now());
  }
  function resize() {
    const width = Math.min(1300,Math.round(canvas.clientWidth*Math.min(2, window.devicePixelRatio)));
    if (!width) return;
    renderer.setSize(width,Math.round(width/1.28),false);
    refresh();
  }
  function point(event: PointerEvent) {
    if (motion.matches || event.pointerType === "touch") return;
    const rect = host.getBoundingClientRect();
    aimX = (event.clientX - rect.left) / rect.width - .5;
    aimY = (event.clientY - rect.top) / rect.height - .5;
  }
  function reset() { aimX = aimY = 0; }
  const size = new ResizeObserver(resize);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    refresh();
  });
  resize();
  size.observe(canvas);
  visibility.observe(canvas);
  host.addEventListener("pointermove",point);
  host.addEventListener("pointerleave",reset);
  document.addEventListener("visibilitychange",refresh);
  motion.addEventListener("change",refresh);

  return {
    select(next: number) {
      mode = next;
      lastPaint = -1;
      refresh();
    },
    dispose() {
      cancelAnimationFrame(frame);
      size.disconnect();
      visibility.disconnect();
      host.removeEventListener("pointermove",point);
      host.removeEventListener("pointerleave",reset);
      document.removeEventListener("visibilitychange",refresh);
      motion.removeEventListener("change",refresh);
      scene.traverse(object => {
        if (object instanceof T.Mesh) {
          object.geometry.dispose();
          object.material.dispose();
        }
      });
      key.shadow.dispose();
      display.dispose();
      contact.dispose();
      label.dispose();
      env.dispose();
      renderer.dispose();
    },
  };
}
