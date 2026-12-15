// Only the phosphor display is drawn on a canvas. Its glass, dial and housing
// are independent solids so the bezel can occlude the display at an angle.
export function makeScope() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d")!;
  ctx.translate(256, 256);
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 255);
  glow.addColorStop(0, "#28412b");
  glow.addColorStop(.8, "#102219");
  glow.addColorStop(1, "#030a08");
  const lime = "#c3ff52";
  const tau = 2 * Math.PI;
  function ring(r: number, y = 0, x = 0, ry = r) {
    ctx.beginPath();
    ctx.ellipse(x, y, r, ry, 0, 0, tau);
    ctx.stroke();
  }

  function paint(mode: number, seconds: number) {
    ctx.fillStyle = glow;
    ctx.fillRect(-256, -256, 512, 512);
    ctx.strokeStyle = "#a7ed7030";
    ctx.lineWidth = 1;
    for (let i = -180; i <= 180; i += 30) {
      const end = Math.sqrt(203 ** 2 - i ** 2);
      ctx.beginPath();
      ctx.moveTo(-end, i); ctx.lineTo(end, i);
      ctx.moveTo(i, -end); ctx.lineTo(i, end);
      ctx.stroke();
    }
    ctx.strokeStyle = "#adff83a8";
    ctx.fillStyle = lime;
    ring(204);
    ring(231);
    ctx.save();
    for (let i = 0; i < 120; i++) {
      ctx.rotate(tau / 120);
      ctx.fillRect(-1, 225, 2, i % 5 ? -6 : -15);
    }
    ctx.restore();
    ctx.save();
    ctx.strokeStyle = "#a4ed75a0";
    ctx.lineWidth = 1.5;
    if (mode === 0) {
      for (const r of [51,102,153]) ring(r);
      const a = seconds * 1.25 - .7;
      const beam = ctx.createConicGradient(a, 0, 0);
      beam.addColorStop(0, "#a8ff2000");
      beam.addColorStop(.76, "#a8ff2000");
      beam.addColorStop(.995, "#a8ff2077");
      beam.addColorStop(1, lime);
      ctx.beginPath();
      ctx.arc(0, 0, 202, 0, tau);
      ctx.fillStyle = beam;
      ctx.fill();
      ctx.fillStyle = lime;
      ctx.strokeStyle = lime;
      ctx.shadowColor = "#a4ff17";
      ctx.shadowBlur = 10;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(a) * 203, Math.sin(a) * 203);
      ctx.stroke();
      for (const [x,y] of [[-120,39],[42,-114],[-45,-80],[84,78],[128,-26],[-32,75],[0,0]]) {
        const t = ((a - Math.atan2(y, x) + tau * 2) % tau) / tau;
        ctx.beginPath();
        ctx.arc(x, y, 6, 0, tau);
        ctx.fill();
        ctx.globalAlpha = (1 - t) ** 3;
        ring(11 + t * 48, y, x);
        ctx.globalAlpha = 1;
      }
    } else if (mode === 1) {
      ctx.rotate(.32);
      ctx.strokeStyle = lime;
      ctx.lineWidth = 2;
      ring(147);
      for (let i = 0; i < 7; i++) ring(147 * Math.abs(Math.sin(i * Math.PI / 7 + seconds * .45)), 0, 0, 147);
      for (const y of [-120,-84,-44,0,44,84,120]) ring(Math.sqrt(147 ** 2 - y ** 2), y, 0, 10);
      ctx.rotate(-.86);
      ring(195, 0, 0, 46);
      ctx.shadowColor = lime;
      ctx.shadowBlur = 12;
      ctx.beginPath();
      ctx.arc(195 * Math.cos(seconds), 46 * Math.sin(seconds), 9, 0, tau);
      ctx.fill();
    } else {
      ctx.shadowColor = lime;
      ctx.shadowBlur = 7;
      for (let i = -21; i <= 21; i++) {
        const h = (1 - Math.abs(i) / 24) * (42 + 123 * Math.abs(Math.sin(.28*i + 3*seconds) * Math.cos(i*.49 + seconds)));
        ctx.fillRect(i * 8 - 2, -h, 4, 2 * h);
      }
    }
    ctx.restore();
    ctx.fillStyle = "#eefdda0b";
    for (let i = -252; i < 252; i += 4) ctx.fillRect(-256, i, 512, 1);
    const shine = ctx.createLinearGradient(-50, -215, 50, 215);
    shine.addColorStop(0, "#eaffeb33");
    shine.addColorStop(.36, "#effff511");
    shine.addColorStop(.37, "#ffffff00");
    ctx.fillStyle = shine;
    ctx.fillRect(-256, -256, 512, 512);
  }
  return { canvas, paint };
}
