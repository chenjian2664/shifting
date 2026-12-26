// The places where a task starts, as tabs over one picture. While they are in sight they go through once and rest on the last; the button
// beside them, a click or a key on one ends that. The bar under the open tab sets the pace, so reduced motion, which has no bar, stays on
// the first.
const places = document.querySelector(".places");
const tabs = [...places.querySelectorAll('[role="tab"]')];
const open = () => tabs.findIndex((tab) => tab.getAttribute("aria-selected") === "true");
const show = (next) => {
  for (const tab of tabs) {
    tab.setAttribute("aria-selected", String(tab === next));
    tab.tabIndex = tab === next ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).classList.toggle("shown", tab === next);
  }
};
const inSight = new IntersectionObserver(([entry]) => places.classList.toggle("running", entry.isIntersecting), { threshold: 0.4 });
const stop = () => {
  inSight.disconnect();
  places.classList.remove("running");
};
const pick = (tab) => {
  stop();
  show(tab);
};
places.querySelector(".places-stop").addEventListener("click", stop);
for (const tab of tabs) tab.addEventListener("click", () => pick(tab));
places.querySelector('[role="tablist"]').addEventListener("keydown", (event) => {
  const to = { ArrowLeft: open() - 1, ArrowRight: open() + 1, Home: 0, End: tabs.length - 1 }[event.key];
  if (to === undefined || event.metaKey || event.ctrlKey || event.altKey) return;
  event.preventDefault();
  const tab = tabs.at(to % tabs.length);
  pick(tab);
  tab.focus();
});
places.addEventListener("animationend", () => {
  if (open() === tabs.length - 1) stop();
  else show(tabs[open() + 1]);
});
inSight.observe(places);
