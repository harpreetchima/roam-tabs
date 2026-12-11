// Open and close motion for the horizontal tab strip.
//
// A tab that joins a pane grows from zero width, so the track and the + slide out
// with it. A closed tab collapses the same way. React has already removed a closed
// tab's node when this runs, so the collapse plays on an inert copy put back in its
// place. Both are skipped when the system asks for reduced motion.

const DURATION = 220;
const EASING = "cubic-bezier(0.2, 0.8, 0.2, 1)";

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// [collapsed, resting]. The resting width is the tab's size before flex shrinking,
// which is what an explicit width resolves against, so the motion ends exactly on
// the laid-out strip even when the strip is full. The negative margin takes up the
// gap the tab adds to the track.
function frames(tab: HTMLElement): [Keyframe, Keyframe] {
  const flex = tab.style.flex;
  tab.style.flex = "none";
  const {width, paddingLeft, paddingRight} = getComputedStyle(tab);
  tab.style.flex = flex;
  const gap = parseFloat(getComputedStyle(tab.parentElement!).columnGap) || 0;
  return [
    {width: "0px", minWidth: "0px", paddingLeft: "0px", paddingRight: "0px", marginLeft: `${-gap}px`},
    {width, minWidth: "0px", paddingLeft, paddingRight, marginLeft: "0px"},
  ];
}

// The label and close button stay hidden while the tab is too narrow to read. The
// open end of each fade is the element's own opacity (a resting close button is 0).
function fade(tab: HTMLElement, opening: boolean) {
  const frames = opening ? [{opacity: 0, offset: 0}, {opacity: 0, offset: 0.35}] : [{opacity: 0, offset: 0.5}, {opacity: 0, offset: 1}];
  for (const child of Array.from(tab.children)) child.animate(frames, {duration: DURATION, fill: opening ? "none" : "forwards"});
}

// `follow` runs on every frame and once more at the end: the strip uses it to keep
// the active tab in view while its scroll width changes.
export function openTab(tab: HTMLElement, follow: () => void): Animation | undefined {
  if (still()) return;
  const [collapsed, resting] = frames(tab);
  fade(tab, true);
  const motion = tab.animate([collapsed, resting], {duration: DURATION, easing: EASING});
  const frame = () => {
    follow();
    if (motion.playState === "running") requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
  motion.onfinish = follow;
  return motion;
}

// `tab` is the node React removed; its copy goes in before `next` (the end, if null).
export function closeTab(tab: HTMLElement, strip: HTMLElement, next: Element | null, done: () => void): Animation | undefined {
  if (still()) return;
  const ghost = tab.cloneNode(true) as HTMLElement;
  // Appearance only: no tab semantics, no focus stop, no pointer or drop target.
  for (const {name} of Array.from(ghost.attributes)) if (name !== "class") ghost.removeAttribute(name);
  ghost.classList.remove("roam-tab-drop-before", "roam-tab-drop-after");
  ghost.classList.add("roam-tab-leaving");
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  strip.insertBefore(ghost, next);
  const [collapsed, resting] = frames(ghost);
  // The selected look was just resolved, so dropping it now fades it out while the
  // next tab takes over.
  ghost.classList.remove("roam-tab-active");
  fade(ghost, false);
  const motion = ghost.animate([resting, collapsed], {duration: DURATION, easing: EASING, fill: "forwards"});
  motion.onfinish = () => {
    ghost.remove();
    done();
  };
  return motion;
}
