/* Licensed under the Apache License, Version 2.0. See the repository LICENSE. */
/* The front page's own parts: the places at a drawn window's side, and the lines that agents write. play.js plays the drawings. */
for (const side of document.querySelectorAll(".side")) {
  side.append(document.getElementById("side").content.cloneNode(true));
  side.querySelector(`.${side.dataset.at}`)?.classList.add("here");
}

/*
 * One column of lines for each agent, rising as it writes. An agent that waits for someone stops, and its last line is lit until the answer is there.
 * Which one waits, and when, is the film's own step.
 */
{
  const wall = document.querySelector(".wall");
  const hero = wall.closest("section");
  const film = wall.closest(".film");
  const stage = film.querySelector(".stage");
  const count = hero.querySelector(".tally b");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const pen = wall.getContext("2d");
  const LINE = 12,
    LEAN = Math.tan((14 * Math.PI) / 180);
  // From which step to which each one waits, and how many lines it writes in a second.
  const agents = [
    { waits: [8, 10], pace: 5.2 },
    { waits: [1, 4], pace: 3.8 },
    { waits: [], pace: 6.4 },
    { waits: [], pace: 4.6 },
  ].map((agent) => ({ ...agent, lines: [], grown: 1, lit: 0, indent: 0 }));
  let written = 1204,
    before = 0,
    last = 0,
    lit = false;

  // A line of code from afar: how far it's set in, and the lengths of its words.
  function write(agent) {
    const turn = Math.random();
    agent.indent = Math.max(0, Math.min(4, agent.indent + (turn < 0.27 ? 1 : turn < 0.52 ? -1 : 0)));
    const words = Math.random() < 0.1 ? [] : Array.from({ length: 1 + Math.floor(Math.random() * 3) }, () => 0.12 + Math.random() * 0.3);
    agent.lines.unshift({ indent: agent.indent, words });
    agent.lines.length = Math.min(agent.lines.length, 60);
    agent.grown = 0;
  }
  for (const agent of agents) for (let line = 0; line < 60; line++) write(agent);

  function draw() {
    const { width, height } = wall.getBoundingClientRect();
    const dense = Math.min(devicePixelRatio, 2);
    if (wall.width !== Math.round(width * dense)) {
      wall.width = Math.round(width * dense);
      wall.height = Math.round(height * dense);
    }
    pen.setTransform(dense, 0, 0, dense, 0, 0);
    pen.clearRect(0, 0, width, height);
    // They lean as the lines in the logo do, so the first column needs room at its left.
    const foot = height - 6,
      lean = foot * LEAN,
      wide = (width - lean) / agents.length;
    agents.forEach((agent, column) => {
      agent.lines.forEach((line, nth) => {
        const y = foot - (nth + agent.grown) * LINE;
        if (y < -LINE) return;
        const x = lean + column * wide - (foot - y) * LEAN + line.indent * 8;
        const far = 1 - (foot - y) / foot;
        let at = x;
        const first = nth === 0;
        const glow = first ? agent.lit : 0;
        pen.fillStyle = `rgb(255 255 255 / ${0.07 + 0.4 * far * far})`;
        for (const word of line.words) {
          const long = word * (wide - 46) * (first ? Math.min(1, agent.grown * 1.6) : 1);
          pen.beginPath();
          pen.roundRect(at, y, long, 4.5, 2.25);
          pen.fill();
          at += long + 6;
        }
        if (glow > 0) {
          pen.fillStyle = `rgb(250 204 21 / ${glow})`;
          pen.shadowColor = "rgb(250 204 21 / 90%)";
          pen.shadowBlur = 22 * dense * glow;
          pen.beginPath();
          pen.roundRect(x, y - 1.5, (wide - 38) * glow, 7.5, 3.75);
          pen.fill();
          pen.shadowBlur = 0;
        }
      });
    });
  }

  function step(now) {
    const passed = Math.min(0.05, (now - before) / 1000);
    before = now;
    const at = Number(stage.dataset.at);
    // Each round is the same morning again.
    if (at === 0 && last !== 0) written = 1204;
    last = at;
    let waiting = false;
    for (const agent of agents) {
      const waits = agent.waits.length > 0 && at >= agent.waits[0] && at < agent.waits[1];
      waiting ||= waits;
      agent.lit += ((waits && agent.grown >= 1 ? 1 : 0) - agent.lit) * Math.min(1, passed * 9);
      if (agent.lit < 0.01) agent.lit = 0;
      agent.grown = Math.min(1, agent.grown + passed * agent.pace);
      if (agent.grown >= 1 && !waits && agent.lit < 0.4) {
        write(agent);
        written++;
      }
    }
    if (waiting !== lit) hero.classList.toggle("lit", (lit = waiting));
    count.textContent = written.toLocaleString("en-US");
    draw();
    if (film.classList.contains("going")) requestAnimationFrame(step);
  }

  function go() {
    if (film.classList.contains("going")) {
      before = performance.now();
      requestAnimationFrame(step);
      return;
    }
    // A still: whoever waits at this step has its line lit.
    const at = Number(stage.dataset.at);
    for (const agent of agents) {
      agent.lit = at >= agent.waits[0] && at < agent.waits[1] ? 1 : 0;
      agent.grown = 1;
    }
    hero.classList.toggle("lit", (lit = agents.some((agent) => agent.lit === 1)));
    draw();
  }
  let went;
  new MutationObserver(() => {
    const now = film.classList.contains("going");
    if (now !== went || !now) go();
    went = now;
  }).observe(film, { attributes: true, attributeFilter: ["class"], subtree: false });
  new ResizeObserver(draw).observe(wall);
  if (calm.matches) go();
}

