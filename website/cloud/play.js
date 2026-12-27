/* Licensed under the Apache License, Version 2.0. See the repository LICENSE. */
/*
 * Plays the overview's drawings. A film is a row of steps, each as long as data-steps says in seconds, and a part of it says from which step on
 * it's there (data-in) and until which (data-out). So any step can be shown by itself: in turn, from a chapter someone picks, or as a still,
 * the one data-still says or its first chapter's end.
 */
const calm = matchMedia("(prefers-reduced-motion: reduce)");

// Every window has the app's places at its side.
for (const rail of document.querySelectorAll(".rail")) {
  rail.append(document.getElementById("places").content.cloneNode(true));
  rail.querySelector(".face").textContent = rail.dataset.face;
  rail.querySelector(".to-chats").dataset.click = rail.dataset.press ?? "";
}

for (const film of document.querySelectorAll(".film")) {
  const lasts = film.dataset.steps.split(" ").map(Number);
  const length = (from, to) =>
    lasts.slice(from, to).reduce((all, each) => all + each, 0);
  const section = film.closest("section");
  const parts = film.querySelectorAll("[data-in], [data-out]");
  const chapters = [...film.querySelectorAll("[data-from]")];
  const stage = film.querySelector(".stage");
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
      `${length(Number(chapter.dataset.from), last(chapter) + 1)}s`,
    );
    chapter.addEventListener("click", () => {
      cut(held ? last(chapter) : Number(chapter.dataset.from));
      go();
    });
  }

  // How far the film is, from 0 to 1, for what goes on through all of it.
  function reach(step, time) {
    section.style.setProperty("--time", `${time}s`);
    section.style.setProperty("--done", length(0, step) / length(0));
  }

  function show(step) {
    at = step;
    stage.dataset.at = step;
    reach(step + 1, held ? 0 : lasts[step]);
    for (const part of parts)
      part.classList.toggle(
        "on",
        step >= Number(part.dataset.in ?? 0) &&
          step < Number(part.dataset.out ?? Infinity),
      );
    // As wide as its words, which it only knows before it opens.
    for (const words of film.querySelectorAll(".typed.on:not([style])")) {
      words.style.setProperty("--n", words.textContent.length);
      words.style.setProperty("--w", `${words.scrollWidth + 3}px`);
    }
    const now = chapters.findLast(
      (chapter) => Number(chapter.dataset.from) <= step,
    );
    section.dataset.now = chapters.indexOf(now);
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
    reach(step, 0);
    void film.offsetWidth;
    show(step);
    void film.offsetWidth;
    film.classList.remove("cut");
  }

  // A pointer goes there on the Mac, and a finger comes down on the iPhone.
  function point(target) {
    clearTimeout(press);
    for (const each of film.querySelectorAll(".pressed"))
      each.classList.remove("pressed");
    const phone = target?.closest(".iphone, .phone");
    const hand = film.querySelector(phone ? ".touch" : ".pointer");
    for (const each of film.querySelectorAll(".pointer, .touch")) {
      each.classList.remove("down");
      each.classList.toggle("on", target !== null && each === hand && !phone);
    }
    if (target === null || hand === null) return;
    const aim = () => {
      const from = (phone ?? stage).getBoundingClientRect(),
        to = target.getBoundingClientRect(),
        frame = phone ?? stage,
        size = from.width / frame.offsetWidth;
      hand.style.translate = `${(to.left - from.left + to.width * 0.62) / size - frame.clientLeft}px ${(to.top - from.top + to.height * 0.55) / size - frame.clientTop}px`;
    };
    aim();
    // What it goes for may still be on its way to its place.
    press = setTimeout(() => {
      aim();
      hand.classList.add("on");
      press = setTimeout(() => {
        target.classList.add("pressed");
        hand.classList.add("down");
        press = setTimeout(() => hand.classList.toggle("on", !phone), 260);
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
  // Once a good part of it is on the screen, or it fills a good part of the screen.
  new IntersectionObserver(
    ([{ intersectionRatio, intersectionRect }]) => {
      const now =
        intersectionRatio >= 0.35 ||
        intersectionRect.height >= innerHeight * 0.4;
      if (now === seen) return;
      seen = now;
      go();
    },
    { threshold: [0, 0.1, 0.2, 0.35, 0.5] },
  ).observe(stage);
  cut(held ? Number(film.dataset.still ?? last(chapters[0])) : 0);
  go();
}
