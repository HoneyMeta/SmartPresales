// Look of everything drawn on the page. Sizes follow the width of the window: the same demo runs on a laptop, a projector and in a
// shared screen that gets scaled down and compressed, so text is large, surfaces are flat and contrast is high.
export const TEAL = '#006e78';
export const AMBER = '#e8912d';

export const CSS_TEXT = `
:host { all: initial; }
* { box-sizing: border-box; margin: 0; padding: 0; }
.layer {
  position: fixed; inset: 0; pointer-events: none; overflow: hidden; user-select: none;
  font-family: "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", "HarmonyOS Sans SC", "Noto Sans SC", system-ui, sans-serif;
  color: #16262a; line-height: 1.6; -webkit-font-smoothing: antialiased; text-align: left;
}

.still * { transition: none !important; }

/* ── subtitle ── */
.sub {
  position: absolute; left: 50%; max-width: min(84vw, 1500px); width: max-content; transform: translate(-50%, 0);
  padding: .42em .95em .46em; border-radius: .36em; background: rgba(10, 20, 23, .84); color: #fff;
  font-weight: 500; line-height: 1.46; letter-spacing: .02em; text-align: center; text-wrap: balance; line-break: strict; overflow-wrap: anywhere;
  opacity: 0; transition: opacity .2s ease-out;
}
.sub.on { opacity: 1; }
.sub[data-at=bottom] { bottom: 5.2vh; }
.sub[data-at=top] { top: 5.2vh; }
.sub[data-size=small] { font-size: clamp(17px, 1.5vw, 30px); }
.sub[data-size=medium] { font-size: clamp(21px, 1.95vw, 40px); }
.sub[data-size=large] { font-size: clamp(26px, 2.5vw, 52px); }
.sub span { display: block; max-width: 100%; }

/* ── cursor ── */
.cursor { position: absolute; left: 0; top: 0; width: 34px; height: 34px; opacity: 0; transition: opacity .25s; will-change: transform; }
.cursor.on { opacity: 1; }
.cursor.aside { opacity: .28; }
.cursor svg { position: absolute; left: -4px; top: -3px; width: 34px; height: 34px; overflow: visible; filter: drop-shadow(0 2px 4px rgba(0, 24, 28, .38)); transform-origin: 5px 4px; }
.halo { position: absolute; left: -17px; top: -17px; width: 34px; height: 34px; border-radius: 50%; background: ${AMBER}; opacity: .2; }
.ripple { position: absolute; width: 60px; height: 60px; margin: -30px 0 0 -30px; border-radius: 50%; border: 3px solid ${AMBER}; opacity: 0; }

/* ── highlight ── */
.ring { position: absolute; left: 0; top: 0; opacity: 0; transition: opacity .22s ease-out; }
.ring.on { opacity: 1; }
.ring .edge { position: absolute; inset: 0; border-radius: inherit; border: 3px solid ${AMBER}; box-shadow: 0 0 0 1.5px rgba(255, 255, 255, .85), inset 0 0 0 1px rgba(255, 255, 255, .55), 0 0 0 7px rgba(232, 145, 45, .2); }
.ring.spot { box-shadow: 0 0 0 200vmax rgba(9, 22, 26, .56); }
.ring.spot .edge { border-width: 2px; border-color: #fff; box-shadow: 0 0 0 5px rgba(255, 255, 255, .16); }
.cap {
  position: absolute; left: 0; top: 0; max-width: min(420px, 60vw); width: max-content; padding: .5em .85em; border-radius: 7px; background: ${TEAL}; color: #fff;
  font-size: clamp(14px, 1.15vw, 22px); font-weight: 500; line-height: 1.5; text-wrap: pretty; overflow-wrap: anywhere; box-shadow: 0 4px 14px rgba(0, 32, 36, .24);
  opacity: 0; transition: opacity .22s ease-out;
}
.cap.on { opacity: 1; }
.cap i { position: absolute; width: 11px; height: 11px; margin: -5.5px; background: ${TEAL}; transform: rotate(45deg); border-radius: 1.5px; }

/* ── cards ── */
.scrim { position: absolute; inset: 0; background: rgba(9, 22, 26, .3); opacity: 0; transition: opacity .24s ease-out; }
.scrim.on { opacity: 1; }
.scrim.dark { background: rgba(9, 18, 21, .9); }
.card {
  position: absolute; background: #fff; border-radius: 12px; box-shadow: 0 1px 2px rgba(0, 32, 36, .1), 0 14px 44px rgba(0, 32, 36, .2);
  opacity: 0; transform: translateY(10px); transition: opacity .24s ease-out, transform .24s ease-out; font-size: clamp(16px, 1.3vw, 26px);
}
.card.on { opacity: 1; transform: none; }
.tag { display: inline-flex; align-items: center; gap: .5em; font-size: .78em; font-weight: 600; color: ${TEAL}; letter-spacing: .04em; }
.tag svg { width: 1.25em; height: 1.25em; flex: none; }
.head { font-weight: 600; line-height: 1.45; text-wrap: pretty; overflow-wrap: anywhere; }
.body { white-space: pre-wrap; overflow-wrap: anywhere; text-wrap: pretty; }

.question { left: 50%; top: 9vh; width: max-content; max-width: min(72vw, 1040px); margin-left: 0; padding: .95em 1.4em 1.05em; translate: -50% 0; }
.question .head, .question .body { font-size: 1.22em; margin-top: .3em; }
.question .head + .body { font-size: 1em; color: #46585c; }

.answer { left: 50%; top: 50%; width: min(74vw, 1040px); translate: -50% -50%; padding: 1.35em 1.7em 1.25em; max-height: 78vh; display: flex; flex-direction: column; }
.answer .head { font-size: 1.16em; margin-top: .45em; }
.answer .body { font-size: 1.1em; line-height: 1.75; margin-top: .6em; overflow: hidden; }
.src { margin-top: 1.05em; padding-top: .75em; border-top: 1px solid #e2eaeb; font-size: .74em; line-height: 1.6; color: #5b6d71; display: flex; gap: 1em; }
.src b { flex: none; font-weight: 600; color: #46585c; }
.src div { min-width: 0; }
.src p { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.notice { left: 50%; top: 5vh; width: max-content; max-width: min(64vw, 820px); translate: -50% 0; padding: .7em 1.15em; display: flex; gap: .7em; align-items: flex-start; }
.notice > svg { width: 1.35em; height: 1.35em; margin-top: .13em; flex: none; color: ${AMBER}; }
.notice .head + .body { color: #46585c; font-size: .92em; margin-top: .1em; }

.task { width: min(30vw, 420px); min-width: 280px; padding: 1.05em 1.2em 1.1em; right: 2.4vw; }
.task[data-at=bottom] { bottom: 5vh; }
.task[data-at=top] { top: 5vh; }
.task[data-side=left] { right: auto; left: 2.4vw; }
.task .head { font-size: 1.08em; margin-top: .4em; }
.task .body { margin-top: .35em; color: #2c3f43; }

.image { inset: 3.4vh 3vw; background: none; box-shadow: none; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1.6vh; }
.image canvas { max-width: 100%; min-height: 0; flex: 0 1 auto; border-radius: 8px; box-shadow: 0 10px 40px rgba(0, 0, 0, .4); object-fit: contain; }
.image .head { color: #fff; font-size: 1.05em; font-weight: 500; }
.image .body { color: rgba(255, 255, 255, .78); font-size: .9em; }

@media (prefers-reduced-motion: reduce) {
  .sub, .cursor, .ring, .cap, .scrim, .card { transition-duration: .01ms; }
  .card { transform: none; }
}
`;
