// The timer face. The yellow wedge is the time left, on a fixed two-hour scale.
export const DIAL_MINUTES = 120;

const point = (minutes, radius) => {
  const a = (minutes / DIAL_MINUTES) * 2 * Math.PI;
  return [100 + radius * Math.sin(a), 100 - radius * Math.cos(a)].map((n) => n.toFixed(2));
};

const ticks = Array.from({ length: 24 }, (_, i) => {
  const major = i % 6 === 0;
  const [x1, y1] = point(i * 5, 79);
  const [x2, y2] = point(i * 5, major ? 87 : 83);
  return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${major ? "major" : ""}"/>`;
}).join("");
const labels = [0, 30, 60, 90].map((m) => {
  const [x, y] = point(m, m % 60 ? 97 : 94);
  return `<text x="${x}" y="${y}" dy=".35em">${m}</text>`;
}).join("");

export function createDial(el) {
  el.innerHTML = `<svg viewBox="-6 -6 212 212" aria-hidden="true">
    <circle cx="100" cy="100" r="74" class="face"/>${ticks}${labels}
    <path class="wedge"/><line class="hand" x1="100" y1="100"/><circle class="knob" r="6"/>
    <circle cx="100" cy="100" r="9" class="hub"/></svg>`;
  const [wedge, hand, knob] = ["wedge", "hand", "knob"].map((c) => el.querySelector(`.${c}`));
  return (minutes) => {
    const m = Math.min(Math.max(minutes, 0), DIAL_MINUTES);
    const [x, y] = point(m, 70);
    wedge.setAttribute("d", m >= DIAL_MINUTES
      ? "M100 30a70 70 0 1 1 0 140a70 70 0 1 1 0-140Z"
      : `M100 100V30A70 70 0 ${m > DIAL_MINUTES / 2 ? 1 : 0} 1 ${x} ${y}Z`);
    hand.setAttribute("x2", x);
    hand.setAttribute("y2", y);
    knob.setAttribute("cx", x);
    knob.setAttribute("cy", y);
  };
}