/* A day of four agents from afar: a stroke for every few minutes each of them wrote in, as long as what it wrote. */
{
  const day = document.querySelector(".tracks canvas");
  // Where each one waits for an answer, as parts of the day.
  const waits = [[[0.5, 0.535]], [[0.2, 0.23]], [[0.8, 0.83]], []];
  const paint = () => {
    const { width, height } = day.getBoundingClientRect();
    const dense = Math.min(devicePixelRatio, 2),
      pen = day.getContext("2d");
    day.width = width * dense;
    day.height = height * dense;
    pen.scale(dense, dense);
    // The same day each time.
    let seed = 7;
    const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    waits.forEach((stops, row) => {
      let flow = 0.5;
      for (let x = 0; x < width; x += 5) {
        flow = Math.max(0.05, Math.min(1, flow + (chance() - 0.5) * 0.5));
        const idle = chance() < 0.05 || stops.some(([from, to]) => x / width >= from && x / width < to);
        if (idle) continue;
        const long = 5 + flow * 27;
        pen.fillStyle = `rgb(124 58 237 / ${0.28 + flow * 0.5})`;
        pen.beginPath();
        pen.roundRect(x, (row + 0.5) * (height / 4) - long / 2, 2.5, long, 1.25);
        pen.fill();
      }
    });
  };
  new ResizeObserver(paint).observe(day);
}

/* The words that are lit where the work is go into the task: a line from them to where the task has them. */
{
  const stage = document.querySelector(".begin .stage");
  const line = stage.querySelector(".thread path");
  const tie = () => {
    const words = stage.querySelector(".origin.on mark"),
      chip = stage.querySelector(".turn .on .lit-chip");
    line.removeAttribute("d");
    if (!words || !chip) return;
    const all = stage.getBoundingClientRect(),
      from = [...words.getClientRects()].at(-1),
      to = chip.getBoundingClientRect(),
      task = stage.querySelector(".became");
    // One below the other, on a phone, needs no line.
    if (to.top > from.bottom + 60) return;
    const x = from.right - all.left + 6,
      y = from.top - all.top + from.height / 2,
      // The task may still be on its way to its place.
      toX = to.left - task.getBoundingClientRect().left + task.offsetLeft - 7,
      toY = to.top - all.top + to.height / 2,
      half = (toX - x) / 2;
    void line.getBoundingClientRect();
    line.setAttribute("d", `M${x} ${y}C${x + half} ${y} ${toX - half} ${toY} ${toX} ${toY}`);
  };
  new MutationObserver(tie).observe(stage, { attributes: true, attributeFilter: ["data-at"] });
  new ResizeObserver(tie).observe(stage);
}
