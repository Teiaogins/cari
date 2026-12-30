// Everything here is decoration. The page reads and downloads without it.
(() => {
  const root = document.documentElement;
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const toggle = document.querySelector("#motion-toggle");
  const hero = document.querySelector(".hero");
  let paused = calm.matches;
  let heroVisible = true;

  // Sections ease in once. The header button appears when the main one leaves.
  const reveal = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        target.classList.add("seen");
        reveal.unobserve(target);
      }
    },
    { rootMargin: "0px 0px -12% 0px" },
  );
  for (const node of document.querySelectorAll(".reveal")) reveal.observe(node);

  new IntersectionObserver(([entry]) => {
    root.classList.toggle(
      "past-hero",
      !entry.isIntersecting && entry.boundingClientRect.top < 0,
    );
  }).observe(document.querySelector("#hero-download"));

  const waves = startWaves(document.querySelector("#waves"));

  const update = () => {
    root.classList.toggle("paused", paused);
    toggle.textContent = paused ? "Play motion" : "Pause motion";
    waves?.run(!paused && heroVisible && !document.hidden);
  };
  toggle.hidden = false;
  toggle.addEventListener("click", () => {
    paused = !paused;
    update();
  });
  calm.addEventListener("change", () => {
    paused = calm.matches;
    update();
  });
  document.addEventListener("visibilitychange", update);
  new IntersectionObserver(([entry]) => {
    heroVisible = entry.isIntersecting;
    update();
  }).observe(hero);
  update();

  // Strands of light that move like sound through water and bend to the pointer.
  function startWaves(canvas) {
    const gl = canvas.getContext("webgl", { antialias: false, alpha: false });
    if (!gl) return null;

    const vertex = "attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}";
    const fragment = `
      precision highp float;
      uniform vec2 size;
      uniform vec2 pointer;
      uniform float time;
      const float STRANDS = 22.;
      void main() {
        vec2 uv = gl_FragCoord.xy / size;
        float wide = clamp(size.x / size.y, .55, 1.8);
        float x = uv.x * wide;
        float pull = exp(-pow((uv.x - pointer.x) * 3.2, 2.)) * (pointer.y - .5);
        vec3 light = vec3(0.);
        for (float i = 0.; i < STRANDS; i++) {
          float k = i / (STRANDS - 1.);
          float swell = .5 + .5 * sin(x * 1.5 - time * .22 + 1.2);
          float y = .5
            + .15 * sin(x * 2.1 + time * .34 + k * 1.5)
            + .08 * sin(x * 4.3 - time * .27 + k * 2.6)
            + (k - .5) * mix(.05, .42, swell)
            + pull * .28 * (1. - abs(k - .5));
          float d = abs(uv.y - y);
          float strand = .0011 / (d + .0012) + .010 / (d + .07);
          vec3 tint = mix(vec3(.11, 0., 1.), vec3(0., .55, 1.), smoothstep(0., .6, k));
          tint = mix(tint, vec3(.05, 1., .71), smoothstep(.62, 1., k));
          light += tint * strand * (.35 + .65 * sin(k * 3.14159));
        }
        float side = mix(.16, 1., smoothstep(.1, .72, uv.x));
        side = mix(side, .5, step(size.x, size.y));
        float ends = smoothstep(0., .22, uv.y) * smoothstep(1., .8, uv.y);
        vec3 color = vec3(.016, .022, .043) + light * .3 * side * ends;
        float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.99, 78.23))) * 43758.5);
        gl_FragColor = vec4(color + (grain - .5) / 160., 1.);
      }`;

    const program = gl.createProgram();
    for (const [type, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, fragment],
    ]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 3, -1, -1, 3]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, "p");
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const uniform = (name) => gl.getUniformLocation(program, name);
    const uSize = uniform("size");
    const uPointer = uniform("pointer");
    const uTime = uniform("time");

    const aim = { x: 0.7, y: 0.5 };
    const at = { x: 0.7, y: 0.5 };
    let quality = 1;
    let time = 8;
    let last = 0;
    let frame = 0;
    let slow = 0;

    const draw = () => {
      gl.uniform2f(uSize, canvas.width, canvas.height);
      gl.uniform2f(uPointer, at.x, at.y);
      gl.uniform1f(uTime, time);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.classList.add("on");
    };
    const resize = () => {
      const scale = Math.min(devicePixelRatio, 1.5) * quality;
      canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale));
      canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale));
      gl.viewport(0, 0, canvas.width, canvas.height);
      draw();
    };
    const tick = (now) => {
      const gap = last ? now - last : 16;
      last = now;
      // On a slow graphics chip, draw fewer pixels rather than stutter.
      slow = gap > 30 ? slow + 1 : Math.max(0, slow - 1);
      if (slow > 20 && quality > 0.3) {
        quality /= 2;
        slow = 0;
        resize();
      }
      time += Math.min(gap, 50) / 1000;
      at.x += (aim.x - at.x) * 0.04;
      at.y += (aim.y - at.y) * 0.04;
      draw();
      frame = requestAnimationFrame(tick);
    };

    new ResizeObserver(resize).observe(canvas);
    hero.addEventListener("pointermove", (event) => {
      if (event.pointerType !== "mouse") return;
      const box = canvas.getBoundingClientRect();
      aim.x = (event.clientX - box.left) / box.width;
      aim.y = 1 - (event.clientY - box.top) / box.height;
    });
    canvas.addEventListener("webglcontextlost", () => {
      cancelAnimationFrame(frame);
      canvas.classList.remove("on");
    });

    return {
      run(on) {
        cancelAnimationFrame(frame);
        last = 0;
        if (on) frame = requestAnimationFrame(tick);
      },
    };
  }
})();
