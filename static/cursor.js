const SPACING = 22;
const RADIUS = 160;
const PUSH = 20;
const STIFFNESS = 0.09;
const DAMPING = 0.78;
const FADE = 0.12;
const MAX_ALPHA = 0.85;
const REST = 0.01;
const DARK_COLOR = "rgb(122, 162, 255)";
const LIGHT_COLOR = "rgb(37, 99, 235)";

/**
 * Draws a dot grid that only shows around the cursor. Dots near the pointer fade in and get pushed
 * away, then spring back when it moves on. Skipped on touch screens and with reduced motion.
 * Adds a fixed canvas behind the page and listens to pointer, scroll and resize events.
 *
 * @returns {void}
 */
const startDotField = () => {
  const canHover = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!canHover || reducedMotion) return;

  const canvas = document.createElement("canvas");
  canvas.className = "dot-field";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  const ctx = canvas.getContext("2d");

  const pointer = { x: 0, y: 0, active: false };
  let cols = 0;
  let rows = 0;
  let offsetX = new Float32Array(0);
  let offsetY = new Float32Array(0);
  let velocityX = new Float32Array(0);
  let velocityY = new Float32Array(0);
  let alpha = new Float32Array(0);
  const darkScheme = matchMedia("(prefers-color-scheme: dark)");
  let running = false;

  /**
   * Sizes the canvas to the viewport at device pixel ratio and resets every dot to rest.
   *
   * @returns {void}
   */
  const resize = () => {
    const ratio = window.devicePixelRatio || 1;
    canvas.width = innerWidth * ratio;
    canvas.height = innerHeight * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    cols = Math.ceil(innerWidth / SPACING) + 1;
    rows = Math.ceil(innerHeight / SPACING) + 2;
    const count = cols * rows;
    offsetX = new Float32Array(count);
    offsetY = new Float32Array(count);
    velocityX = new Float32Array(count);
    velocityY = new Float32Array(count);
    alpha = new Float32Array(count);
  };

  /**
   * Advances every dot's spring by one frame, draws the visible ones, and keeps looping until all settle.
   * A still cursor leaves the last frame on screen with no loop running.
   *
   * @returns {void}
   */
  const frame = () => {
    ctx.clearRect(0, 0, innerWidth, innerHeight);

    const scrollShift = scrollY % SPACING;
    ctx.fillStyle = darkScheme.matches ? DARK_COLOR : LIGHT_COLOR;
    let moving = false;

    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const i = row * cols + col;
        const baseX = col * SPACING + SPACING / 2;
        const baseY = row * SPACING - scrollShift;

        const dx = baseX - pointer.x;
        const dy = baseY - pointer.y;
        const distance = Math.hypot(dx, dy) || 1;
        const reach = pointer.active ? Math.max(0, 1 - distance / RADIUS) : 0;
        const strength = reach * reach;

        velocityX[i] = (velocityX[i] + ((dx / distance) * PUSH * strength - offsetX[i]) * STIFFNESS) * DAMPING;
        velocityY[i] = (velocityY[i] + ((dy / distance) * PUSH * strength - offsetY[i]) * STIFFNESS) * DAMPING;
        offsetX[i] += velocityX[i];
        offsetY[i] += velocityY[i];
        alpha[i] += (strength - alpha[i]) * FADE;

        const settled = Math.abs(strength - alpha[i]) < REST && Math.abs(velocityX[i]) < REST && Math.abs(velocityY[i]) < REST;
        if (!settled) moving = true;
        if (alpha[i] < REST) continue;

        const size = 1 + alpha[i];
        ctx.globalAlpha = alpha[i] * MAX_ALPHA;
        ctx.beginPath();
        ctx.arc(baseX + offsetX[i], baseY + offsetY[i], size, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.globalAlpha = 1;
    running = moving;
    if (running) requestAnimationFrame(frame);
  };

  /**
   * Starts the animation loop if it is not already running.
   *
   * @returns {void}
   */
  const wake = () => {
    if (running) return;
    running = true;
    requestAnimationFrame(frame);
  };

  resize();

  addEventListener("pointermove", (event) => {
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
    wake();
  }, { passive: true });

  document.documentElement.addEventListener("pointerleave", () => {
    pointer.active = false;
  });

  addEventListener("scroll", wake, { passive: true });
  addEventListener("resize", () => {
    resize();
    wake();
  });
  darkScheme.addEventListener("change", wake);
};

startDotField();
