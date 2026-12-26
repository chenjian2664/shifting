/* Licensed under the Apache License, Version 2.0. See the repository LICENSE. */
/*
 * Plays the overview's drawings. A film is a row of steps, each as long as data-steps says in seconds, and a part of it says from which step on
 * it's there (data-in) and until which (data-out). So any step can be shown by itself: in turn, from a chapter someone picks, or as a still.
 */
const calm = matchMedia("(prefers-reduced-motion: reduce)");

for (const film of document.querySelectorAll(".film")) {
  const lasts = film.dataset.steps.split(" ").map(Number);
  const parts = film.querySelectorAll("[data-in], [data-out]");
  const chapters = [...film.querySelectorAll("[data-from]")];
  const stage = film.querySelector(".stage");
  const pointer = film.querySelector(".pointer");
  const button = film.querySelector(".play");
  const last = (chapter) =>
    Number(
      chapters[chapters.indexOf(chapter) + 1]?.dataset.from ?? lasts.length,
    ) - 1;
  let at = 0,
    seen = false,
    held = calm.matches,
    clock,
    press;

  for (const chapter of chapters) {
    chapter.style.setProperty(
      "--lasts",
      `${lasts.slice(Number(chapter.dataset.from), last(chapter) + 1).reduce((all, each) => all + each, 0)}s`,
    );
    chapter.addEventListener("click", () => {
      cut(held ? last(chapter) : Number(chapter.dataset.from));
      go();
    });
  }

  function show(step) {
    at = step;
    stage.dataset.at = step;
    for (const part of parts)
      part.classList.toggle(
        "on",
        step >= Number(part.dataset.in ?? 0) &&
          step < Number(part.dataset.out ?? Infinity),
      );
    for (const words of film.querySelectorAll(".typed.on")) {
      words.style.setProperty("--n", words.textContent.length);
      words.style.setProperty("--w", `${words.scrollWidth + 3}px`);
    }
    const now = chapters.findLast(
      (chapter) => Number(chapter.dataset.from) <= step,
    );
    for (const chapter of chapters) {
      chapter.classList.toggle(
        "past",
        chapters.indexOf(chapter) < chapters.indexOf(now),
      );
      if (chapter === now) chapter.setAttribute("aria-current", "step");
      else chapter.removeAttribute("aria-current");
    }
    point(held ? null : film.querySelector(`[data-click~="${step}"]`));
  }

  // Straight there, with nothing moving on the way.
  function cut(step) {
    film.classList.add("cut");
    for (const chapter of chapters) chapter.removeAttribute("aria-current");
    void film.offsetWidth;
    show(step);
    void film.offsetWidth;
    film.classList.remove("cut");
  }

  function point(target) {
    clearTimeout(press);
    pointer?.classList.remove("down");
    pointer?.classList.toggle("on", target !== null);
    for (const each of film.querySelectorAll(".pressed"))
      each.classList.remove("pressed");
    if (target === null || pointer === null) return;
    const aim = () => {
      const from = stage.getBoundingClientRect(),
        to = target.getBoundingClientRect();
      pointer.style.translate = `${to.left - from.left + to.width * 0.62}px ${to.top - from.top + to.height * 0.55}px`;
    };
    aim();
    // What it goes for may still be on its way to its place.
    press = setTimeout(() => {
      aim();
      press = setTimeout(() => {
        target.classList.add("pressed");
        pointer.classList.add("down");
      }, 420);
    }, 280);
  }

  function go() {
    clearTimeout(clock);
    const going = seen && !held;
    film.classList.toggle("going", going);
    button?.setAttribute("aria-label", held ? "Play" : "Pause");
    button?.classList.toggle("held", held);
    if (going)
      clock = setTimeout(() => {
        if (at + 1 < lasts.length) show(at + 1);
        else cut(0);
        go();
      }, lasts[at] * 1000);
  }

  button?.addEventListener("click", () => {
    held = !held;
    go();
  });
  new IntersectionObserver(
    ([{ isIntersecting }]) => {
      seen = isIntersecting;
      go();
    },
    { threshold: 0.35 },
  ).observe(stage);
  cut(
    held && chapters.length > 0
      ? last(chapters[0])
      : held
        ? lasts.length - 1
        : 0,
  );
}
